import "fake-indexeddb/auto";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  clearFailureLog,
  flushFailureLog,
  installFailureLog,
  readFailureLog,
  useFailureCount,
  useMarkedFailureCount,
} from "@/hooks/failure-log";
import { reportFailure } from "@/hooks/report-failure";
import { lightsFailureMarker } from "@/lib/failure-marker";
import { formatFailureLog } from "@/lib/failure-text";
import * as failuresStore from "@/lib/storage/failures";
import {
  appendFailure,
  countFailures,
  countMarkedFailures,
} from "@/lib/storage/failures";
import { clearAllStores } from "./support";

/**
 * Which failure-log rows light the Books ≡ marker (#1005).
 *
 * DRI decision on #1076, verbatim: "Log it, don't light ≡ (Recommended)". A
 * take sealed at the 20-minute cap writes a `"recorder-take-cap"` row. That
 * row stays in the log and goes out with Send, but it is not a failure, so it
 * alone must not mark the ≡ control. Every other context — including one this
 * build has never heard of, from an older or newer build — still lights it.
 *
 * The rows carry no new field: the exclusion is by context, so rows already
 * on a phone are read exactly as before.
 */

const row = (context: string) => ({ at: 1_000, context, message: "m" });

/** Both hook snapshots from one static render, no effects. */
function snapshot(): { total: number; marked: number } {
  let total = -1;
  let marked = -1;
  renderToStaticMarkup(
    createElement(function Probe() {
      total = useFailureCount();
      marked = useMarkedFailureCount();
      return null;
    })
  );
  return { total, marked };
}

describe("lightsFailureMarker", () => {
  it("a take-cap row does not light the marker", () => {
    expect(lightsFailureMarker("recorder-take-cap")).toBe(false);
  });

  // The DRI's pick on #1692, verbatim: "Log only, no ≡ (Recommended)" (see
  // `RESUME_FAILURES_LIGHT_MARKER`). Routine, recoverable failures are logged
  // without lighting ≡; a failure that loses or blocks the person's work
  // lights it.
  it.each(["playback-buffer-tap-resume", "sheet-open-resume"])(
    "the in-tap resume row %j is logged but does not light the marker",
    (context) => {
      expect(lightsFailureMarker(context)).toBe(false);
    }
  );

  it.each([
    "recorder-finished-flag",
    "recorder-edit-apply",
    "recorder-segment-resume-retry",
    "recorder-foreground-resume",
    "recorder-decode-retry-resume",
    "recorder-mic-refused",
  ])(
    "the routine, recoverable recorder-sheet row %j is logged but does not light the marker",
    (context) => {
      expect(lightsFailureMarker(context)).toBe(false);
    }
  );

  // #1973: a failed restyle of the phone's system bars is cosmetic. The bars
  // keep their previous style and nothing the person made is touched.
  it("the system-bars-style row is logged but does not light the marker", () => {
    expect(lightsFailureMarker("system-bars-style")).toBe(false);
  });

  it.each([
    "recorder-commit-stop",
    "recorder-commit-close",
    "recorder-close-tail",
    "recorder-close-rejected",
    "recorder-recovered-save",
    "recorder-recovered-share",
    "recorder-back-no-handle",
  ])(
    "the recorder-sheet row %j, where a recording could be lost or stranded, lights the marker",
    (context) => {
      expect(lightsFailureMarker(context)).toBe(true);
    }
  );

  it.each([
    "recorder-start",
    "share-send",
    "playback-tap-resume",
    // A microphone that could not be opened for a reason other than a refusal
    // (no take can start), and a level meter that could not open (the take
    // records with no meter and no silent-capture seal).
    "recorder-mic-start",
    "recorder-tap-open",
  ])("the failure row %j lights the marker", (context) => {
    expect(lightsFailureMarker(context)).toBe(true);
  });

  it.each([
    "render",
    "save-take",
    "recorder-stop-flush",
    "",
    "from-a-newer-build",
  ])("any other context (%j) lights it, unknown ones included", (context) => {
    expect(lightsFailureMarker(context)).toBe(true);
  });
});

