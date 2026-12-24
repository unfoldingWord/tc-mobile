import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { resolveDistGate } from "./dist-gate";
import { stripCodeComments } from "./strip-code-comments";

// The Workbox precache manifest is generated at build time from the
// `workbox.globPatterns` in vite.config.ts, so what it contains cannot be
// asserted without a full production build. This pins the one knob that
// decides it, and couples that knob to whether a screen actually reads the
// thumbnails.
//
// #177 removed the OBS thumbnails (public/obs/thumbs/*.jpg — 598 files, ~80%
// of the precache bytes) from the precache because no shipped screen reads
// them yet: a first install over a slow link should not fetch 2.6 MB of
// pictures nothing draws, and Workbox's atomic install restarts on any one
// failed fetch. This is a temporary, reader-gated exception (ADR 0006,
// 2026-09-04 amendment), NOT a permanent ban and NOT a switch to
// runtime-caching. When a screen reads OBS frame imagery — via `thumbUrl` or
// a hand-built /obs/thumbs/ path (the Template Library, #33, is the expected
// case) — `jpg` must be RESTORED to `globPatterns` (and INTENDED below
// updated in the same change, on purpose) — otherwise the tiles are
// precached nowhere, there is no runtimeCaching, and a field install strands
// on broken images. The reader-gated test below fails exactly that omission.
// #219 widened what counts as "reads" beyond the `thumbUrl` identifier, and
// #280 replaced the raw-text scan with an AST walk — see `readsObsImagery`
// below. (A `frame.image` CDN read is deliberately NOT one of the matched
// shapes — see the comment there, #232 round-1 review, finding C1.)
const ROOT = path.resolve(import.meta.dirname, "..");
const CONFIG = path.join(ROOT, "vite.config.ts");
const SRC = path.join(ROOT, "src");
// The definition site of `thumbUrl`, and the template adapter that writes its
// path into each segment of the OBS package (#1466). Both produce the path and
// draw nothing, so neither is read as a reader. With the adapter in between, a
// screen reaches the thumbnails by loading the package, so an import of
// `loadObsTemplate` counts as a reader exactly as an import of `thumbUrl` does
// (READER_SYMBOLS below).
const PRODUCERS = [
  path.join(SRC, "lib", "obs", "catalog.ts"),
  path.join(SRC, "lib", "templates", "obs.ts"),
];
const READER_SYMBOLS = new Set(["thumbUrl", "loadObsTemplate"]);

// The exact allowlist the app shell needs, and nothing more. `jpg` is absent
// by #177; #246's Template Library picker is the reader that restored it, a
// deliberate edit here plus in vite.config.ts.
// `txt` is present for the offline licence texts under public/licenses/ (#36).
const INTENDED = ["**/*.{js,css,html,svg,png,jpg,woff2,txt}"];

// Both readers take the config with its comments removed (#822): each returns
// the FIRST match, so a commented-out copy of the good entry above the live one
// would otherwise be what they read. The parsing strip, because the glob string
// itself holds a `/*` that `stripComments` would treat as a comment opening.
function configSource(): string {
  return stripCodeComments(readFileSync(CONFIG, "utf8"), "vite.config.ts");
}

function globPatterns(): string[] {
  const source = configSource();
  const match = source.match(/globPatterns:\s*\[([^\]]*)\]/);
  const body = match?.[1];
  if (body === undefined)
    throw new Error("could not find globPatterns in vite.config.ts");
  return [...body.matchAll(/"([^"]+)"/g)].map((m) => m[1] ?? "");
}

// The `navigateFallbackDenylist`'s version.json entry, lifted out of
// vite.config.ts as a live RegExp rather than retyped here — a copy would pass
// while the config's own pattern regressed, which is exactly the class of bug
// this pins. The denylist holds a second entry too (`/\.txt(\?|$)/`, the offline
// licence texts, #36), so this grabs the FIRST entry (version.json), tolerating
// a trailing `,` before the next entry rather than requiring the array to end.
function navigateFallbackDenylist(): RegExp {
  const source = configSource();
  const match = source.match(
    /navigateFallbackDenylist:\s*\[\s*\/(.*?)\/[gimsuy]*\s*[,\]]/
  );
  const body = match?.[1];
  if (body === undefined)
    throw new Error(
      "could not find the version.json navigateFallbackDenylist entry in vite.config.ts"
    );
  return new RegExp(body);
}

