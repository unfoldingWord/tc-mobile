import { existsSync } from "node:fs";

import { defineConfig, devices } from "@playwright/test";

/**
 * Headless Chromium projects for browser boundaries and shipped UI behavior.
 * The project list below maps each spec to its build.
 *
 * TWO builds, two previews — the projects below map each spec to whichever
 * one it needs (round-1 George G3):
 *
 *   - `dist-e2e/` (`vite build --mode e2e`) is the ONLY build that ships
 *     `src/app/e2e-harness.ts` (see `vite.config.ts`), so the harness-driven
 *     assertions 2-4 in `browser-boundary-smoke.spec.ts` need it. Its module
 *     graph carries that extra chunk, so it is NOT the graph anyone installs.
 *   - `dist/` (`npm run build`) is the real shipped build. The service-worker
 *     precache assertion touches no harness, so it runs against `dist/` and
 *     asserts the manifest users actually get.
 *
 * A third, `dist-templates/` (`npm run build:templates`), is a production
 * build that opts in to the provisional template packages
 * (TC_BAKE_PROVISIONAL_TEMPLATES=1 and TC_BAKE_BRANCH=e2e-templates,
 * `scripts/bake-template-packages.mjs`), so
 * the Template Library's Bible-book row can be driven without the default
 * `npm run build` ever baking one (#1450). Only `template-bible-book.spec.ts`
 * runs against it.
 *
 * `npm run test:e2e` produces all three before Playwright starts. Separate ports
 * are separate origins, so each build's service worker, Cache Storage and
 * IndexedDB stay isolated from the other's.
 *
 * Chromium resolution is two-path, on purpose:
 *   - This repo's sandboxed dev container pre-installs Chromium OUTSIDE the
 *     npm-managed browser cache, at `/opt/pw-browsers/chromium` — a version
 *     that may not match whatever `@playwright/test` expects, so it must be
 *     launched by explicit path rather than through Playwright's own resolver.
 *   - A GitHub Actions runner has neither: its CI job runs
 *     `npx playwright install --with-deps chromium` first (a version-matched
 *     download, the standard approach on a fresh Ubuntu runner), so there
 *     `PINNED_CHROMIUM` is undefined and Playwright resolves its own browser.
 */
const PINNED_CHROMIUM =
  process.env.PLAYWRIGHT_CHROMIUM_PATH ??
  (existsSync("/opt/pw-browsers/chromium")
    ? "/opt/pw-browsers/chromium"
    : undefined);

/** `dist-e2e/`: the harness build, for the assertions that need `window.__e2e`. */
const PORT_E2E = 4300;
/** `dist/`: the real shipped build, for the service-worker precache assertion. */
const PORT_DIST = 4301;
/** `dist-templates/`: the build opted in to provisional template packages. */
const PORT_TEMPLATES = 4302;

