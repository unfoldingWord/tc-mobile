import { execSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import react from "@vitejs/plugin-react";
import { defineConfig, normalizePath, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import pkg from "./package.json" with { type: "json" };
// Extension spelled out, unlike the `@/`-aliased imports inside `src/`. This
// specifier is resolved by the CONFIG loader, not by Vite's own bundler
// resolution, so extensionless lookup is not available to it: Vite already
// warns that `configLoader: 'native'` (planned to become the default) cannot
// resolve it, and `vite build --configLoader native` fails outright with
// ERR_MODULE_NOT_FOUND. `allowImportingTsExtensions` in tsconfig.node.json is
// what lets the `.ts` be named here (Frank R1, #697).
import {
  type Manifest,
  type Owner,
  nodeModulesEntry,
  packageOf as pkgOf,
  toPosixPath,
  virtualModuleOwner,
} from "./src/lib/build-provenance.ts";
import { SHIPPED_LOCALE, withLocaleAttributes } from "./src/lib/locale.ts";
import { disclosedComponents } from "./src/components/licenses.ts";
import { NATIVE_TEARDOWN_SW } from "./src/lib/service-worker-policy.ts";
import {
  expandNoticeVersions,
  installedVersion,
  installedVersions,
  missingVersionReason,
  noticeNameForUrl,
  unversionedPackages,
} from "./scripts/licence-versions.mjs";
import {
  type BakeResult,
  bakeTemplatePackages,
  describeBake,
} from "./scripts/bake-template-packages.mjs";

// The exact commit a build came from, for the footer stamp (with the version).
// git works in the Cloudflare Workers build (it clones the repo) and in local
// dev; the env var is a belt-and-braces fallback, then a literal so a build
// never fails for want of a SHA.
//
// `--short=7` pins the length: `git rev-parse --short HEAD` alone varies with
// a repo's `core.abbrev`, and `scripts/check-deploy.mjs`'s consumer side
// (`resolveExpectedSha()`, plus the `compareDeployed` comparison it feeds)
// matches against this value — two correct call sites producing
// different-length short SHAs for the same commit was a false FAIL waiting to
// happen (round-1 George G3). Keep this in sync with `SHA_LENGTH` there. The
// `WORKERS_CI_COMMIT_SHA?.slice(0, 7)` fallback below carries the same `7`
// for the same reason — round-3 George P3-3 found it was a second unshared
// literal `tests/check-deploy.test.ts`'s drift guard didn't cover; that test
// now pins both lines, not just the `execSync` call.
const buildSha = (() => {
  try {
    return execSync("git rev-parse --short=7 HEAD", {
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString()
      .trim();
  } catch {
    return process.env.WORKERS_CI_COMMIT_SHA?.slice(0, 7) ?? "dev";
  }
})();

// The same commit's FULL id, for the About screen's source links (#36): a
// link that must name one exact commit uses all 40 hex characters rather than
// the 7-character stamp above (Frank round 6 on #144). Emitted in
// version.json as `shaFull` so tests/dist-source-offer.test.ts can check the
// built links against it.
const buildShaFull = (() => {
  try {
    return execSync("git rev-parse HEAD", {
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString()
      .trim();
  } catch {
    return process.env.WORKERS_CI_COMMIT_SHA ?? "dev";
  }
})();

// A machine-checkable version signal alongside the human-read footer stamp
// (`components/build-stamp.tsx`). Emitted at build time, not committed, so it
// can never drift from the build that produced it — same inputs as the
// footer's __APP_VERSION__/__BUILD_SHA__. It is deliberately `.json`, not one
// of the PWA precache's globPatterns extensions, so a post-promotion check
// fetching it always hits the deployed origin rather than a cached copy.
function versionJsonPlugin(): Plugin {
  return {
    name: "version-json",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "version.json",
        source:
          JSON.stringify(
            {
              version: pkg.version,
              sha: buildSha,
              shaFull: buildShaFull,
              builtAt: new Date().toISOString(),
            },
            null,
            2
          ) + "\n",
      });
    },
  };
}

// The template packages this build bakes in (#1450 plan task 6; a child of
// #1451). `scripts/bake-template-packages.mjs` checks every entry in
// `templates/manifest.json` (pinned bytes, release rule, title tables, and the
// opt-in that keeps provisional packages off `main`) and throws a refusal that
// fails the build. What passes replaces the committed empty
// `src/data/baked-template-packages.json` in the bundle; `lib/templates/
// baked.ts` imports it lazily, so it lands in its own `.js` chunk, which the
// precache's `js` glob covers. `template-bake.json` (outside the precache,
// like version.json) names that chunk and the package ids it holds, for
// tests/precache-manifest.test.ts and for anyone asking what a deploy carries.
const BAKED_MODULE = normalizePath(
  path.join(import.meta.dirname, "src", "data", "baked-template-packages.json")
);

// Vite hands hooks module ids with forward slashes, on Windows too, while
// `path.join` gives backslashes there (Frank round 2 P2 on #1798). The bench's
// round-1 fix normalizes BAKED_MODULE above; both sides of every comparison
// also go through `moduleId`. `toPosixPath` comes first
// because Vite's `normalizePath` converts backslashes only when the HOST is
// Windows, so on its own it could not be tested from a POSIX host.
// Exported for tests/baked-template-plugin.test.ts, which hands it a
// Windows-built module path and a bake result of its own.
const moduleId = (p: string) => normalizePath(toPosixPath(p));

export function bakedTemplatePackagesPlugin(
  bakedModule: string = BAKED_MODULE,
  bake: () => BakeResult = bakeTemplatePackages
): Plugin {
  const target = moduleId(bakedModule);
  const isTarget = (id: string) => moduleId(id) === target;
  let baked: { id: string; pkg: unknown; titles: unknown[] }[] = [];
  return {
    name: "baked-template-packages",
    enforce: "pre",
    buildStart() {
      const result = bake();
      describeBake(result).forEach((line) => this.info(line));
      baked = result.baked;
    },
    load(id) {
      if (!isTarget(id)) return null;
      return JSON.stringify(baked.map(({ pkg, titles }) => ({ pkg, titles })));
    },
    generateBundle(_options, bundle) {
      const chunk = Object.values(bundle).find(
        (out) => out.type === "chunk" && out.moduleIds.some(isTarget)
      );
      this.emitFile({
        type: "asset",
        fileName: "template-bake.json",
        source:
          JSON.stringify(
            {
              chunk: chunk?.fileName ?? null,
              packages: baked.map((b) => b.id),
            },
            null,
            2
          ) + "\n",
      });
    },
  };
}

// `<html lang>`/`dir` from the one locale rather than from a literal in the
// document (#169). `index.html` ships the same two values statically so the
// file a human opens is not misleading, and `tests/locale.test.ts` pins the
// two together — but this hook is what actually decides them, in dev and in
// `build` alike, so the dev server and `dist/` cannot disagree. The transform
// itself is `lib/locale.ts`, DOM-free and unit-tested; this is only the seam
// that hands it the document. `order: "pre"` so it runs on the authored
// markup, before VitePWA injects the manifest link and the SW registration.
function localeHtmlPlugin(): Plugin {
  return {
    name: "locale-html",
    transformIndexHtml: {
      order: "pre",
      handler: (html) => withLocaleAttributes(html, SHIPPED_LOCALE),
    },
  };
}

// The versions the licence disclosure shows (#1381). `licenses.ts` holds no
// version and the notices write `{{version:<package>}}`; both are filled from
// the manifests installed at build time (scripts/licence-versions.mjs), so a
// bump that changes no licence needs no hand edit. A disclosed package that is
// not installed fails the build here rather than shipping a blank version.
const disclosedPackages = disclosedComponents.map(
  (c) => c.pinPackage ?? c.name
);
const depVersions = installedVersions(import.meta.dirname, disclosedPackages);
const unversioned = unversionedPackages(import.meta.dirname, disclosedPackages);
if (unversioned.length > 0) {
  throw new Error(
    `licenses.ts discloses packages with no installed version: ${unversioned
      .map(({ pkg, reason }) => `${pkg} (${reason})`)
      .join(", ")}`
  );
}

// Fills `{{version:<package>}}` in the `.txt` notices under `public/licenses/` from the installed
// manifests: in `dist/` after Vite has copied public/ (`writeBundle`, which
// runs before vite-plugin-pwa's `closeBundle` hashes the precache, so the
// precached revision is the expanded file), and in the dev server. An unknown
// package throws, so a notice for a package that left the tree fails loudly.
// Exported for tests/licence-notice-dev-server.test.ts, which starts a dev
// server with only this plugin under a `base` other than `/` (#1415).
export function licenceNoticeVersionsPlugin(): Plugin {
  const root = import.meta.dirname;
  const versionOf = (pkg: string) => installedVersion(root, pkg);
  const reasonOf = (pkg: string) => missingVersionReason(root, pkg);
  let outDir = "";
  let publicDir = "";
  return {
    name: "licence-notice-versions",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
      publicDir = config.publicDir;
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const name = noticeNameForUrl(req.url ?? "", server.config.base);
        const file = name ? path.join(publicDir, "licenses", name) : "";
        if (!name || !existsSync(file)) return next();
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end(
          expandNoticeVersions(
            readFileSync(file, "utf8"),
            versionOf,
            name,
            reasonOf
          )
        );
      });
    },
    writeBundle: {
      order: "post",
      sequential: true,
      handler() {
        // Every build mode (web, e2e, native) copies public/, so a missing
        // directory means the notices did not ship: fail rather than skip
        // (#1415).
        const dir = path.join(outDir, "licenses");
        if (!existsSync(dir)) {
          throw new Error(
            `licence-notice-versions: ${dir} is missing, so no licence notice shipped`
          );
        }
        const notices = readdirSync(dir).filter((n) => n.endsWith(".txt"));
        if (notices.length === 0) {
          throw new Error(
            `licence-notice-versions: ${dir} holds no .txt, so no licence notice shipped`
          );
        }
        for (const name of notices) {
          const file = path.join(dir, name);
          const filled = expandNoticeVersions(
            readFileSync(file, "utf8"),
            versionOf,
            name,
            reasonOf
          );
          // The fill only matches well-formed tokens, so a malformed one
          // (`{{version: react}}`) would pass through it: look for the bare
          // opener, as tests/licenses.test.ts does.
          if (filled.includes("{{version:")) {
            throw new Error(
              `licence-notice-versions: ${name} still holds a "{{version:" token after the fill`
            );
          }
          writeFileSync(file, filled);
        }
      },
    },
  };
}