// The emitted service worker's precache manifest, when a build exists.
// generateSW inlines it as `precacheAndRoute([{url:"...",revision:...},...])`.
const SW = path.join(ROOT, "dist", "sw.js");

// generateSW emits the manifest in one of TWO shapes, and which one depends on
// the ambient `NODE_ENV` rather than on anything in this repo:
//
//   NODE_ENV unset or "production"  ->  {url:"registerSW.js",revision:"..."}
//   NODE_ENV="development"          ->  { "url": "registerSW.js", ... }
//
// A parser that matches only the first is BLIND, not red, on the second: it
// returns `[]`, every `filter` over it finds no offender, and the assertion
// passes vacuously. The `toBeGreaterThan(0)` floor below is the only reason
// that surfaces as a failure at all — and it surfaces as a confusing one,
// since the manifest is fine and the reader is broken.
//
// The build-artifact caller (`npm run test:dist`) reads whichever shape the
// preceding build emitted. Support both development and production output;
// `NODE_ENV` must not change whether this parser can inspect the manifest.
//
// Matching both shapes is what makes this a reader of the manifest rather than
// a reader of the minifier.
const PRECACHE_URL = /"?url"?\s*:\s*"([^"]+)"/g;

/** The manifest's urls, parsed out of an emitted `sw.js` source. Split from
 *  the file read so both emitted shapes can be pinned without two builds. */
function parsePrecachedUrls(source: string): string[] {
  const match = source.match(/precacheAndRoute\(\[(.*?)\],/s);
  const body = match?.[1];
  if (body === undefined)
    throw new Error("could not find precacheAndRoute([...]) in dist/sw.js");
  return [...body.matchAll(PRECACHE_URL)].map((m) => m[1] ?? "");
}

const PRECACHE_ENTRY =
  /"?url"?\s*:\s*"([^"]+)"\s*,\s*"?revision"?\s*:\s*(?:"([^"]*)"|null)/g;

/** `{ url: revision }` for the manifest's entries (null when Workbox carries
 *  no revision, as for a hashed asset). Both emitted shapes, as above. */
function parsePrecachedRevisions(source: string): Map<string, string | null> {
  const match = source.match(/precacheAndRoute\(\[(.*?)\],/s);
  const body = match?.[1];
  if (body === undefined)
    throw new Error("could not find precacheAndRoute([...]) in dist/sw.js");
  return new Map(
    [...body.matchAll(PRECACHE_ENTRY)].map((m) => [m[1] ?? "", m[2] ?? null])
  );
}

function precachedUrls(): string[] {
  return parsePrecachedUrls(readFileSync(SW, "utf8"));
}

function tsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...tsFiles(full));
    else if (/\.tsx?$/.test(entry.name)) out.push(full);
  }
  return out;
}

