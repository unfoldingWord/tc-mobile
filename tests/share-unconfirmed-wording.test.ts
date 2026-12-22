import { describe, expect, it } from "vitest";

import { LOCALE_OVERRIDES } from "@/lib/i18n/locales";
import { PENDING } from "@/lib/i18n/pending";
import { stringsEn } from "@/lib/strings";

/**
 * The Share controls' label after an Android share the phone could not
 * confirm (#1975, the DRI's A-37). Android reports "done" whether or not the
 * chosen app took the file, so the app does not know whether the share went
 * through. The label must say that, and not read as a failure: the DRI's
 * direction was "the idea being 'we don't know'".
 */

const KEYS = [
  ["shareChapterUnconfirmed", "shareChapter"],
  ["shareBookUnconfirmed", "shareBook"],
  ["shareAllUnconfirmed", "shareAll"],
  ["shareFailureLogUnconfirmed", "shareFailureLog"],
] as const;

describe("the unconfirmed Share labels (#1975)", () => {
  it("say in English that the phone can't tell, and how to share again", () => {
    expect(stringsEn.shareChapterUnconfirmed).toBe(
      "Share chapter. This phone can't tell if the last share went through. If it didn't, tap to share again."
    );
    expect(stringsEn.shareBookUnconfirmed).toBe(
      "Share book. This phone can't tell if the last share went through. If it didn't, tap to share again."
    );
    expect(stringsEn.shareAllUnconfirmed).toBe(
      "Share your work. This phone can't tell if the last share went through. If it didn't, tap to share again."
    );
    expect(stringsEn.shareFailureLogUnconfirmed).toBe(
      "Send problem report. This phone can't tell if the last send went through. If it didn't, tap to send again."
    );
  });

  it("never word the English as a failure or a verdict", () => {
    for (const [key] of KEYS) {
      expect(stringsEn[key]).not.toMatch(
        /wasn't confirmed|failed|try again|sent\b|delivered/i
      );
    }
  });

  // Every language keeps the same shape: the control's own label first, then
  // one shared sentence, so a screen-reader user hears which control it is.
  for (const [tag, table] of Object.entries(LOCALE_OVERRIDES)) {
    it(`${tag}: each label starts with its control's own name`, () => {
      // Fails closed (George R1 on #2026): a missing entry fails here unless
      // pending.ts lets this language still be waiting for it.
      const pending = PENDING[tag] ?? [];
      const waiting = (k: string) => pending === "all" || pending.includes(k);
      for (const [key, base] of KEYS) {
        if (waiting(key) || waiting(base)) continue;
        const label = table[key];
        const name = table[base];
        expect(typeof name, `${tag}.${base}`).toBe("string");
        expect(typeof label, `${tag}.${key}`).toBe("string");
        expect(String(label).startsWith(String(name)), `${tag}.${key}`).toBe(
          true
        );
      }
    });
  }
});
