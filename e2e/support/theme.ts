import type { Page } from "@playwright/test";

/**
 * The floor colours and the two readers the theme specs share.
 *
 * Extracted when the mid-take case (#149) needed its own spec file — a
 * `test.use({ launchOptions })` for the fake microphone forces a new worker and
 * so cannot sit in a describe — rather than copying four helpers into it.
 */

/** `--p-cool-950`, the dark floor. */
export const DARK_FLOOR = "rgb(11, 16, 22)";
/** `--p-cool-050`, the light floor. */
export const LIGHT_FLOOR = "rgb(246, 248, 250)";

/** The computed `--s-floor`, as authored (a token value, not yet resolved). */
export const floorOf = (page: Page) =>
  page.evaluate(() =>
    getComputedStyle(document.documentElement)
      .getPropertyValue("--s-floor")
      .trim()
  );

/** The resolved `rgb()` of a CSS colour, so a hex token and a computed value compare. */
export const resolved = (page: Page, value: string) =>
  page.evaluate((v) => {
    const probe = document.createElement("div");
    probe.style.color = v;
    document.body.append(probe);
    const out = getComputedStyle(probe).color;
    probe.remove();
    return out;
  }, value);

/**
 * Start the page as an install that already holds a stored theme (#1999).
 *
 * A fresh browser context is a fresh install, which now decides light once its
 * database opens. A spec that needs a known starting theme for a reason other
 * than that decision seeds one here. Written only when nothing is stored, so a
 * toggle the spec makes later still survives its own reloads.
 */
export const seedStoredTheme = (page: Page, theme: "dark" | "light") =>
  page.addInitScript((value) => {
    if (window.localStorage.getItem("tc-mobile.theme") === null)
      window.localStorage.setItem("tc-mobile.theme", value);
  }, theme);