// A shipped module "reads" OBS frame imagery — the thing the precache
// decision actually turns on — two ways, neither of which requires going
// through the `thumbUrl` symbol (#219):
//
// 1. Imports `thumbUrl`, under any local alias, or calls it through a
//    namespace import (`catalog.thumbUrl(...)`).
// 2. Hand-builds the `/obs/thumbs/…` path itself instead of calling
//    `thumbUrl` — the same bundled file, reached without the symbol the old
//    check tracked.
//
// #280 (deferred from #232 round-1, Frank #2): the previous check ran these
// as regexes over each file's RAW TEXT, so a `//` comment or doc link that
// merely mentioned `thumbUrl` or `/obs/thumbs/` tripped the gate exactly as a
// real reader would, and the reverse — `const fn = thumbUrl; fn(...)`, or
// any other indirection between an import and its call site — could slip
// past a regex built to match a specific call shape. Below walks the real
// syntax tree instead (`ts.createSourceFile` — already a dependency; see
// `tests/types-erasable.test.ts` for the existing precedent). A `//` or
// JSDoc comment is trivia the walk never visits, so it cannot register no
// matter what it says. And checking the import specifier's ORIGINAL name
// (`propertyName ?? name`) rather than guessing at call shapes means every
// downstream use of `thumbUrl` — direct call, reassignment, whatever —
// is caught at the one point a file must go through to have the symbol at
// all, so there is no longer a call shape left to miss.
//
// Deliberately NOT matched:
//
// - `frame.image` (matched, then dropped again — #232 round-1 review,
//   finding C1). `ObsFrame.image` (src/types/obs.ts) is an *absolute*
//   `cdn.door43.org` URL, a different URL space from the same-origin
//   `/obs/thumbs/…` this guard actually controls. Workbox never intercepts a
//   cross-origin CDN request, so restoring `jpg` to `globPatterns` would not
//   serve a `frame.image` reader at all — it would just add ~2.5 MB / 598
//   dead precache entries. A screen that reads `frame.image` needs a
//   different remedy (use `thumbUrl` instead of the CDN URL), not this gate.
//   The comment that previously justified matching it cited the pre-pivot
//   recording view as precedent for that CDN path being real; that view is
//   gone (removed in B2–B4, see README.md), so the precedent no longer
//   exists in the tree.
// - The door43.org CDN host as a bare string (dropped in an earlier QA
//   round, `4c3ef0f`). That pattern is too wide — it fires on any comment,
//   doc link, or unrelated fetch that happens to name the host, and a false
//   positive here fails CI with "jpg must be restored" until 2.5 MB of
//   thumbnails are added back.

/** The name a call expression's callee resolves to as plain text — an
 *  identifier (`thumbUrl(...)`) or a property access (`catalog.thumbUrl(...)`).
 *  Anything else (a computed access, a call on a call result, …) is not a
 *  shape this guard recognises and returns `undefined`. */
function calleeName(expr: ts.Expression): string | undefined {
  if (ts.isIdentifier(expr)) return expr.text;
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
  return undefined;
}

/** The literal text of every string/template piece a node IS — not a
 *  substring search over the source, so a comment or JSDoc tag containing
 *  the same characters is not a "piece" because it is not a literal node at
 *  all. */
function literalPieces(node: ts.Node): string[] {
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isTemplateExpression(node))
    return [
      node.head.text,
      ...node.templateSpans.map((span) => span.literal.text),
    ];
  return [];
}

/** Whether `source` reads OBS frame imagery, per the two ways described
 *  above. Parses with the real TypeScript grammar for `fileName`'s extension
 *  (`createSourceFile` infers `.ts` vs `.tsx` from it), so JSX attribute
 *  literals are ordinary string-literal nodes here too. */
function readsObsImagery(source: string, fileName: string): boolean {
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    false
  );

  function visit(node: ts.Node): boolean {
    // Checked at the ImportDeclaration, not by visiting ImportSpecifier
    // nodes directly (`createSourceFile` was called with `setParentNodes:
    // false` above, so a specifier cannot walk back up to its ImportClause
    // via `.parent`): a type-only import is erased at build time, so it
    // cannot reach `/obs/thumbs/` at runtime and must not count as a reader
    // (#786/#845). Both spellings are type-only and are skipped — the whole
    // clause (`import type { thumbUrl } from …`, `clause.isTypeOnly`) and a
    // single specifier (`import { type thumbUrl } from …`,
    // `specifier.isTypeOnly`).
    if (ts.isImportDeclaration(node) && node.importClause) {
      const clause = node.importClause;
      if (
        !clause.isTypeOnly &&
        clause.namedBindings &&
        ts.isNamedImports(clause.namedBindings)
      ) {
        for (const specifier of clause.namedBindings.elements) {
          if (
            !specifier.isTypeOnly &&
            READER_SYMBOLS.has((specifier.propertyName ?? specifier.name).text)
          )
            return true;
        }
      }
    }

    if (ts.isCallExpression(node)) {
      const callee = calleeName(node.expression);
      if (callee !== undefined && READER_SYMBOLS.has(callee)) return true;
    }

    // "obs/thumbs/" without the leading slash: it also matches the relative
    // path the OBS template package stores (#1466).
    if (literalPieces(node).some((text) => text.includes("obs/thumbs/")))
      return true;

    return ts.forEachChild(node, visit) ?? false;
  }

  return visit(sourceFile);
}

