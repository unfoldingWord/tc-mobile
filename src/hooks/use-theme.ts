import { useCallback, useEffect, useSyncExternalStore } from "react";

import { reportFailure } from "./report-failure";
import { applySystemBarsStyle } from "./system-bars";
import { databaseExistedBeforeOpen } from "@/lib/storage/db";
import {
  THEME_STORAGE_KEY,
  firstLaunchTheme,
  nextTheme,
  readStoredTheme,
  type Theme,
} from "@/lib/theme";

/**
 * The DOM half of #171: apply a theme, persist it, and keep the browser's own
 * chrome in step.
 *
 * `lib/theme.ts` owns the decision and is DOM-free; everything that touches the
 * document lives here, per AGENTS.md's layering.
 *
 * WHAT IS AND IS NOT COVERED, split apart because this file's first draft said
 * flatly "nothing here is covered", which was already untrue when it shipped
 * (QA review, #457) and understated the gate a later change would have to keep
 * passing:
 *
 *   - COVERED, in real Chromium against the shipped `dist/` build
 *     (`e2e/theme-toggle.spec.ts`): the toggle flips `data-theme`, the computed
 *     `--s-floor` and the `theme-color` meta both follow, two taps return, the
 *     choice survives a reload, the iOS status-bar meta is WRITTEN (not that
 *     iOS reads it — see `installStoredTheme`), and — since the QA round — a
 *     theme whose WRITE THROWS still survives a Books → chapter → Books round
 *     trip AND lands one row in the durable failure log, asserted through the
 *     ≡ control's name and mark rather than inferred from the throw.
 *   - COVERED in jsdom through the hook (`tests/use-theme.test.ts`, #1837):
 *     `setLiveTheme` applies the attribute before it notifies a subscriber, a
 *     throwing `setItem` keeps the live theme across unmount and remount,
 *     `readTheme`'s catch (a throwing `getItem`) falls back to the default
 *     without a failure row, and the `theme-color` meta follows `--s-floor`,
 *     including `applyTheme`'s empty-`--s-floor` early return. jsdom resolves
 *     `--s-floor` from a stylesheet that test writes, not from the app's
 *     cascade.
 *   - The first-launch theme (#1999) is driven in jsdom against
 *     `fake-indexeddb` by `tests/first-launch-theme.test.ts`, and in real
 *     Chromium by `e2e/theme-toggle.spec.ts`'s "the first-launch theme".
 *   - NOT COVERED, and not coverable here: any of it on a phone.
 *     `lib/theme.ts`'s Node table remains what pins the decision.
 *     Device evidence: `docs/progress_tracker.md` and #245.
 *
 * WHY `localStorage` AND NOT IndexedDB. Every byte this app stores in IndexedDB
 * is a translator's recording or the structure around it: losing it is
 * unrecoverable in the field, which is what makes `lib/storage` T1. A theme
 * preference is the opposite — per-device, one word long, and worth nothing if
 * it is lost, because the toggle is right there. Putting it in the audio
 * database would mean a schema version and a migration path for a cosmetic
 * choice, and would make the first paint wait on an async open. It is also
 * deliberately NOT synced with the recordings: two facilitators handing out
 * the same book to phones in different light should not fight over the theme.
 */

/**
 * THE LIVE THEME, above the component tree.
 *
 * Module scope, not `useState` alone, because `App` renders `BooksScreen` XOR
 * `SegmentsScreen` (`src/app/App.tsx`) — so opening a chapter UNMOUNTS the only
 * component that calls `useTheme`. With the state seeded from storage on each
 * mount, a theme whose write had failed came back as the default on the way
 * back to Books: light on the toggle, light inside the chapter, dark on return,
 * with no reload (QA review P2 on #457).
 *
 * That defeated exactly the fallback this hook's `toggle` sets out to give —
 * "the theme still CHANGES, it just will not survive a reload" — and it failed
 * hardest for the person the light theme exists for, who is outdoors, whose
 * storage is most likely to be full, and who is navigating between screens
 * while they work.
 *
 * So `localStorage` is now used for exactly two things: hydrating this value
 * once at launch, and best-effort persistence. Everything on screen reads
 * THIS, which is why a failed write costs a relaunch and not a navigation.
 */