const chromium = {
  ...devices["Desktop Chrome"],
  launchOptions: PINNED_CHROMIUM ? { executablePath: PINNED_CHROMIUM } : {},
};

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  fullyParallel: false,
  retries: 0,
  // "list" for the terminal; "html" (never auto-opened) is what CI's
  // failure-only upload step in ci.yml archives as `playwright-report/`.
  reporter: [["list"], ["html", { open: "never" }]],
  use: { trace: "retain-on-failure" },
  // Three previews of one project run at once on purpose (the builds above).
  // Vite 8.4's command lock refuses a second `vite preview` for the same
  // project, so each command here passes `--bypass-lock`. The npm scripts
  // keep the lock for a preview started by hand.
  webServer: [
    {
      command: `npm run preview:e2e -- --port ${PORT_E2E} --strictPort --bypass-lock`,
      url: `http://127.0.0.1:${PORT_E2E}`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      command: `npm run preview -- --port ${PORT_DIST} --strictPort --bypass-lock`,
      url: `http://127.0.0.1:${PORT_DIST}`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
    {
      command: `npm run preview:templates -- --port ${PORT_TEMPLATES} --strictPort --bypass-lock`,
      url: `http://127.0.0.1:${PORT_TEMPLATES}`,
      reuseExistingServer: !process.env.CI,
      timeout: 30_000,
    },
  ],
  projects: [
    {
      // The harness build. `testMatch` is explicit rather than "everything
      // except the other file": a new spec added here without a project of
      // its own should fail to run visibly, not silently join whichever
      // project's baseURL happened to be the catch-all.
      name: "chromium-harness",
      testMatch:
        /(browser-boundary-smoke|joined-mp3-decode|normalize-on-finished)\.spec\.ts$/,
      use: { ...chromium, baseURL: `http://127.0.0.1:${PORT_E2E}` },
    },
    {
      name: "chromium-shipped-build",
      // These specs assert what users get, against the real build. The
      // theme spec belongs here and not in the harness project for exactly the
      // reason the comment above gives: `dist-e2e/` carries an extra chunk, so
      // its cascade is not the one anyone installs, and a light theme dropped
      // by the production minifier or by Tailwind's layer ordering would pass
      // there (#171).
      testMatch:
        /(service-worker-precache|theme-toggle|recorder-selection|name-sheet-confirm|recorder-discard-clip|recorder-menu-half-screen|recorder-zoom-insertion|recorder-audition-playhead|recorder-edit-stops-audition|recorder-open-in-edit|segment-rename|segment-menu-tile-fit|object-menu-focus|share-book-spool|export-project-row|export-language-ask|edit-history-cue|focus-scroll-measure|books-chapter-dots-fit|books-chapter-play|header-crumbs-fit|sheet-drag-close|sheet-drag-tap-after|books-rtl-name-align|rtl-mirror|book-sheet-one-focus-move|phone-check-dsp|mic-settings-steps-fit|mic-refusal-card-fit|locale-fit-sweep|settings-screen|menu-full-name|template-library|pending-take-replay|books-shelf-rules|stale-chunk-reload|hold-reveal-name|old-webview-screen)\.spec\.ts$/,
      use: { ...chromium, baseURL: `http://127.0.0.1:${PORT_DIST}` },
    },
    {
      // The durable failure log (#205). Drives the real UI and touches no
      // harness, so it runs against `dist/` for the same reason the
      // service-worker spec does — the bundle that ships is the one whose
      // reload behaviour matters.
      name: "chromium-failure-log",
      testMatch: /failure-log\.spec\.ts$/,
      use: { ...chromium, baseURL: `http://127.0.0.1:${PORT_DIST}` },
    },
    {
      // The system-Back model (#452 PR2, `hooks/use-nav-stack.ts`). Drives the
      // real Books → Segments → Recorder tree and the browser Back button
      // against the SHIPPED `dist/` build, because the adapter's DOM paths
      // (popstate routing, the reload adopt, sheet-close-and-land, the
      // double-Back `history.back()` call count) have no renderer in the Node
      // suite and this is the only automated place they run — same reasoning
      // `failure-log.spec.ts` documents. The commit path itself running is the
      // device item the spec header names, not something this project
      // observes. `recorder-programmatic-close.spec.ts` (#763) is the same
      // adapter with a synthetic microphone, which its own `test.use` sets.
      name: "chromium-back-navigation",
      testMatch: /(back-navigation|recorder-programmatic-close)\.spec\.ts$/,
      use: { ...chromium, baseURL: `http://127.0.0.1:${PORT_DIST}` },
    },
    {
      // The guided highlight (#604). Against `dist/` for the reason the theme
      // spec gives: the claim is that a stylesheet rule REACHES the element in
      // the build people install, and the harness build's cascade is not that
      // one. Capture cases use synthetic Chromium media, not a physical mic.
      name: "chromium-guided-highlight",
      testMatch: /guided-highlight\.spec\.ts$/,
      use: { ...chromium, baseURL: `http://127.0.0.1:${PORT_DIST}` },
    },
    {
      // The Template Library's Bible-book row (#1450 R7), against the build
      // opted in to provisional packages. Its own build and origin, because
      // the default `dist/` must stay without them, and the shipped-build
      // project's `template-library.spec.ts` asserts that it does.
      name: "chromium-template-packages",
      testMatch: /template-bible-book\.spec\.ts$/,
      use: { ...chromium, baseURL: `http://127.0.0.1:${PORT_TEMPLATES}` },
    },
  ],
});