function obsThumbnailReaders(): string[] {
  return tsFiles(SRC)
    .filter((file) => !PRODUCERS.includes(file))
    .filter((file) => readsObsImagery(readFileSync(file, "utf8"), file))
    .map((file) => path.relative(ROOT, file));
}

// Workbox's per-asset limit (#1797). It was the 2 MiB default until the 66
// baked Bible books made the bake chunk larger than that, and over the limit
// vite-plugin-pwa stops the build. Raising it is global, so the dist case below also
// pins that the bake chunk is the ONLY precached file over the old 2 MiB.
const MIB = 1024 * 1024;
const PRECACHE_FILE_LIMIT = 4 * MIB;

function maximumFileSize(): number {
  const match = configSource().match(
    /maximumFileSizeToCacheInBytes:\s*([\d\s*]+),/
  );
  if (!match?.[1])
    throw new Error(
      "could not find maximumFileSizeToCacheInBytes in vite.config.ts"
    );
  return match[1]
    .split("*")
    .map((n) => Number(n.trim()))
    .reduce((a, b) => a * b, 1);
}

describe("workbox's per-asset precache limit (#1797)", () => {
  it("is 4 MiB, set explicitly", () => {
    expect(maximumFileSize()).toBe(PRECACHE_FILE_LIMIT);
  });
});

describe("workbox precache globPatterns", () => {
  it("matches the intended allowlist exactly", () => {
    // Exact-set, not a token scan: a broader glob (`**/*`) or an added
    // `obs/thumbs/*` must fail here just as re-adding `jpg` does. Changing the
    // precached set is a deliberate act, and updating INTENDED is how it is
    // recorded.
    expect(globPatterns()).toEqual(INTENDED);
  });
});

describe("navigateFallbackDenylist keeps /version.json off the SPA shell", () => {
  // round-5 George G-F2: round 3 added the denylist entry but anchored it
  // `/^\/version\.json$/`. Workbox tests `navigateFallbackDenylist` against
  // the request URL's `pathname + search`, so the `$` meant the entry did NOT
  // match `/version.json?t=<timestamp>` — precisely the cache-busting URL form
  // `scripts/check-deploy.mjs` builds — and a browser navigation to that URL
  // on an installed PWA was still served the cached index.html shell. The
  // round-3 comment in vite.config.ts claimed otherwise.
  const denylist = navigateFallbackDenylist();

  it("matches the bare path", () => {
    expect(denylist.test("/version.json")).toBe(true);
  });

  it("matches the cache-busting query form check-deploy.mjs actually fetches", () => {
    expect(denylist.test("/version.json?t=1757520000000")).toBe(true);
  });

  it("does not match a different file that merely starts the same way", () => {
    expect(denylist.test("/version.jsonfoo")).toBe(false);
    expect(denylist.test("/version.json.bak")).toBe(false);
  });

  it("does not match an unrelated route", () => {
    expect(denylist.test("/other.json")).toBe(false);
    expect(denylist.test("/books/1")).toBe(false);
  });
});

