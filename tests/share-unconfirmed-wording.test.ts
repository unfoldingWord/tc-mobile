import { describe, expect, it } from "vitest";

import { LOCALE_OVERRIDES } from "@/lib/i18n/locales";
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
      for (const [key, base] of KEYS) {
        const label = table[key];
        const name = table[base];
        if (typeof label !== "string" || typeof name !== "string") continue;
        expect(label.startsWith(name), `${tag}.${key}`).toBe(true);
      }
    });
  }
});
