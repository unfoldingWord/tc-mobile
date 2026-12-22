import "fake-indexeddb/auto";

import { beforeEach, describe, expect, it } from "vitest";

import { loadChapterView } from "@/hooks/use-chapter-segments";
import { addChapter, addSegment, createBook } from "@/lib/storage/books";
import { closeDb, getDb } from "@/lib/storage/db";
import type { Book, BookId, Segment, SegmentId } from "@/types/domain";

/**
 * The two template flags the chapter view carries, read at the hook's own
 * load path rather than stubbed (#1971, George on #1970 and #1980). The
 * screen tests feed these in as props, so nothing else pins them.
 *
 * - `bookFromTemplate` is `book?.provenance.kind === "template"`
 *   (`use-chapter-segments.ts`'s `loadChapterView`). It locks segment Move.
 * - Each row's `fromTemplate` is `segment.templateKey != null`
 *   (`loadSegmentRow`). It withholds that row's Delete.
 *
 * Template rows are made by writing the template fields onto ordinary rows
 * directly, the same way `book-crumb-cover-hex.test.ts` deletes a book under
 * its chapter: the store has no API for it on purpose.
 */

beforeEach(async () => {
  // Clear every store rather than deleting the database: `deleteDatabase`
  // blocks while any connection is open (AGENTS.md).
  await closeDb();
  const db = await getDb();
  const stores = Array.from(db.objectStoreNames);
  const tx = db.transaction(stores, "readwrite");
  await Promise.all([...stores.map((s) => tx.objectStore(s).clear()), tx.done]);
});

async function markBookTemplate(bookId: BookId): Promise<void> {
  const db = await getDb();
  const book = (await db.get("books", bookId)) as Book;
  await db.put("books", {
    ...book,
    provenance: {
      kind: "template",
      template: { id: "pkg", version: "1.0.0", kind: "bible" },
      attribution: "test attribution",
    },
  });
}

async function markSegmentTemplate(segmentId: SegmentId): Promise<void> {
  const db = await getDb();
  const segment = (await db.get("segments", segmentId)) as Segment;
  await db.put("segments", { ...segment, templateKey: "seg-1" });
}

describe("bookFromTemplate in the chapter view", () => {
  it("is true for a book made from a template", async () => {
    const book = await createBook("Ruth");
    const chapter = await addChapter(book.id);
    await addSegment(chapter.id);
    await markBookTemplate(book.id);

    expect((await loadChapterView(chapter.id)).bookFromTemplate).toBe(true);
  });

  it("is false for a blank book", async () => {
    const book = await createBook("Ruth");
    const chapter = await addChapter(book.id);
    await addSegment(chapter.id);

    expect((await loadChapterView(chapter.id)).bookFromTemplate).toBe(false);
  });

  // Pinned as it is today: a book that cannot be read is not a template book,
  // so Move stays offered. #1971 records "consider failing closed" as an open
  // question; changing it should change this case on purpose.
  it("is false when the chapter's book cannot be read", async () => {
    const book = await createBook("Ruth");
    const chapter = await addChapter(book.id);
    await addSegment(chapter.id);
    const db = await getDb();
    await db.delete("books", book.id);

    expect((await loadChapterView(chapter.id)).bookFromTemplate).toBe(false);
  });
});

describe("each row's fromTemplate in the chapter view", () => {
  it("is true only for the row a template made", async () => {
    const book = await createBook("Ruth");
    const chapter = await addChapter(book.id);
    const fromTemplate = await addSegment(chapter.id);
    const added = await addSegment(chapter.id);
    await markSegmentTemplate(fromTemplate.id);

    const rows = (await loadChapterView(chapter.id)).rows;
    const flag = (id: SegmentId) =>
      rows.find((r) => r.segmentId === id)?.fromTemplate;
    expect(flag(fromTemplate.id)).toBe(true);
    expect(flag(added.id)).toBe(false);
  });
});