// Build provenance (#36; Frank round 3 on #1019). The licence disclosure's
// completeness test walks the package-lock runtime closure, which cannot see
// code the BUILD writes into `dist/` from a dev dependency — a bundler
// runtime, a polyfill, a generated service worker. This records every such
// piece that lands in the output, with its owning package, in
// `dist/build-provenance.json` (outside the precache globPatterns, like
// version.json); tests/dist-source-offer.test.ts fails when it names a package
// the disclosure does not cover. Recorded:
// - every bundled module (app and worker builds) whose id is virtual (`\0…`,
//   attributed from the id by `virtualModuleOwner` in src/lib/build-provenance.ts:
//   `\0<pkg>@<version>/…` names both, `\0vite/…` names the package) or
//   resolves into a dev package,
// - every bare `@import`/`@plugin` a bundled stylesheet pulls from a dev
//   package (PostCSS inlines Tailwind's CSS outside the module graph),
// - every emitted `.js` no chunk accounts for and public/ did not supply
//   (vite-plugin-pwa's generateSW step), attributed by GENERATED_JS. An
//   unrecognised one gets a null package, which the gate fails on.
// Each entry carries the owner's installed version and `license`; a package
// that is not installed, or names no licence, is recorded with nulls.
// `@oxc-project/runtime` is an exact dev dependency only so its package.json
// and LICENSE are on disk for this lookup and the notices: Rolldown inlines
// the helpers from its own binary, and the pin must equal the version in the
// ids it emits, or the entry records nulls and the gate fails.
interface Provenance extends Owner {
  module: string;
}