let liveTheme: Theme | null = null;

/**
 * Subscribers, so every mounted `useLiveTheme` — and so every `useTheme`,
 * which is built on it — sees one toggle. The two canvases subscribe here
 * without ever calling `toggle`, which is why this is not "every `useTheme`".
 */
const listeners = new Set<() => void>();

/**
 * The current theme, hydrating from storage on first read.
 *
 * Lazy rather than initialised at module load: `installStoredTheme()` runs
 * before React renders and is what populates this, and a module-load read
 * would put a `localStorage` access in the import graph of anything that
 * touches this file — including the Node test suite.
 */
function currentTheme(): Theme {
  liveTheme ??= readTheme();
  return liveTheme;
}

/**
 * Move the live theme AND put it on the document in the same call, before any
 * subscriber is told.
 *
 * `useSyncExternalStore` re-renders in the click that calls this, and in that
 * render the control already shows the moon and the "dark screen" label. While
 * `applyTheme` ran only in `useTheme`'s effect, the browser could paint one
 * frame of the new chrome on the still-dark `data-theme` before the effect set
 * the attribute and rewrote `theme-color` — the same flash class
 * `installStoredTheme` refuses on launch, on the gesture the light theme
 * exists for (George R2 P2 on #457). React's own docs say an effect caused by
 * a click "generally" runs before the browser repaints, so that frame was not
 * guaranteed to appear; "generally" is the scheduler's promise and not this
 * file's, and applying here removes the dependence on it. Applying on the
 * STORE rather than in the hook is also what keeps a future Segments toggle
 * (#149) correct while `BooksScreen`, today's only `useTheme` caller, is
 * unmounted.
 */
function setLiveTheme(next: Theme): void {
  liveTheme = next;
  applyTheme(next);
  for (const listener of listeners) listener();
}

/**
 * Read `localStorage` without letting it take the app down.
 *
 * `localStorage` is not merely absent in some contexts — the accessor itself
 * THROWS on access in a few real ones (Safari with cookies blocked, an
 * embedded WebView with storage disabled, a full quota on some engines).
 * Capacitor's Android WebView (#336, #262) is a new container for this app and
 * has not been verified here, so a throw is treated as "no preference" rather
 * than trusted not to happen.
 */
function readTheme(): Theme {
  try {
    return readStoredTheme(window.localStorage.getItem(THEME_STORAGE_KEY));
  } catch {
    // Deliberately NOT routed to `reportFailure` (George R4 P2-2 on #457). The
    // one sink's durable subscriber is the failure log the Books `≡` counts
    // and marks (#205): the translator-facing problem channel, unfiltered,
    // 50 rows — and lifecycle noise is not a failure there (the #478
    // constraint). This runs once per launch; a throw here leaves the app in
    // its normal state, the default theme, with nothing for a translator or
    // facilitator to act on. Reporting it wrote one row per cold start on an
    // engine where the accessor throws, lit the marker for a cosmetic
    // fallback, and after 50 launches pushed the real save failure a
    // facilitator would send out of the ring. The persist path in `toggle`
    // is the opposite case — user-initiated, and the choice will be lost on
    // relaunch — so that one IS reported, and `e2e/theme-toggle.spec.ts`
    // pins the row. Nothing at console level either: the maintainer's read on
    // a stored preference that was never readable is the default theme
    // itself, and the cause is the engine's storage policy, not this app's.
    return readStoredTheme(null);
  }
}

