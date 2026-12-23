import { describe, expect, it } from "vitest";

import { LOCALE_OVERRIDES } from "@/lib/i18n/locales";
import { stringsEn } from "@/lib/strings";

/**
 * Copy that names the app uses the name the phone and the store show (#2039).
 *
 * Since #2003 (#1998) the installed app is "translationCore Mobile" under its
 * icon, in Settings and in the App Store record. A help step that says "find
 * tC Mobile in Settings", or a line that says "use the tC Mobile app", sends
 * the reader looking for a name that isn't there. The short brand stays where
 * it names the web page or an export's metadata (the #2039 scope's group B);
 * those are not table strings, so this file reads the tables only.
 */

const NAME = "translationCore Mobile";

/** The keys that name the app as the phone or the store lists it. */
const NAMES_THE_APP = [
  "micStepAndroidApp",
  "micStepIosAppOn",
  "shareBookFailedWeb",
  "shareAllFailedWeb",
] as const;

describe("the app's name in the string tables (#2039)", () => {
  it("names translationCore Mobile in the English help steps and share lines", () => {
    expect(stringsEn.micStepAndroidApp).toBe(
      "Tap Apps, then translationCore Mobile, then Permissions"
    );
    expect(stringsEn.micStepIosAppOn).toBe("Turn translationCore Mobile on");
    expect(stringsEn.shareBookFailedWeb).toBe(
      "Could not share this book. Sharing a book works in the translationCore Mobile app."
    );
    expect(stringsEn.shareAllFailedWeb).toBe(
      "Could not share your work. Use the translationCore Mobile app to share it."
    );
  });

  it("names translationCore Mobile in every language's draft of those keys", () => {
    const tags = Object.keys(LOCALE_OVERRIDES);
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) {
      const table = LOCALE_OVERRIDES[tag] as Readonly<Record<string, unknown>>;
      for (const key of NAMES_THE_APP) {
        expect(table[key], `${tag}.${key}`).toEqual(
          expect.stringContaining(NAME)
        );
      }
    }
  });

  it("leaves no table value saying tC Mobile, in any key or language", () => {
    const tables: (readonly [string, Readonly<Record<string, unknown>>])[] = [
      ["en", stringsEn],
      ...Object.entries(LOCALE_OVERRIDES).map(
        ([tag, t]) => [tag, t as Readonly<Record<string, unknown>>] as const
      ),
    ];
    const found: string[] = [];
    for (const [tag, table] of tables) {
      for (const [key, value] of Object.entries(table)) {
        // A parameterised entry is a function whose source holds its template
        // literal, so its text is read from there (#2044).
        const text =
          typeof value === "string"
            ? value
            : typeof value === "function"
              ? value.toString()
              : "";
        if (text.includes("tC Mobile")) found.push(`${tag}.${key}`);
      }
    }
    expect(found).toEqual([]);
  });
});