const GENERATED_JS: readonly (readonly [RegExp, string])[] = [
  [/^sw\.js$/, "workbox-build"],
  [/^workbox-[\w-]+\.js$/, "workbox-build"],
  [/^registerSW\.js$/, "vite-plugin-pwa"],
];

function buildProvenancePlugins(): { app: Plugin; worker: () => Plugin[] } {
  const root = import.meta.dirname;
  const lock = JSON.parse(
    readFileSync(path.join(root, "package-lock.json"), "utf8")
  ) as { packages: Record<string, { dev?: boolean }> };
  const found = new Map<string, Provenance>();
  const chunks = new Set<string>();
  const readManifest = (dir: string): Manifest | null => {
    const file = path.join(root, dir, "package.json");
    return existsSync(file)
      ? (JSON.parse(readFileSync(file, "utf8")) as Manifest)
      : null;
  };
  const record = (module: string, pkg: string | null, dir?: string) => {
    const m = pkg ? readManifest(dir ?? `node_modules/${pkg}`) : null;
    found.set(
      module,
      m?.version && m.license
        ? { module, package: pkg, version: m.version, license: m.license }
        : { module, package: null, version: null, license: null }
    );
  };
  const recordCss = (file: string, seen: Set<string>) => {
    if (seen.has(file) || !existsSync(file)) return;
    seen.add(file);
    const css = readFileSync(file, "utf8");
    for (const [, spec] of css.matchAll(
      /@(?:import|plugin)\s+["']([^"']+)["']/g
    )) {
      if (spec!.startsWith(".")) {
        recordCss(path.resolve(path.dirname(file), spec!), seen);
      } else if (lock.packages[`node_modules/${pkgOf(spec!)}`]?.dev) {
        record(
          `@import "${spec}" in ${toPosixPath(path.relative(root, file))}`,
          pkgOf(spec!)
        );
      }
    }
  };
  const recordModule = (rawId: string) => {
    if (rawId.startsWith("\0")) {
      const module = rawId.replace("\0", "\\0");
      const owner = virtualModuleOwner(rawId, (pkg) =>
        readManifest(`node_modules/${pkg}`)
      );
      found.set(module, { module, ...owner });
      return;
    }
    const id = rawId.split("?")[0]!;
    const rel = path.relative(root, id);
    if (!path.isAbsolute(id) || rel.startsWith("..")) return record(id, null);
    const entry = nodeModulesEntry(rel);
    if (!entry) {
      if (id.endsWith(".css")) recordCss(id, new Set());
      return;
    }
    if (lock.packages[entry.dir]?.dev) {
      record(entry.rel, entry.pkg, entry.dir);
    }
  };
  const collect = (name: string): Plugin => ({
    name,
    apply: "build",
    generateBundle(_options, bundle) {
      for (const out of Object.values(bundle)) {
        if (out.type !== "chunk") continue;
        chunks.add(out.fileName);
        out.moduleIds.forEach(recordModule);
      }
    },
  });
  let outDir = "";
  let publicDir = "";
  // Rollup's own chunk `fileName`s (recorded into `chunks` in `collect`
  // above) are always POSIX-style, even on a Windows build; `path.relative`
  // here is the OS-native one, so the comparison below (`chunks.has(file)`)
  // needs both sides normalized to the same convention (#1083) — done once,
  // here, rather than at every call site that reads a walked path.
  const walk = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory()
        ? walk(path.join(dir, e.name))
        : [toPosixPath(path.relative(outDir, path.join(dir, e.name)))]
    );
  const app: Plugin = {
    ...collect("build-provenance"),
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
      publicDir = config.publicDir;
    },
    // After vite-plugin-pwa's own closeBundle, which runs generateSW.
    closeBundle: {
      order: "post",
      sequential: true,
      handler() {
        for (const file of walk(outDir)) {
          if (!/\.m?js$/.test(file) || chunks.has(file)) continue;
          if (publicDir && existsSync(path.join(publicDir, file))) continue;
          record(file, GENERATED_JS.find(([re]) => re.test(file))?.[1] ?? null);
        }
        const entries = [...found.values()].sort((a, b) =>
          a.module.localeCompare(b.module)
        );
        writeFileSync(
          path.join(outDir, "build-provenance.json"),
          JSON.stringify(entries, null, 2) + "\n"
        );
      },
    },
  };
  return { app, worker: () => [collect("build-provenance-worker")] };
}