/**
 * Put the theme on the root element and repaint the browser's chrome.
 *
 * The `theme-color` meta is read by the OS for the status bar and the task
 * switcher, and it was hard-coded dark in `index.html` — so a translator who
 * switched to light kept a dark status bar over a white screen. It is set from
 * the COMPUTED `--s-floor` rather than from a second copy of the hex, so the
 * chrome cannot drift from the token the body actually paints. (The old
 * hard-coded `#0b0f14` had already drifted: `--s-floor` resolves to `#0b1016`.)
 *
 * `apple-mobile-web-app-status-bar-style` is the iOS sibling of that meta, and
 * `theme-color` does not cover it: an installed iOS PWA reads THIS one for the
 * status bar's own content, and `index.html` ships it `black-translucent`
 * (light glyphs, content laid under the bar) for the dark default. Left alone,
 * the light screen kept light clock-and-battery glyphs over a near-white
 * floor — the same "dark chrome over a white screen" class the `theme-color`
 * repaint closes, on the one platform this app has actually been run on
 * (George R1 P2 on #457). `default` is Apple's dark-content style. Whether iOS
 * re-reads the meta after launch is NOT verified — see `installStoredTheme`.
 */
function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.setAttribute("data-theme", theme);
  document
    .querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')
    ?.setAttribute(
      "content",
      theme === "light" ? "default" : "black-translucent"
    );
  // The native shell's own status and navigation bars (#1973). The metas above
  // are read by browsers; the WebView inside the Capacitor shell ignores them,
  // so the bars there are styled through the core plugin. A no-op on the web.
  applySystemBarsStyle(theme);
  const floor = getComputedStyle(root).getPropertyValue("--s-floor").trim();
  if (floor === "") return;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", floor);
}

/**
 * Apply the stored theme synchronously, before React renders.
 *
 * Called from `main.tsx` at module-eval time rather than from an effect: an
 * effect runs after the first paint, so a translator who chose light would see
 * one dark frame on every launch.
 *
 * RESIDUAL, stated rather than glossed: this still runs after the stylesheet
 * has applied `body { background: var(--s-floor) }` in its dark default, so a
 * very slow module evaluation could show a dark flash before this lands. The
 * zero-flash fix is an inline script in `index.html`, which is a build and CSP
 * question rather than a line here.
 *
 * A SECOND RESIDUAL, also unverified: `applyTheme` rewrites
 * `apple-mobile-web-app-status-bar-style` alongside `theme-color`, and whether
 * iOS reads that meta LIVE (on a toggle, after launch) or only once at the
 * launch of an installed PWA is not known. `e2e/theme-toggle.spec.ts` checks
 * only that the attribute is written. If iOS reads it at launch only, a toggle to
 * light gets the right status bar from the NEXT launch AT BEST — and this
 * call does not by itself make that launch right: `index.html` always ships
 * `black-translucent`, and `applyTheme` mutates only the live DOM, so what
 * an installed PWA reads at process start is the shipped meta, not the
 * repainted one. Whether iOS then re-reads the meta after this script has
 * rewritten it is exactly the unknown above, so iOS launch chrome is
 * UNVERIFIED, not closed (George R3 P3 on #457). A real launch fix is the
 * same inline script in `index.html` the first residual defers to.
 * Inference, not observed: `default` lays the page BELOW the bar where
 * `black-translucent` lays it under, so a live re-read would also move the
 * top safe-area inset by the bar's height. Both halves need a check on an
 * installed iOS build, and until one is made neither is claimed.
 */
export function installStoredTheme(): void {
  applyTheme(currentTheme());
  if (storedThemeIsUnset()) settleFirstLaunchTheme();
}

/**
 * Whether a toggle has run in this page. A toggle whose write failed leaves
 * nothing stored, and the first-launch decision must not replace a theme the
 * person just picked.
 */
let toggledThisPage = false;

/**
 * True only when `localStorage` was readable and held no theme. A throwing
 * read is not "unset": nothing could be stored either, so no decision is made
 * and the default stands, as it always has there.
 */
function storedThemeIsUnset(): boolean {
  try {
    return window.localStorage.getItem(THEME_STORAGE_KEY) === null;
  } catch {
    // Same engines and same reasoning as `readTheme`'s catch: the default
    // theme stands, and a cosmetic fallback is not a failure-log row.
    return false;
  }
}