// round-5 George G-F3: "version.json is never precached" was protected only
// indirectly, by `.json` sitting outside globPatterns — nothing read the
// manifest workbox actually emitted. This does, and it catches the routes the
// glob check cannot see (an `additionalManifestEntries`, a workbox option or
// plugin change that injects an entry directly).
//
// TWO limitations, stated rather than glossed, because a reader must not take
// a green run here for more than it is:
//
//   1. It needs a build, so it runs only where one is guaranteed to precede
//      it — `npm run test:dist`, which `npm run verify` invokes after `npm
//      run build` and which ci.yml's build-artifact step calls after its own.
//      Everywhere else it skips, and it skips whether or not a `dist/`
//      happens to be lying around. See `./dist-gate` for why the artifact's
//      presence decides nothing (#568).
//   2. What it reads is the last build's output. A green result is a
//      statement about that build, not an unconditional proof about source
//      that was never rebuilt.
//
// The always-on half of the invariant is the exact-allowlist assertion above:
// `json` cannot enter globPatterns without failing that, unskippably and with
// no build required.
// The manifest READER, pinned against both shapes generateSW emits, with no
// build required — so this runs in CI's Quality job and on a fresh clone,
// unlike the build-dependent block below. #522.
//
// Both directions are pinned on purpose (AGENTS.md, "a gate is tested in both
// states"): each shape must PARSE (green on a legitimate build) and each shape
// must SURFACE a version.json entry (red on the state the gate exists to
// catch). Pinning only the first would let the parser regress to matching
// nothing and still look green here.
describe("the precache manifest reader (#522)", () => {
  // Trimmed from real `dist/sw.js` output, one per NODE_ENV.
  const MINIFIED =
    'precacheAndRoute([{url:"registerSW.js",revision:"abc"},{url:"index.html",revision:"def"}],{});';
  const DEVELOPMENT = `precacheAndRoute([{
    "url": "registerSW.js",
    "revision": "abc"
  }, {
    "url": "index.html",
    "revision": "def"
  }], {});`;

  it("parses the minified shape (NODE_ENV unset or production — what CI builds)", () => {
    expect(parsePrecachedUrls(MINIFIED)).toEqual([
      "registerSW.js",
      "index.html",
    ]);
  });

  it("parses the development shape (NODE_ENV=development — what uw-sandbox builds)", () => {
    expect(parsePrecachedUrls(DEVELOPMENT)).toEqual([
      "registerSW.js",
      "index.html",
    ]);
  });

  it("surfaces a version.json entry in the minified shape", () => {
    const offending = MINIFIED.replace("index.html", "version.json");
    expect(parsePrecachedUrls(offending)).toContain("version.json");
  });

  it("surfaces a version.json entry in the development shape", () => {
    const offending = DEVELOPMENT.replace("index.html", "version.json");
    expect(parsePrecachedUrls(offending)).toContain("version.json");
  });

  it("reads the revision beside each url in both shapes (#1415)", () => {
    expect(parsePrecachedRevisions(MINIFIED).get("index.html")).toBe("def");
    expect(parsePrecachedRevisions(DEVELOPMENT).get("index.html")).toBe("def");
    expect(
      parsePrecachedRevisions(
        'precacheAndRoute([{url:"a.js",revision:null}],{});'
      ).get("a.js")
    ).toBeNull();
  });

  it("throws rather than returning [] when there is no manifest at all", () => {
    // A silent [] here is the failure mode this whole block exists to stop:
    // it would satisfy every `filter`-based assertion vacuously.
    expect(() => parsePrecachedUrls("// no service worker here")).toThrow(
      /precacheAndRoute/
    );
  });
});

// Which of these two build-artifact suites runs is decided by the caller,
// never by whether a `dist/` happens to be lying around from an earlier
// command — see `./dist-gate` (#568).
const GATE = resolveDistGate(existsSync(SW), "dist/sw.js");