const provenance = buildProvenancePlugins();

// Native build only (#923): overwrite the `sw.js` vite-plugin-pwa's
// `selfDestroying` branch just wrote with `NATIVE_TEARDOWN_SW`, whose teardown
// is bound to the activate event's lifetime via `waitUntil` — the plugin's own
// script is not (see that constant's docblock). `closeBundle` is where the
// plugin writes its worker; `order: "post"` + `sequential` runs this after it.
// `selfDestroying` stays on so the plugin still skips Workbox's generateSW.
function nativeTeardownSwPlugin(): Plugin {
  let outDir = "dist";
  return {
    name: "native-teardown-sw",
    apply: "build",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    closeBundle: {
      order: "post",
      sequential: true,
      handler() {
        writeFileSync(path.join(outDir, "sw.js"), NATIVE_TEARDOWN_SW, "utf8");
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  // Native-only build mode (`vite build --mode native`, `npm run
  // build:native`). Capacitor's WebView loads the bundle from local files
  // (`capacitor.config.ts`, `webDir: "dist"`), so a Workbox offline precache
  // adds nothing there — and a STALE one is the entirety of #923: an APK
  // upgraded in place kept running the old bundle because nothing stopped
  // the Workbox service worker vite-plugin-pwa injects for the web PWA from
  // also registering inside the Capacitor WebView, and Android's app-upgrade
  // path (unlike uninstall) preserves that registration and its Cache
  // Storage entries across the upgrade.
  const isNativeBuild = mode === "native";

  return {
    define: {
      __APP_VERSION__: JSON.stringify(pkg.version),
      __BUILD_SHA__: JSON.stringify(buildSha),
      __BUILD_SHA_FULL__: JSON.stringify(buildShaFull),
      __DEP_VERSIONS__: JSON.stringify(depVersions),
    },
    build: {
      // Pinned to the app's stated floor (#1017 open question 1) rather than
      // left to Vite 8's own default, `"baseline-widely-available"` — a
      // rolling snapshot (`ESBUILD_BASELINE_WIDELY_AVAILABLE_TARGET` in
      // `node_modules/vite/dist/node/chunks/node.js`) that is bumped on every
      // Vite major and today resolves to `safari16.4`/`ios16.4`, above even
      // this floor. `chrome111`/`edge111`/`firefox114` are carried over
      // unchanged from that same default: the Android floor
      // (`android/variables.gradle`'s `minSdkVersion = 24`, Android 7.0) is
      // stated everywhere (this file's own draft wording,
      // `docs/native/system-requirements.md`) as conditional on Android
      // System WebView being kept up to date, so nothing found this build
      // checking called for lowering those three.
      //
      // The Safari/iOS entries are **15.4, not the app's original 15.0**
      // floor. #1051 found that the
      // O4 CSS (`src/app/styles/3-components/menus.css`, `sheets.css`, `motion.css`)
      // ships a `:has()` selector that needs Safari/iOS 15.4 (caniuse-lite's
      // `data/features/css-has.js`) — a real gap against 15.0 that no
      // `build.target`/`cssTarget` setting can close (verified: LightningCSS
      // passes `:has()` through unchanged and warning-free at any target;
      // there is no downlevel transform for a CSS selector). #1052 gave the
      // DRI two options — raise the floor, or rewrite 13 `:has()` sites — and
      // the decision (2026-09-26, "Raise floor to 15.4 (Recommended)") was
      // the former, so the JS/CSS build target here now matches the raised
      // documented floor. The Xcode deployment target matches it:
      // `ios/App/App.xcodeproj/project.pbxproj` sets
      // `IPHONEOS_DEPLOYMENT_TARGET = 15.4` at all four sites (#1055). See
      // `docs/native/system-requirements.md` for the full resolution.
      //
      // This is otherwise a forward guard, not a fix for something broken
      // today: a build-artifact scan (`tests/build-target-floor.test.ts`,
      // gated on `dist/` the same way `tests/dist-css.test.ts` is) found no
      // JS syntax in the current `dist/` that the OLD Vite default wouldn't
      // already have shipped safely to iOS 15.4 — but nothing pinned that, so
      // a future dependency or source change using e.g. a class static
      // initialization block (needs Safari/iOS 16.4 per
      // `@babel/compat-data`'s `data/plugins.json`,
      // `transform-class-static-block`) would have shipped untranspiled and
      // silently broken below 16.4. Pinning the target here means Vite's own
      // `vite:esbuild-transpile` `renderChunk` pass (real esbuild, not just
      // rolldown's bundler pass — `resolveEsbuildTranspileOptions` in the
      // same vite chunk) downlevels or fails the build on such syntax instead
      // of shipping it untouched. `build.cssTarget` (LightningCSS's
      // `targets`, the active CSS minifier here since `cssMinify` defaults to
      // `true` for a non-`lib` build) derives from this same value
      // (`cssTarget: merged.cssTarget ?? merged.target`), so one setting
      // covers both.
      target: ["chrome111", "edge111", "firefox114", "safari15.4", "ios15.4"],
      rollupOptions: {
        // `main.tsx` dynamically imports the Playwright smoke harness (#251),
        // gated on `import.meta.env.MODE === "e2e"`. That runtime guard alone
        // would NOT keep it out of a real build: Rollup discovers a dynamic
        // `import()` target from the module graph regardless of a surrounding
        // condition, so `src/app/e2e-harness.ts` would still be bundled as a
        // reachable (if never actually reached) chunk in `staging`/`main`'s
        // build. Marking it EXTERNAL for every mode but `"e2e"` is what
        // actually excludes it — Rollup then never resolves or bundles the
        // module at all. Verified directly against `dist/`'s output, not
        // inferred (see the PR's local run notes).
        external: mode === "e2e" ? [] : [/\/e2e-harness(\.tsx?)?$/],
      },
    },
    worker: { plugins: provenance.worker },
    plugins: [
      react(),
      versionJsonPlugin(),
      bakedTemplatePackagesPlugin(),
      localeHtmlPlugin(),
      licenceNoticeVersionsPlugin(),
      provenance.app,
      ...(isNativeBuild ? [nativeTeardownSwPlugin()] : []),
      VitePWA({
        registerType: "autoUpdate",
        // The manifest's three icon PNGs already match `globPatterns` (`png`),
        // so letting the plugin add them again precached each twice (#161).
        // tests/precache-manifest.test.ts pins one entry per url.
        includeManifestIcons: false,
        // `dev-dist` lets us verify offline behaviour in `vite dev` instead of
        // discovering service-worker problems only after a deploy.
        devOptions: { enabled: true, type: "module" },
        // Web build: unchanged default ("auto" — vite-plugin-pwa's own
        // auto-injected `<script>` still registers `/sw.js` on `window`'s
        // `load`, exactly as today). Native build (#923): no injected
        // registration script at all, so nothing in a fresh native install can
        // create a service-worker registration through the default path —
        // `src/hooks/register-service-worker.ts` is the one place a native
        // build may choose to register, and it always chooses not to
        // (`isNativeShell()`). Explicit rather than left to the "auto" default
        // for BOTH builds: `injectRegister === "auto"` also happens to be what
        // makes vite-plugin-pwa set `workbox.skipWaiting`/`clientsClaim` for us
        // below (`node_modules/vite-plugin-pwa/dist/index.js`, the
        // `registerType === "autoUpdate"` branch) — setting those two
        // explicitly, rather than relying on that side effect, is what keeps
        // the web build's behaviour identical once `injectRegister` starts
        // varying by mode.
        injectRegister: isNativeBuild ? false : "auto",
        // Native build only (#923): skip the normal Workbox precache worker.
        // The plugin's `selfDestroying` branch writes its own teardown script,
        // which `nativeTeardownSwPlugin` above then replaces with
        // `NATIVE_TEARDOWN_SW` (lifetime-bound via `waitUntil`). The emitted
        // `dist/sw.js` is what actually reaches a phone that
        // upgraded in place while still running an OLD worker: the browser's
        // OWN service-worker update check re-fetches the already-registered
        // `sw.js` script URL and byte-compares it — independent of whatever
        // JavaScript this build ships, so it works even on the very first
        // native launch after the upgrade, before any of this build's own code
        // has run. `src/hooks/register-service-worker.ts` is the runtime
        // belt-and-braces line for every launch after that.
        selfDestroying: isNativeBuild,
        workbox: {
          // Audio lives in IndexedDB, not the Cache API. The OBS thumbnails
          // (public/obs/thumbs — 598 files, 2.5 MB) were excluded from the
          // precache by #177 while no screen read them. The Template Library
          // (#246, `components/template-picker.tsx`) reads one now, so `jpg` is
          // RESTORED below, as ADR 0006's 2026-09-04 amendment required: the
          // cost is ~611 precache entries on a first install, and the rows
          // would otherwise draw broken images offline.
          //
          // History (ADR 0006, 2026-09-04 amendment): when a screen reads OBS
          // frame imagery — imports/calls `thumbUrl`, or otherwise references
          // the `/obs/thumbs/` path (the Template Library, #33) — RESTORE `jpg`
          // here so the set is precached for offline first-run again. This is a
          // reader-gated exception, NOT a move to runtime-caching, which ADR
          // 0006 rejected for its stranding risk. See #177;
          // tests/precache-manifest.test.ts pins the allowlist so `jpg` (and any
          // broader glob) cannot return unnoticed.
          //
          // `txt` precaches the licence texts under `public/licenses/` (#36) so
          // the LGPL notice resolves offline in the field, same as the app shell
          // — small files (the largest is the ~42 KB LGPL text), unrelated to the
          // thumbnail exclusion above.
          globPatterns: ["**/*.{js,css,html,svg,png,jpg,woff2,txt}"],
          // 4 MiB per asset, up from Workbox's 2 MiB default (#1797): the baked
          // template packages are one lazy chunk, and the 66 Bible books make
          // it larger than 2 MiB. Over the limit, vite-plugin-pwa stops the
          // build ("Assets exceeding the limit"). The limit is global; tests/precache-manifest.test.ts
          // pins it and checks that the bake chunk is the only precached file
          // over 2 MiB. One chunk per book is the follow-up.
          maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
          navigateFallback: "index.html",
          // `version.json` is deliberately outside globPatterns (comment above
          // `versionJsonPlugin`) so a `fetch()` always reaches the origin, never
          // a cached copy. But Workbox's navigateFallback intercepts *every*
          // same-origin navigation request, not just missing routes — without
          // this denylist entry, a browser *navigating* to /version.json
          // (typed in the address bar, opened as a link) on an installed PWA
          // would still be served the cached index.html shell. AGENTS.md's
          // "Confirming a deploy" claim that fetching it always reaches the
          // origin is about `check:deploy`'s Node fetch (not navigation-mode,
          // never intercepted); this keeps that true for a browser navigation
          // too (round-3 George #2).
          //
          // Workbox matches this against the request URL's `pathname + search`,
          // so the pattern must tolerate a query string: `check-deploy.mjs`
          // fetches `/version.json?t=<timestamp>` to bust intermediate caches,
          // and a `$`-anchored `/^\/version\.json$/` did not match that at all
          // — the exact URL form this entry exists for was still falling
          // through to the shell (round-5 George G-F2). `(\?|$)` matches the
          // bare path and the query form while still rejecting a different file
          // that merely starts the same way (`/version.jsonfoo`).
          // tests/precache-manifest.test.ts pins that behaviour against this
          // literal.
          // The licence texts (#36) are real files, not app routes: keep the SPA
          // navigate-fallback from answering a `/licenses/*.txt` miss with the app
          // shell instead of the licence (George G1). The About panel reads them
          // by fetch, not navigation, so this only hardens the edge. `(\?|$)` for
          // the same query-string reason as the version.json entry above (#823);
          // tests/about-licence-text.test.ts pins it.
          navigateFallbackDenylist: [/^\/version\.json(\?|$)/, /\.txt(\?|$)/],
          cleanupOutdatedCaches: true,
          // Explicit rather than left to `injectRegister === "auto"`'s side
          // effect (see the comment above `injectRegister`) — `true` either
          // way for the web build, which is what today's behaviour already is;
          // simply unused for the native build, since `selfDestroying: true`
          // skips `generateSW` (and so this whole `workbox` object) entirely.
          skipWaiting: true,
          clientsClaim: true,
        },
        manifest: {
          name: "translationCore Mobile",
          short_name: "translationCore Mobile",
          description:
            "Offline audio notebook and editor for oral Bible translation",
          // Same locale the document is labelled with, not a second copy of it
          // (#169). `dir` was absent entirely: a manifest with no direction
          // leaves the install prompt and the app-list entry laid out
          // left-to-right whatever language their text is in.
          lang: SHIPPED_LOCALE.tag,
          dir: SHIPPED_LOCALE.dir,
          start_url: "/",
          scope: "/",
          display: "standalone",
          orientation: "portrait",
          // `--p-cool-950`, which `--s-floor` resolves to in the dark theme.
          // Was #0b0f14 — a value no token in this app has ever had, so the
          // install splash and the task-switcher tint were two units off the
          // floor the body actually paints (#171). A manifest is read at install
          // time and cannot follow a runtime theme switch, so this necessarily
          // stays DARK even for a translator who has chosen the light screen;
          // what does follow them is `meta[name="theme-color"]`, repainted from
          // the computed token in `hooks/use-theme.ts`.
          background_color: "#0b1016",
          theme_color: "#0b1016",
          icons: [
            {
              src: "/icons/icon-192.png",
              sizes: "192x192",
              type: "image/png",
              purpose: "any",
            },
            {
              src: "/icons/icon-512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "any",
            },
            {
              src: "/icons/icon-maskable-512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
          ],
        },
      }),
    ],
    resolve: {
      alias: { "@": path.resolve(import.meta.dirname, "./src") },
    },
  };
});