describe("the store's marked count", () => {
  beforeEach(async () => {
    await clearAllStores();
  });

  it("counts every row except informational ones", async () => {
    await appendFailure(row("recorder-take-cap"));
    expect(await countFailures()).toBe(1);
    expect(await countMarkedFailures()).toBe(0);

    await appendFailure(row("save-take"));
    await appendFailure(row("recorder-take-cap"));
    expect(await countFailures()).toBe(3);
    expect(await countMarkedFailures()).toBe(1);
  });
});

describe("the sink: a take-cap row is logged but does not mark ≡", () => {
  let uninstall: (() => void) | null = null;

  beforeEach(async () => {
    await clearAllStores();
    await clearFailureLog();
    uninstall = installFailureLog();
  });

  afterEach(() => {
    uninstall?.();
    uninstall = null;
    vi.restoreAllMocks();
  });

  it("a cap row alone leaves the marker count at 0 while the log holds it", async () => {
    reportFailure(new Error("cap"), "recorder-take-cap");
    await flushFailureLog();

    expect(snapshot()).toEqual({ total: 1, marked: 0 });
  });

  it("a cap row plus a real failure marks it, for the real failure only", async () => {
    reportFailure(new Error("cap"), "recorder-take-cap");
    reportFailure(new Error("boom"), "save-take");
    await flushFailureLog();

    expect(snapshot()).toEqual({ total: 2, marked: 1 });
  });

  it("the cap row is still in the log Send exports", async () => {
    reportFailure(new Error("cap"), "recorder-take-cap");
    await flushFailureLog();

    const { entries } = await readFailureLog();
    expect(entries.map((e) => e.context)).toEqual(["recorder-take-cap"]);
    expect(formatFailureLog(entries, "0.0.0")).toContain("[recorder-take-cap]");
  });

  it("a clear drops the marker count with the rest", async () => {
    reportFailure(new Error("boom"), "save-take");
    await flushFailureLog();
    expect(snapshot().marked).toBe(1);

    await clearFailureLog();
    expect(snapshot()).toEqual({ total: 0, marked: 0 });
  });

  it("when the post-write re-read fails, the fallback advances the marker only for a row that lights it", async () => {
    vi.spyOn(failuresStore, "countMarkedFailures").mockRejectedValueOnce(
      new Error("connection terminated")
    );
    reportFailure(new Error("cap"), "recorder-take-cap");
    await flushFailureLog();
    expect(snapshot()).toEqual({ total: 1, marked: 0 });

    vi.spyOn(failuresStore, "countMarkedFailures").mockRejectedValueOnce(
      new Error("connection terminated")
    );
    reportFailure(new Error("boom"), "save-take");
    await flushFailureLog();
    expect(snapshot()).toEqual({ total: 2, marked: 1 });
  });

  it("when the post-write re-read fails, a fold onto an earlier session's row lifts a cold 0 to 1 (#1233 item 35)", async () => {
    // George R1 on #2038: a fold proves a row exists, so a page whose cache is
    // still 0 (no count read has landed) must not keep showing 0.
    reportFailure(new Error("boom"), "save-take");
    await flushFailureLog();
    const [row] = await failuresStore.readFailures();
    expect(row?.context).toBe("save-take");
    await clearFailureLog();
    expect(snapshot()).toEqual({ total: 0, marked: 0 });
    // An earlier session's row, written straight to the store: the cache stays cold.
    await appendFailure({
      at: 1000,
      context: "save-take",
      message: row!.message,
    });

    vi.spyOn(failuresStore, "countFailures").mockRejectedValueOnce(
      new Error("connection terminated")
    );
    vi.spyOn(failuresStore, "countMarkedFailures").mockRejectedValueOnce(
      new Error("connection terminated")
    );
    reportFailure(new Error("boom"), "save-take");
    await flushFailureLog();

    expect(await countFailures()).toBe(1);
    expect(snapshot()).toEqual({ total: 1, marked: 1 });
  });

  it("when the post-write re-read fails, a folded repeat does not advance the marker (#1233 item 35)", async () => {
    reportFailure(new Error("cap"), "recorder-take-cap");
    reportFailure(new Error("boom"), "save-take");
    await flushFailureLog();
    expect(snapshot()).toEqual({ total: 2, marked: 1 });

    vi.spyOn(failuresStore, "countMarkedFailures").mockRejectedValueOnce(
      new Error("connection terminated")
    );
    reportFailure(new Error("boom"), "save-take");
    await flushFailureLog();
    expect(snapshot()).toEqual({ total: 2, marked: 1 });
  });
});
