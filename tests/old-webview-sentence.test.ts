import { readFileSync } from "node:fs";
import path from "node:path";

import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";

import {
  GO_LIVE_HELD,
  LOCALE_OVERRIDES,
  completeLocales,
} from "@/lib/i18n/locales";
import { resolveLocale } from "@/lib/i18n/resolve";
import { LOCALES, SHIPPED_LOCALE } from "@/lib/locale";
import { stringsEn } from "@/lib/strings";

/**
 * The old-WebView screen speaks the phone's language (#1953).
 *
 * The check in `index.html` runs before any app code, so it carries its own
 * copy of `oldWebViewUpdate` for each live language and its own copy of the
 * resolver's rules. This file runs that script, the real one, in a jsdom
 * window with the newest built-in it checks for removed, and holds what it
 * shows equal to what the app would pick: `resolveLocale` over
 * `completeLocales()`, and that locale's table. So a language that goes live
 * without a sentence here, a sentence that drifts from its table, or a rule
 * that drifts from the resolver fails this file.
 */

const ROOT = path.resolve(import.meta.dirname, "..");
const HTML = readFileSync(path.join(ROOT, "index.html"), "utf8");

function checkSource(): string {
  const m = /<script id="old-webview-check">([\s\S]*?)<\/script>/.exec(HTML);
  if (!m?.[1]) throw new Error("index.html has no #old-webview-check script");
  return m[1];
}

interface Shown {
  readonly text: string;
  readonly lang: string | null;
}

/** Run the check on an engine missing `Object.hasOwn`, as the phone reports `languages`. */
function show(languages: unknown, language?: unknown): Shown {
  const dom = new JSDOM(
    '<!doctype html><html lang="en"><body><div id="root"></div></body></html>',
    { runScripts: "outside-only" }
  );
  const w = dom.window;
  w.eval("delete Object.hasOwn;");
  Object.defineProperty(w.navigator, "languages", {
    configurable: true,
    get: () => languages,
  });
  if (language !== undefined) {
    Object.defineProperty(w.navigator, "language", {
      configurable: true,
      get: () => language,
    });
  }
  w.eval(checkSource());
  const screen = w.document.getElementById("old-webview-screen");
  if (!screen) throw new Error("the check did not show its screen");
  const p = screen.querySelector("p");
  if (!p?.textContent) throw new Error("the screen has no sentence");
  return { text: p.textContent, lang: p.getAttribute("lang") };
}

/** What the app shows for `languages`: its resolver, its complete locales, its tables. */
function expected(languages: readonly string[]): Shown {
  const locale = resolveLocale(languages, completeLocales());
  const text =
    locale === SHIPPED_LOCALE
      ? stringsEn.oldWebViewUpdate
      : LOCALE_OVERRIDES[locale.tag]?.oldWebViewUpdate;
  if (typeof text !== "string" || text.length === 0) {
    throw new Error(`${locale.tag} has no oldWebViewUpdate`);
  }
  return { text, lang: locale.tag };
}

describe("the old-WebView sentence (#1953)", () => {
  it("names the installed app as translationCore Mobile", () => {
    expect(stringsEn.oldWebViewUpdate).toBe(
      "Update Android System WebView in Google Play, then open translationCore Mobile again."
    );
    expect(show(["en-US"]).text).toBe(stringsEn.oldWebViewUpdate);
  });

  it("shows every supported language's own sentence, as the app would pick it", () => {
    // Every locale the app knows, live or held: a held one must come out as
    // the app's fallback, and a live one as its own table.
    for (const locale of LOCALES) {
      expect(show([locale.tag]), locale.tag).toEqual(expected([locale.tag]));
    }
  });

  it("covers every live language, so one going live without a sentence fails here", () => {
    const live = completeLocales().filter((l) => l !== SHIPPED_LOCALE);
    expect(live.length).toBeGreaterThan(0);
    for (const locale of live) {
      const shown = show([locale.tag]);
      expect(shown.lang, locale.tag).toBe(locale.tag);
      expect(shown.text, locale.tag).toBe(
        LOCALE_OVERRIDES[locale.tag]?.oldWebViewUpdate
      );
      // The name under the icon is kept as written in every language (#1998).
      expect(shown.text, locale.tag).toContain("translationCore Mobile");
    }
  });

  it("leaves a held language out, as the app does", () => {
    expect(GO_LIVE_HELD).toContain("ar");
    expect(show(["ar-EG"])).toEqual({
      text: stringsEn.oldWebViewUpdate,
      lang: "en",
    });
  });

  it("follows the resolver's rules for real phone lists", () => {
    const lists: string[][] = [
      ["pt-BR"],
      ["pt_PT"],
      ["in-ID"],
      ["fil-PH"],
      ["zh-TW"],
      ["zh-Hant-HK"],
      ["ZH-cn"],
      ["de-DE", "fr-CA"],
      ["ar", "es-MX"],
      ["not a tag", "ru"],
      [" sw-KE "],
      ["xx"],
      [],
    ];
    for (const list of lists) {
      expect(show(list), JSON.stringify(list)).toEqual(expected(list));
    }
  });

  it("falls back to navigator.language when the list is empty", () => {
    expect(show([], "vi-VN")).toEqual(expected(["vi-VN"]));
  });

  it("shows English when the phone reports nothing usable", () => {
    const english = { text: stringsEn.oldWebViewUpdate, lang: "en" };
    // No list, and a language that is a string but no tag: both are forced,
    // so jsdom's own default cannot stand in for them.
    expect(show(undefined, "")).toEqual(english);
    expect(show([42, null])).toEqual(english);
  });
});