describe.skipIf(GATE === "skip")(
  "the emitted precache manifest (dist/sw.js, requires a prior `npm run build`)",
  () => {
    it("never contains version.json", () => {
      const urls = precachedUrls();
      // Non-empty, or an empty parse would vacuously satisfy the assertion.
      expect(urls.length).toBeGreaterThan(0);
      const offenders = urls.filter(
        (url) => url === "version.json" || url.endsWith("/version.json")
      );
      expect(
        offenders,
        "version.json must never be precached: a post-promotion check fetching it has to reach the origin, not a service-worker cache (AGENTS.md, 'Confirming a deploy and rolling one back')"
      ).toEqual([]);
    });

    it("lists every url once, including the manifest icons (#161)", () => {
      // vite-plugin-pwa adds the manifest's icons to the precache on top of
      // the glob unless `includeManifestIcons` is false, so each icon PNG was
      // listed twice (two entries, one fetch each at install).
      const urls = precachedUrls();
      expect(urls.length).toBeGreaterThan(0);
      const duplicated = urls.filter((url, i) => urls.indexOf(url) !== i);
      expect(duplicated).toEqual([]);
    });

    it("carries, for each licence text, the md5 of the file as built (#1415)", () => {
      // The licence notices are filled in `writeBundle`; the service worker's
      // revisions are hashed in `closeBundle`. If that order ever flipped, the
      // revision would be of the tokenised source and an installed app would
      // keep an old notice after a version bump. Web build only: the native
      // build replaces sw.js with a teardown that has no precache, and
      // `test:dist:native` does not run this file.
      const dir = path.join(ROOT, "dist", "licenses");
      const built = readdirSync(dir).filter((f) => f.endsWith(".txt"));
      expect(built.length).toBeGreaterThan(0);
      const revisions = parsePrecachedRevisions(readFileSync(SW, "utf8"));
      for (const name of built) {
        // A revision equal to the md5 of the built file proves the hash was
        // taken after the fill, not that the fill happened: a file that
        // still holds a token would hash cleanly. Match the bare prefix so a
        // spaced `{{version: react}}` is caught too.
        expect(
          readFileSync(path.join(dir, name), "utf8").includes("{{version:"),
          `licenses/${name} still holds an unfilled "{{version:" token`
        ).toBe(false);
        const md5 = createHash("md5")
          .update(readFileSync(path.join(dir, name)))
          .digest("hex");
        expect(
          revisions.get(`licenses/${name}`),
          `licenses/${name} is not precached with the md5 of the built file`
        ).toBe(md5);
      }
    });

    it("still precaches the three manifest icons, once each (#161)", () => {
      const urls = precachedUrls();
      for (const icon of [
        "icons/icon-192.png",
        "icons/icon-512.png",
        "icons/icon-maskable-512.png",
      ]) {
        expect(urls.filter((url) => url === icon)).toEqual([icon]);
      }
    });

    // The baked template packages (#1450 plan task 6) are a lazy `.js`
    // chunk, so a baked package lists offline. `template-bake.json` is the
    // build's own record of that chunk and the ids it baked; the chunk's text
    // is checked against it, so a record that drifted from the bundle fails.
    it("precaches the chunk holding the baked template packages (#1450)", async () => {
      const bake = JSON.parse(
        readFileSync(path.join(ROOT, "dist", "template-bake.json"), "utf8")
      ) as { chunk: string | null; packages: string[] };
      expect(bake.chunk).toMatch(/^assets\/[^/]+\.js$/);
      expect(precachedUrls()).toContain(bake.chunk);
      const file = path.join(ROOT, "dist", bake.chunk!);
      // Import the built chunk and read its `export default`: a string
      // search finds an id in a comment or a dead branch, and finds nothing
      // wrong with an empty bake (#1797).
      const mod = (await import(
        /* @vite-ignore */ pathToFileURL(file).href
      )) as {
        default?: unknown;
      };
      expect(Array.isArray(mod.default), "chunk has no default list").toBe(
        true
      );
      const baked = mod.default as { pkg: { id: string } }[];
      expect(baked.map((entry) => entry.pkg.id)).toEqual(bake.packages);
      expect(readFileSync(file, "utf8").includes("tc-mobile-template")).toBe(
        bake.packages.length > 0
      );
    });

    // A file over the limit stops the build, and the case above checks the
    // chunk IS precached. This one catches the other way the global raise can
    // go wrong: another large file slipping in under it.
    it("precaches nothing over 2 MiB but the bake chunk (#1797)", () => {
      const bake = JSON.parse(
        readFileSync(path.join(ROOT, "dist", "template-bake.json"), "utf8")
      ) as { chunk: string | null };
      const sizes = precachedUrls().map((url) => ({
        url,
        bytes: statSync(path.join(ROOT, "dist", url)).size,
      }));
      expect(sizes.length).toBeGreaterThan(0);
      expect(
        sizes.filter((f) => f.bytes > 2 * MIB && f.url !== bake.chunk)
      ).toEqual([]);
    });
  }
);

