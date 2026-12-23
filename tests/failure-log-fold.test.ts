import "fake-indexeddb/auto";

import { beforeEach, describe, expect, it } from "vitest";

import { formatFailureLog } from "@/lib/failure-text";
import {
  appendFailure,
  countFailures,
  FAILURE_LOG_LIMIT,
  readFailures,
} from "@/lib/storage/failures";
import type { StoredFailure } from "@/types/failure";

import { clearAllStores } from "./support";

/**
 * A failure that repeats folds into one row (#1233 item 35).
 *
 * The log keeps the newest {@link FAILURE_LOG_LIMIT} rows. A failure that
 * repeats on every tap (one row per Play press, #1251) used to fill it, pushing
 * out the rows that show how the problem started. Now a row with the same
 * `context` and `message` as the NEWEST row updates that row instead of adding
 * one: `repeats` counts the extra occurrences and `lastAt` is the newest one's
 * time. The first occurrence's `at` and stack are kept. Only consecutive
 * repeats fold.
 */

const row = (
  at: number,
  context = "playback-take",
  message = "InvalidStateError: interrupted"
): StoredFailure => ({ at, context, message, stack: `stack@${at}` });

beforeEach(async () => {
  await clearAllStores();
});

describe("appendFailure folds a consecutive repeat (#1233 item 35)", () => {
  it("keeps one row for two identical failures, with the count and both times", async () => {
    expect(await appendFailure(row(1000))).toBe("added");
    expect(await appendFailure(row(2000))).toBe("folded");
    const rows = await readFailures();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      at: 1000,
      lastAt: 2000,
      repeats: 1,
      stack: "stack@1000",
    });
  });

  it("does not fold a repeat that follows a different failure", async () => {
    await appendFailure(row(1000, "playback-take"));
    await appendFailure(row(2000, "recorder-start", "NotAllowedError"));
    await appendFailure(row(3000, "playback-take"));
    expect(await countFailures()).toBe(3);
  });

  it("does not fold the same place with a different message", async () => {
    await appendFailure(row(1000, "playback-take", "one"));
    await appendFailure(row(2000, "playback-take", "two"));
    expect(await countFailures()).toBe(2);
  });

  it("keeps how a problem started through a long storm of one failure", async () => {
    await appendFailure(row(1, "recorder-start", "the first thing that broke"));
    for (let i = 0; i < FAILURE_LOG_LIMIT + 10; i += 1) {
      await appendFailure(row(100 + i));
    }
    const rows = await readFailures();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      context: "playback-take",
      at: 100,
      repeats: FAILURE_LOG_LIMIT + 9,
      lastAt: 100 + FAILURE_LOG_LIMIT + 9,
    });
    expect(rows[1]).toMatchObject({ message: "the first thing that broke" });
  });
});

describe("the shared report shows a folded row (#1233 item 35)", () => {
  it("adds the count and the last time to a folded row's header", () => {
    const text = formatFailureLog(
      [
        {
          ...row(Date.UTC(2026, 11, 23, 10)),
          repeats: 36,
          lastAt: Date.UTC(2026, 11, 23, 11),
        },
      ],
      "1.3.2"
    );
    expect(text).toContain(
      "── 2026-12-23T10:00:00.000Z [playback-take] ×37, last 2026-12-23T11:00:00.000Z"
    );
  });

  it("leaves a single row's text exactly as before", () => {
    const text = formatFailureLog([row(Date.UTC(2026, 11, 23, 10))], "1.3.2");
    expect(text).toContain(
      "── 2026-12-23T10:00:00.000Z [playback-take]\nInvalidStateError: interrupted\nstack@"
    );
    expect(text).not.toContain("×");
  });
});
