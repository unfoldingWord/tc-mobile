import { createElement } from "react";
import { describe, expect, it } from "vitest";

import { NameEdit } from "@/components/name-edit";
import { buildTable, LOCALE_OVERRIDES } from "@/lib/i18n/locales";
import { strings, stringsEn } from "@/lib/strings";

import { one, render } from "./render";

/**
 * The New Book name field starts empty, hinted with the word "Book" in the
 * phone's language (#2000). Field use read the old pre-filled "Book 001" as a
 * place to type a chapter number. The requirements owner, verbatim:
 * `Yes, "Book" in their phone's OS language, if possible`.
 *
 * Three halves, none of which says anything about how the field looks or reads
 * on a phone:
 *
 *   - `NameEdit` renders the hint it is given as the input's placeholder, with
 *     its accessible name unchanged (one render through `tests/render.ts`).
 *     That the Books screen passes it, with an empty field, is pinned by the
 *     mounted screen in `tests/book-placeholder-name.test.ts`.
 *   - Every language table carries its own hint, and it is the same word that
 *     language's unnamed-book label starts with.
 *   - An unnamed book's label keeps its number but drops the zero padding.
 */

const LOCALE_TAGS = Object.keys(LOCALE_OVERRIDES);

/** Each table's machine-drafted hint: the word its book label already used. */
const HINTS: Readonly<Record<string, string>> = {
  ar: "كتاب",
  es: "Libro",
  fr: "Livre",
  hi: "पुस्तक",
  id: "Buku",
  ms: "Buku",
  pt: "Livro",
  ru: "Книга",
  sw: "Kitabu",
  tl: "Aklat",
  tpi: "Buk",
  vi: "Sách",
  "zh-Hans": "书",
};

describe("NameEdit's placeholder hint", () => {
  it("shows the hint in an empty field and keeps the field's accessible name", () => {
    const container = render(
      createElement(NameEdit, {
        initialValue: "",
        fieldLabel: strings.bookNameField,
        placeholder: strings.newBookHint,
        onSave: () => {},
        onCancel: () => {},
      })
    );
    const input = one(container, "input.name-input");
    expect(input.getAttribute("value")).toBe("");
    expect(input.getAttribute("placeholder")).toBe("Book");
    expect(input.getAttribute("aria-label")).toBe("Book name");
  });

  it("falls back to the field label when no hint is given (the renames)", () => {
    const container = render(
      createElement(NameEdit, {
        initialValue: "Mark",
        fieldLabel: strings.bookNameField,
        onSave: () => {},
        onCancel: () => {},
      })
    );
    const input = one(container, "input.name-input");
    expect(input.getAttribute("placeholder")).toBe("Book name");
  });
});

describe("the New Book hint in every language", () => {
  it("is the English word Book", () => {
    expect(stringsEn.newBookHint).toBe("Book");
  });

  it("covers exactly the registered languages", () => {
    expect(Object.keys(HINTS).sort()).toEqual([...LOCALE_TAGS].sort());
  });

  it.each(LOCALE_TAGS)("%s carries its own hint in its own table", (tag) => {
    const own = (LOCALE_OVERRIDES[tag] as Record<string, unknown>).newBookHint;
    expect(own).toBe(HINTS[tag]);
  });

  it.each(LOCALE_TAGS)(
    "%s's hint is the word its unnamed-book label starts with",
    (tag) => {
      const table = buildTable(tag);
      expect(table.bookHeading(null, 7)).toBe(`${table.newBookHint} 7`);
    }
  );
});

describe("an unnamed book's label", () => {
  it("keeps its number with no zero padding", () => {
    expect(stringsEn.bookHeading(null, 2)).toBe("Book 2");
    expect(stringsEn.bookHeading(null, 1000)).toBe("Book 1000");
  });

  it.each(LOCALE_TAGS)("%s carries no zero padding either", (tag) => {
    const table = buildTable(tag);
    expect(table.bookHeading(null, 2)).toMatch(/(^|[^0-9])2$/);
    expect(table.bookHeading(null, 2)).not.toMatch(/0/);
  });

  it("still prefers a name, and says nothing for no book", () => {
    expect(stringsEn.bookHeading("Ruth", 2)).toBe("Ruth");
    expect(stringsEn.bookHeading(null, null)).toBe("");
  });
});