// The skip above is a convenience for anyone running the suite without a
// build: a missing `dist/sw.js` skips rather than fails, so a plain `npm
// test` exits 0 with nothing built. A skip is also indistinguishable from a
// pass, so the gate makes the other half loud — `npm run test:dist` promises
// a build, and the shared resolver turns that promise into a module-scope
// throw rather than a case in this file that could be deleted.
// `REQUIRE_DIST_BUILD` is a purpose-built flag rather than the ambient `CI`
// variable, which is true wherever tests run, including the passes that
// legitimately have no build yet. See `./dist-gate` for why the loud half
// does not live here.

// `readsObsImagery` pinned directly, on synthetic sources — the same shape
// as `tests/types-erasable.test.ts`'s `runtimeEmit` block: red states first
// (AGENTS.md, "a gate is tested in both states"), so a parser that matched
// everything, or nothing, would be caught here rather than by the
// integration block below, which only ever sees today's real tree.
describe("readsObsImagery (#280 — AST, not raw text)", () => {
  const FILE = "probe.ts";

  it("does not count a // comment mentioning the path as a reader", () => {
    const source =
      "// bundled thumbnails live under /obs/thumbs/ — see catalog.ts\nexport const x = 1;";
    expect(readsObsImagery(source, FILE)).toBe(false);
  });

  it("does not count a doc comment mentioning thumbUrl as a reader", () => {
    // Built from single-character parts rather than typed as a normal block
    // comment: this file is one of the two tests/dist-gate.test.ts is itself
    // gated on, via a raw-text scan of that file for its own two markers.
    // That scan doesn't understand string literals either, so writing this
    // synthetic source in the ordinary way — a literal comment-open marker,
    // eventually followed by a literal comment-close marker — would pair
    // with an unrelated stray open marker elsewhere in THIS file and strip
    // real code (dist-gate.test.ts names the trap; this avoids tripping it,
    // rather than tripping and then explaining it away).
    const star = String.fromCharCode(42);
    const slash = String.fromCharCode(47);
    const source = [
      slash,
      star,
      star,
      "\n * See `thumbUrl` in `@/lib/obs/catalog` for the path shape.\n ",
      star,
      slash,
      "\nexport const x = 1;",
    ].join("");
    expect(readsObsImagery(source, FILE)).toBe(false);
  });

  it("does not count a string that merely names thumbUrl as a reader", () => {
    // Regression against the old regex's `\bthumbUrl\s*\(/`, which matched
    // this text as a call even though it is only a string literal's content.
    const source = 'export const msg = "call thumbUrl(1, 2) to get the path";';
    expect(readsObsImagery(source, FILE)).toBe(false);
  });

  it("counts a real import of thumbUrl as a reader", () => {
    const source =
      'import { thumbUrl } from "@/lib/obs/catalog";\nexport const url = thumbUrl;';
    expect(readsObsImagery(source, FILE)).toBe(true);
  });

  it("counts an aliased import of thumbUrl as a reader, under its alias", () => {
    // The old regex matched `thumbUrl\s*\(` — a call under a RENAMED local
    // binding (`getThumb(...)`) would not contain that text at all. Checking
    // the specifier's original name catches every downstream use of the
    // symbol, aliased or not, at the one point a file must go through to
    // have it.
    const source =
      'import { thumbUrl as getThumb } from "@/lib/obs/catalog";\nconst url = getThumb(1, 2);';
    expect(readsObsImagery(source, FILE)).toBe(true);
  });

  it("counts a namespace call to thumbUrl as a reader", () => {
    const source =
      'import * as catalog from "@/lib/obs/catalog";\nconst url = catalog.thumbUrl(1, 2);';
    expect(readsObsImagery(source, FILE)).toBe(true);
  });

  // #1466: a screen reaches the thumbnails through the OBS template package,
  // whose segments carry the path, so loading the package is reading them.
  it("counts an import of loadObsTemplate as a reader", () => {
    const source =
      'import { loadObsTemplate } from "@/lib/templates/obs";\nexport const p = loadObsTemplate();';
    expect(readsObsImagery(source, FILE)).toBe(true);
  });

  it("counts a namespace call to loadObsTemplate as a reader", () => {
    const source =
      'import * as obs from "@/lib/templates/obs";\nexport const p = obs.loadObsTemplate();';
    expect(readsObsImagery(source, FILE)).toBe(true);
  });

  it("does not count a type-only import of loadObsTemplate as a reader", () => {
    const source =
      'import type { loadObsTemplate } from "@/lib/templates/obs";\nexport type T = typeof loadObsTemplate;';
    expect(readsObsImagery(source, FILE)).toBe(false);
  });

  it("counts a hand-built /obs/thumbs/ string literal as a reader", () => {
    const source = 'export const url = "/obs/thumbs/obs-01-01.jpg";';
    expect(readsObsImagery(source, FILE)).toBe(true);
  });

  // #1466: a package asset path is relative, so the OBS package stores the
  // thumbnail without the leading slash; that spelling is a reader too.
  it("counts a relative obs/thumbs/ package-path literal as a reader", () => {
    const source = 'export const url = "obs/thumbs/obs-01-07.jpg";';
    expect(readsObsImagery(source, FILE)).toBe(true);
  });

  it("counts a hand-built /obs/thumbs/ template literal as a reader", () => {
    const source =
      "export const url = (s: string, f: string) => `/obs/thumbs/obs-${s}-${f}.jpg`;";
    expect(readsObsImagery(source, FILE)).toBe(true);
  });

  it("counts a /obs/thumbs/ JSX attribute literal as a reader", () => {
    const source = 'export const Img = () => <img src="/obs/thumbs/x.jpg" />;';
    expect(readsObsImagery(source, "probe.tsx")).toBe(true);
  });

  // #786/#845: a type-only import of `thumbUrl` is erased at build time, so a
  // file that has only one of these cannot possibly reach `/obs/thumbs/` at
  // runtime. Counting it as a reader would demand the OBS thumbnails (~2.5
  // MB) back in the precache on a false positive.
  it("does not count a clause-level type-only import of thumbUrl as a reader", () => {
    const source =
      'import type { thumbUrl } from "@/lib/obs/catalog";\nexport type T = typeof thumbUrl;';
    expect(readsObsImagery(source, FILE)).toBe(false);
  });

  it("does not count a specifier-level type-only import of thumbUrl as a reader", () => {
    const source =
      'import { type thumbUrl } from "@/lib/obs/catalog";\nexport type T = typeof thumbUrl;';
    expect(readsObsImagery(source, FILE)).toBe(false);
  });
});

