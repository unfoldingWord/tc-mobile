/**
 * View models for the three pivot screens (Books, Segments, Recorder).
 *
 * The pre-pivot pair — `SectionCard`/`ChapterCard` with `hasArtwork`,
 * `thumbUrl`, `imageUrl` — is gone (D6: artwork no longer decides layout).
 * These are pure shapes and nothing else. The derivations over them
 * (`segmentRowState`, `firstNotFinished`) and the row's peak resolution live
 * in `lib/view/segment-rows.ts` — this layer is domain types, and
 * `tests/types-erasable.test.ts` holds it to that (L-17, #160). Building the
 * rows (reading the repo, `segment-audio`, and `peaks`) is a `hooks/` job.
 */

import type { Peaks } from "./audio";
import type { BookId, ChapterId, ClipId, SegmentId } from "./domain";
import type { LicenceId } from "./template";

// ── Books screen (B2) ──────────────────────────────────────────────────────

export interface ChapterRow {
  readonly chapterId: ChapterId;
  /**
   * The chapter's slot: its 1-based place among the book's resolvable
   * chapters (#1272, the requirements owner's answer B, `lib/chapter-slot.ts`).
   * Not the stored `Chapter.number`. The badge, the move line and the Share
   * Book chips all read it.
   */
  readonly number: number;
  /**
   * The number a template gave this chapter, or `null` for one added by hand
   * (`templateChapterNumber`). Read only for the default title of an unnamed
   * chapter (`headingNumber`, the DRI's Q1 (b) on #1272).
   */
  readonly templateNumber: number | null;
  /**
   * The facilitator's passage label (#264), or `null` ⇒ show "Chapter
   * {headingNumber}". The Books row and the Segments breadcrumb both render it
   * through `strings.chapterHeading`.
   */
  readonly name: string | null;
  /** From `chapterProgress` — count of segments with `status === "affirmed"`. */
  readonly finishedCount: number;
  /** 0 ⇒ the UI shows NO counter (an empty chapter is not "0/0"). */
  readonly totalCount: number;
  /**
   * From `chapterProgress` — count of segments with `activeTakeId !== null`,
   * i.e. segments that hold an actual recorded take, finished or not (#542
   * Part B). Distinct from `finishedCount`: a "draft" or "refined" segment
   * has a take (and PCM/MP3 bytes a translator could reclaim) without being
   * `affirmed`. The Books shelf's storage-pressure gate
   * (`lib/view/book-rows.ts`'s `hasReclaimableAudio`) sums this across every
   * chapter, rather than `finishedCount` or `totalCount`, because the
   * pressure copy's remedies ("mark segments finished", "share and remove")
   * both require a recording to exist, not merely a segment.
   */
  readonly recordedCount: number;
}

export interface BookCard {
  readonly bookId: BookId;
  /** The facilitator's name, or null ⇒ render the placeholder from `number`. */
  readonly name: string | null;
  /** The placeholder slot, shown only while `name` is null (#169). */
  readonly number: number;
  readonly chapters: readonly ChapterRow[];
  /**
   * `Book.coverColourKey` (#957), carried through unresolved so the cover
   * (#942) reads it through `lib/cover-colour.ts`'s `resolveCoverKey` — the
   * one place a missing or retired key becomes a colour. Both production
   * builders in `hooks/use-books.ts` set it — the load and the optimistic
   * create. It is optional so a test fixture can omit it; a card without it
   * resolves exactly like a `null`: the id-derived fallback.
   */
  readonly coverColourKey?: string | null;
  /**
   * `Book.createdAt`, so the guide (`components/guided-step.ts`) can find the
   * book that was just created wherever it now sits on the shelf: a book can
   * be moved off the top (#338). Both production builders in
   * `hooks/use-books.ts` set it. Optional so a test fixture can omit it; the
   * guide then takes the top card, which is where a create puts a book.
   */
  readonly createdAt?: number;
  /**
   * `Book.licence` (#1566), so the shelf's Share Book names its zip and its
   * chapter files the way Share Chapter does (#1579). Optional so a test
   * fixture can omit it; a card without it shares untagged, like a `null`.
   */
  readonly licence?: LicenceId | null;
  /**
   * `Book.languageCode` (#1492), so Export project knows whether to ask the
   * book's language first. Optional so a test fixture can omit it; a card
   * without it asks, like a `null`, and the store keeps any language the book
   * already has (`setBookLanguageOnce`).
   */
  readonly languageCode?: string | null;
  /**
   * True when the book was made from a template (`Book.provenance.kind`), so
   * its chapter order is the template's and a chapter has no Move (#1985).
   * Required, so a card literal that forgets it fails to compile rather than
   * offering chapter Move on a template book (#1971).
   */
  readonly fromTemplate: boolean;
}

// ── Segments screen (B3) ───────────────────────────────────────────────────

export interface SegmentRow {
  readonly segmentId: SegmentId;
  /** = `Segment.index`, the wordless identifier and the export position. */
  readonly ordinal: number;
  /**
   * = `Segment.label` (#591): the facilitator's label, shown after the ordinal
   * through `strings.segmentHeading`, or `null` ⇒ the ordinal alone.
   */
  readonly label: string | null;
  /**
   * = `Segment.templateKey != null` (#1979): a template made this segment, as
   * opposed to the user adding it; absent reads as false. Only this row's Delete is withheld.
   */
  readonly fromTemplate?: boolean;
  /**
   * Playable audio is present — derived from
   * `resolveSegmentAudio(...).kind === "resolved"`, NOT from
   * `activeTakeId !== null`. This folds the dangling/undecodable cases into
   * the never-recorded visual (F3), so the only action a broken row offers is
   * re-record — never amber bars over audio the database cannot produce.
   */
  readonly hasClip: boolean;
  /** `isFinished(segment.status)`. */
  readonly finished: boolean;
  /**
   * The resolved clip's id, or null when there is none. A true identity for the
   * audio: a re-record mints a fresh `ClipId`, so a row keyed on this resets its
   * scrub across a 1:1 replace even when the new clip is the same length —
   * duration is an attribute two different clips can share, not an identity.
   */
  readonly clipId: ClipId | null;
  /** Precomputed; null on never-recorded / dangling so scrolling stays cheap. */
  readonly peaks: Peaks | null;
  readonly durationMs: number | null;
}

export type SegmentRowState = "finished" | "recorded" | "empty";

// ── Recorder (B5) ──────────────────────────────────────────────────────────

/**
 * Which mode the recorder sheet opens in. `"record"` is the row itself and
 * its Record control. `"edit"` is the row menu's Edit, which promises the
 * editor, so the sheet goes straight into edit mode once the stored take has
 * loaded, instead of making the translator tap Edit a second time inside the
 * sheet (#286 item 2).
 */
export type RecorderEntry = "record" | "edit";