/**
 * Store the first-launch theme once nothing is stored (#1999). Requirements
 * owner, verbatim: "Light mode for new installs only."
 *
 * WHY THE DATABASE AND NOT `localStorage`. Every key this app puts in
 * `localStorage` is written by a person's action (this toggle, the Settings
 * switches) or not at all, so an install that never touched them holds exactly
 * what a brand-new install holds: nothing. The IndexedDB open is the one thing
 * every launch since 1.0 has done, and its prior version is `0` only when the
 * database did not exist (`databaseExistedBeforeOpen` in `lib/storage/db.ts`).
 *
 * WHY AFTER FIRST PAINT, stated as the residual it is: that open is
 * asynchronous, so neither `index.html`'s pre-paint script nor the apply above
 * can know the answer, and both paint the dark default while nothing is
 * stored. So an existing install never sees light — dark before the decision,
 * dark stored after it — and a fresh install's FIRST launch shows dark,
 * launch intro included, until the open settles and this switches it to light.
 * Every later launch reads the stored value before first paint.
 *
 * This never opens the database itself; it waits on whichever open the app
 * makes first. If no open succeeds in this page, nothing is decided, and the
 * next launch asks again.
 *
 * Written once: when this runs, a stored value (another copy's decision, or a
 * choice) wins and nothing is written, and a toggle in this page wins too. A
 * later release can therefore change what a new install opens in without
 * touching anyone who already has a value.
 */
function settleFirstLaunchTheme(): void {
  void databaseExistedBeforeOpen().then((existed) => {
    if (toggledThisPage || !storedThemeIsUnset()) return;
    const theme = firstLaunchTheme(existed);
    if (theme !== currentTheme()) setLiveTheme(theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Not reported, like `readTheme`'s catch rather than `toggle`'s: nobody
      // chose anything, so no choice is lost. The screen is already right for
      // this launch; the next launch finds the database and decides dark,
      // which is the theme every launch before #1999 showed.
    }
  });
}

export interface UseTheme {
  readonly theme: Theme;
  /** Switch to the other theme and remember it. */
  readonly toggle: () => void;
}

/**
 * The live theme as a subscription and nothing else — no toggle, no apply.
 *
 * For the two canvases (`Waveform`, `LiveScope`): a canvas painted once cannot
 * observe a CSS-variable change, and `data-theme` is one, so each draw effect
 * lists this value to re-run on a toggle (George R2 P2 on #457). Kept apart
 * from `useTheme` so a chapter row's canvas carries neither a toggle it never
 * calls nor a reconcile effect per row.
 *
 * Subscribed to the module-level value, NOT seeded from storage per mount —
 * see `liveTheme` above for the navigation defect that caused. Every mounted
 * copy therefore agrees, and a remount picks up the live theme rather than
 * re-deriving one from a write that may have failed.
 */
export function useLiveTheme(): Theme {
  return useSyncExternalStore(subscribe, currentTheme, currentTheme);
}

export function useTheme(): UseTheme {
  const theme = useLiveTheme();

  // A mount-time RECONCILE, not where the theme is applied: the toggle applies
  // inside `setLiveTheme`, in the gesture, so a toggle never waits on this. It
  // exists so the attribute and the live value cannot diverge if something
  // else wrote `data-theme` while no `useTheme` was mounted (a chapter is
  // open). Idempotent, which is the property AGENTS.md asks of every write.
  useEffect(() => {
    applyTheme(currentTheme());
  }, []);

  const toggle = useCallback(() => {
    toggledThisPage = true;
    const next = nextTheme(currentTheme());
    // The live value and `data-theme` move FIRST, together, so the screen is
    // correct whatever storage does next.
    setLiveTheme(next);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch (cause) {
      // The theme still CHANGES, and now it survives navigation too — it just
      // will not survive a relaunch. Failing the toggle over a failed write
      // would deny the accommodation to exactly the contexts where storage is
      // blocked, which is the wrong trade for a cosmetic preference. Reported,
      // not shown: the control's own glyph flipping is the feedback, and there
      // is no honest way to say "this will not be remembered" without text.
      reportFailure(cause, "use-theme: persist");
    }
  }, []);

  return { theme, toggle };
}

/** `useSyncExternalStore`'s subscribe half. Stable, so it never resubscribes. */
function subscribe(onStoreChange: () => void): () => void {
  listeners.add(onStoreChange);
  return () => listeners.delete(onStoreChange);
}