describe("OBS thumbnail precache is reader-gated (#177 / ADR 0006)", () => {
  const readers = obsThumbnailReaders();
  const jpgPrecached = globPatterns().some((p) => /\bjpe?g\b/i.test(p));

  if (readers.length === 0) {
    it("keeps jpg out of the precache while no screen reads OBS frame imagery", () => {
      // Today: no src module reads a thumbnail (via `thumbUrl` or a
      // hand-built /obs/thumbs/ path), so the thumbnails must not be
      // precached (#177). Restoring jpg here without a reader would be dead
      // precache weight.
      expect(
        jpgPrecached,
        "no src module reads OBS frame imagery, so jpg must stay out of globPatterns (#177)"
      ).toBe(false);
    });
  } else {
    it("restores jpg to the precache once a screen reads OBS frame imagery", () => {
      // A reader landed (e.g. B7 Template Library, #33) — whether through
      // `thumbUrl` or a hand-built /obs/thumbs/ path. The thumbnails now
      // render on screen, so they must be precached again — otherwise a
      // field install strands on broken tiles, the exact case ADR 0006
      // rejected runtime-caching to avoid.
      expect(
        jpgPrecached,
        `these modules read OBS frame imagery, so jpg must be restored to globPatterns (and INTENDED) or field installs strand on broken tiles (ADR 0006): ${readers.join(", ")}`
      ).toBe(true);
    });
  }
});
