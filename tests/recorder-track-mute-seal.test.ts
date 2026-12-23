// @vitest-environment jsdom
import {
  act,
  createElement,
  createRef,
  forwardRef,
  useImperativeHandle,
} from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Recorder } from "@/components/recorder";
import { strings } from "@/lib/strings";
import {
  useAudioSession,
  type UseAudioSession,
} from "@/hooks/use-audio-session";
import {
  useRecorder,
  type StopResult,
  type UseRecorder,
} from "@/hooks/use-recorder";
import type { SegmentEditor } from "@/hooks/use-segment-editor";
import type { SegmentId } from "@/types/domain";

import { restingErase } from "./support";

/**
 * A capture track that goes MUTED mid-take ends the take the way a #59
 * interruption does (#1294).
 *
 * The recorder learns that capture ended through `onInterrupted`, bound to
 * the native recorder's `error` and to each track's `ended`. A track that
 * the platform mutes instead — the spec's "temporarily unable to provide
 * data", which an OS audio interruption such as an alarm can produce —
 * fires neither. Before this change nothing in the hook listened for `mute`,
 * so the state stayed `"recording"`: the wall-clock `setInterval` kept the
 * elapsed timer counting, and `readScope` kept folding the analyser's
 * all-zero frames into the live waveform as a scrolling flat line, until the
 * translator tapped Stop. The tester's report is exactly that screen.
 *
 * The harness is the one `tests/recorder-take-cap.test.ts` uses: the real
 * hook (and, for the commit cases, the real sheet over the real audio hooks),
 * with only the browser boundary faked — `getUserMedia`, `MediaRecorder`,
 * `./audio-io` and the failure funnel. The elapsed clock is Vitest's fake
 * `performance` and fake `setInterval`, so a stopped clock is observable.
 * Unlike that suite the faked level tap hands back a real frame, so the live
 * scope's pull is observable too: a non-null scope while recording, null once
 * the take is frozen.
 *
 * The same harness carries R13 (requirements owner, 2026-10-19: "A visible
 * “recording stopped” state that saves what was captured"): when no event
 * fires at all and the level tap reports exact silence on a running clock
 * (`onCaptureSilent`, `tests/level-tap-capture-silence.test.ts`), the take
 * is sealed the way the 20-minute cap seals it, with one
 * `"recorder-capture-stalled"` row. The faked tap here hands that callback
 * to the case, which calls it as the real tap would.
 *
 * What it does NOT observe: that an alarm on any phone fires `mute` (or
 * anything at all) on the capture track, or what a real engine's
 * `MediaRecorder` writes while its track is muted. The report's build and
 * platform were not given, and this has not been run on a device.
 */

const mocks = vi.hoisted(() => ({
  reportFailure: vi.fn(),
  decodeToCanonical: vi.fn(),
  /** The options the hook handed the latest level tap (R13, below). */
  tapOptions: null as { onCaptureSilent?: () => void } | null | undefined,
}));

vi.mock("@/hooks/report-failure", () => ({
  reportFailure: mocks.reportFailure,
}));

/** What the faked analyser reads: a frame with some level in it. */
const liveFrame = new Float32Array([0.2, -0.1, 0.3, -0.25]);

vi.mock("@/hooks/audio-io", () => ({
  createLevelTap: (
    _stream: unknown,
    options?: { onCaptureSilent?: () => void }
  ) => {
    mocks.tapOptions = options;
    return {
      read: () => 0.2,
      readFrame: () => liveFrame,
      available: () => true,
      disconnect: () => {},
      close: () => {},
    };
  },
  decodeToCanonical: mocks.decodeToCanonical,
  decodeMp3ToCanonical: vi.fn(),
  isRecordingSupported: () => true,
  pickMimeType: () => "audio/webm",
  playSamples: vi.fn(),
  probeCaptureTrack: () => {},
  raceAudioResume: vi.fn().mockResolvedValue(false),
  RESUME_TIMEOUT_MS: 1000,
  resumeAudioContext: vi.fn().mockResolvedValue(undefined),
  claimSharedContext: vi.fn(() => vi.fn()),
  setRecordAudioSession: vi.fn(),
  stopTracks: vi.fn((stream: { getTracks: () => { stop: () => void }[] }) => {
    stream.getTracks().forEach((track) => track.stop());
  }),
}));

vi.mock("@/lib/storage/segment-audio", () => ({
  loadSegmentClip: vi.fn(),
  danglingReason: vi.fn().mockReturnValue(null),
}));

const original = new Int16Array([1, 2, 3, 4]);
const captured = new Int16Array([7, 8, 9]);

// Resting erase (#856 item 3): shared fixture, `tests/support.ts`.
const erase = restingErase();

const boundary = vi.hoisted(() => ({
  editor: {} as SegmentEditor,
  view: null as { samples: Int16Array } | null,
}));
vi.mock("@/hooks/use-recorder-segment", () => ({
  useRecorderSegment: () => ({
    view: boundary.view,
    error: null,
    retrying: false,
    retry: vi.fn(),
    reload: vi.fn(async () => boundary.view),
    setFinished: vi.fn().mockResolvedValue(undefined),
  }),
}));
vi.mock("@/hooks/use-segment-editor", () => ({
  useSegmentEditor: () => boundary.editor,
}));
vi.mock("@/components/waveform", () => ({ Waveform: () => null }));
vi.mock("@/components/live-scope", () => ({ LiveScope: () => null }));
vi.mock("@/components/vu-meter", () => ({ VuMeter: () => null }));

/**
 * A capture track with the three feeds the hook can bind: `ended` (the #59
 * feed), `mute` (this suite's), and `stop()` as the observable release.
 */
class FakeTrack {
  stopped = false;
  muted = false;
  onended: ((event: Event) => void) | null = null;
  onmute: ((event: Event) => void) | null = null;
  stop() {
    this.stopped = true;
  }
  /** The platform muting the track: `muted` flips, then `mute` fires. */
  mute() {
    this.muted = true;
    this.onmute?.(new Event("mute"));
  }
}

/** See `tests/recorder-pagehide-seal.test.ts`: the final slice and `stop`
 *  event are delivered only when a case says so. */
class FakeMediaRecorder {
  static last: FakeMediaRecorder | null = null;
  state: "inactive" | "recording" = "inactive";
  readonly mimeType = "audio/webm";
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  stopCalls = 0;
  constructor() {
    FakeMediaRecorder.last = this;
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.stopCalls++;
    this.state = "inactive";
  }
  slice(bytes: string) {
    this.ondataavailable?.({ data: new Blob([bytes]) });
  }
  deliverFinal() {
    this.slice("final");
    this.onstop?.();
  }
}

let root: Root;
let container: HTMLDivElement;
let track: FakeTrack;
const saveRecording = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] });
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    }
  );
  vi.stubGlobal("requestAnimationFrame", () => 1);
  vi.stubGlobal("cancelAnimationFrame", () => {});
  vi.stubGlobal("MediaRecorder", FakeMediaRecorder);
  FakeMediaRecorder.last = null;
  track = new FakeTrack();
  const stream = { getTracks: () => [track] };
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: vi.fn().mockResolvedValue(stream) },
  });
  mocks.reportFailure.mockReset();
  mocks.tapOptions = null;
  mocks.decodeToCanonical.mockReset();
  mocks.decodeToCanonical.mockImplementation(async (blob: Blob) =>
    blob.size > 0 ? captured : new Int16Array(0)
  );
  saveRecording.mockReset();
  saveRecording.mockResolvedValue(true);
  boundary.view = {
    bookName: "Book",
    chapterNumber: 1,
    ordinal: 1,
    finished: false,
    hasClip: true,
    samples: original,
  } as unknown as { samples: Int16Array };
  boundary.editor = {
    working: original,
    workingLength: original.length,
    peaks: null,
    hasEdits: false,
    selection: null,
    selectionActive: false,
    canCut: false,
    canPaste: false,
    canUndo: false,
    canRedo: false,
    error: false,
    openSelection: vi.fn(),
    closeSelection: vi.fn(),
    setSelection: vi.fn(),
    cut: vi.fn(),
    paste: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
  } as unknown as SegmentEditor;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

async function drain(): Promise<void> {
  for (let i = 0; i < 3; i++) {
    await act(async () => {
      await settle();
    });
  }
}

/** Move the fake clock (and the recorder's 100 ms tick with it). */
async function advance(ms: number): Promise<void> {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
}

/** The rows written under the #478 still-active key. */
function interruptionRows(): unknown[][] {
  return mocks.reportFailure.mock.calls.filter(
    (call) => call[1] === "recorder-interrupted-active"
  );
}

describe("the recorder hook: a track that goes muted mid-take", () => {
  type Harness = { recorder: UseRecorder };

  const Probe = forwardRef<Harness>((_props, ref) => {
    const recorder = useRecorder();
    useImperativeHandle(ref, () => ({ recorder }), [recorder]);
    return null;
  });

  async function startATake() {
    const ref = createRef<Harness>();
    await act(async () => {
      root.render(createElement(Probe, { ref }));
    });
    await act(async () => {
      await ref.current!.recorder.start();
      await settle();
    });
    expect(ref.current?.recorder.state).toBe("recording");
    return ref;
  }

  it("freezes at processing with the clock stopped and the scope frozen, leaving the native recorder for the commit's flush", async () => {
    const ref = await startATake();
    const recorder = FakeMediaRecorder.last!;

    // The control half: while recording, the clock moves and the scope pulls.
    await advance(1_000);
    expect(ref.current?.recorder.elapsedMs).toBe(1_000);
    expect(ref.current?.recorder.readScope()).not.toBeNull();

    await act(async () => {
      track.mute();
    });

    // The #59 freeze: Record is dead and the commit is on its way.
    expect(ref.current?.recorder.state).toBe("processing");
    // The scope's pull refuses, so `LiveScope` keeps its last frame rather
    // than scrolling a flat line (`live-scope.tsx`, the null-scope branch).
    expect(ref.current?.recorder.readScope()).toBeNull();
    // The native recorder is still live — its slices are not final, so the
    // seal must come from `stop()`'s flush, not from a track release here.
    expect(recorder.stopCalls).toBe(0);
    expect(track.stopped).toBe(false);

    // The timer stops where the take did: a minute later it still reads the
    // moment of the mute.
    await advance(60_000);
    expect(ref.current?.recorder.elapsedMs).toBe(1_000);
    expect(ref.current?.recorder.state).toBe("processing");
  });

  it("writes one still-active row naming the mute feed and the recorder's live state (#478)", async () => {
    await startATake();

    await act(async () => {
      track.mute();
    });

    const rows = interruptionRows();
    expect(rows).toHaveLength(1);
    const [error] = rows[0] as [Error];
    expect(error.message).toContain('"mute"');
    expect(error.message).toContain('"recording"');
    expect(mocks.reportFailure).toHaveBeenCalledOnce();
  });

  it("a Stop detaches the mute feed with the others, so a late mute cannot repaint a stopped recorder", async () => {
    const ref = await startATake();
    const recorder = FakeMediaRecorder.last!;
    expect(track.onmute).not.toBeNull();
    expect(track.onended).not.toBeNull();

    await act(async () => {
      const stopping = ref.current!.recorder.stop();
      // `stop()` owns teardown from its first line: every feed is unbound
      // before the flush await.
      expect(track.onmute).toBeNull();
      expect(track.onended).toBeNull();
      expect(recorder.onerror).toBeNull();
      recorder.deliverFinal();
      await stopping;
    });
    expect(ref.current?.recorder.state).toBe("idle");
  });

  it("a mute on a cancelled take changes nothing: the generation guard holds", async () => {
    const ref = await startATake();
    const onmute = track.onmute;
    expect(onmute).not.toBeNull();

    await act(async () => {
      ref.current!.recorder.cancel();
    });
    expect(ref.current?.recorder.state).toBe("idle");

    await act(async () => {
      onmute!(new Event("mute"));
    });
    expect(ref.current?.recorder.state).toBe("idle");
    expect(interruptionRows()).toEqual([]);
  });
});

describe("the sheet: a take whose track goes muted", () => {
  type Harness = { audio: UseAudioSession };

  const Screen = forwardRef<Harness>((_props, ref) => {
    const audio = useAudioSession();
    useImperativeHandle(ref, () => ({ audio }), [audio]);
    return createElement(Recorder, {
      segmentId: "segment" as SegmentId,
      audio,
      erase,
      saveRecording,
      saveEditedSegment: vi.fn().mockResolvedValue(true),
      clipboard: null,
      onClipboardChange: vi.fn(),
      databaseUnreachable: false,
      onExit: vi.fn(),
      onRequestBack: vi.fn(),
    });
  });

  async function recordATake() {
    const ref = createRef<Harness>();
    await act(async () => {
      root.render(createElement(Screen, { ref }));
    });
    const record = [...document.querySelectorAll("button")].find(
      (b) => b.getAttribute("aria-label") === strings.record
    );
    expect(record, "Record").toBeDefined();
    await act(async () => {
      record!.click();
      await settle();
    });
    const recorder = FakeMediaRecorder.last;
    if (!recorder) throw new Error("start() opened no MediaRecorder");
    expect(ref.current?.audio.recorderState).toBe("recording");
    recorder.slice("one");
    recorder.slice("two");
    return { ref, recorder };
  }

  it("is committed in place through the interruption commit, like a Stop and like the #59 baseline", async () => {
    const { ref, recorder } = await recordATake();

    await act(async () => {
      track.mute();
      await settle();
    });

    // The freeze, then the sheet's layout effect asking the recorder to flush.
    expect(ref.current?.audio.recorderState).toBe("processing");
    expect(recorder.stopCalls).toBe(1);
    expect(saveRecording).not.toHaveBeenCalled();

    await act(async () => {
      recorder.deliverFinal();
      await settle();
    });
    await drain();

    // The same splice a Stop tap, an `ended` interruption and a pagehide
    // seal make: the slices before the mute plus the flushed final one.
    expect(saveRecording).toHaveBeenCalledOnce();
    expect(saveRecording).toHaveBeenCalledWith(
      "segment",
      original,
      captured,
      original.length,
      false
    );
    const blob = mocks.decodeToCanonical.mock.calls[0]?.[0] as Blob;
    expect(blob.size).toBe("onetwofinal".length);
    // The microphone is released once the flush is done, and the screen
    // shows the committed take rather than a recording that is not happening.
    expect(track.stopped).toBe(true);
    expect(ref.current?.audio.recorderState).toBe("idle");
    expect(interruptionRows()).toHaveLength(1);
  });
});

/** The rows written under R13's key. */
function stallRows(): unknown[][] {
  return mocks.reportFailure.mock.calls.filter(
    (call) => call[1] === "recorder-capture-stalled"
  );
}

/** What the real tap does once the silence window of exact zeros has run. */
function tapReadsSilence(): void {
  const onCaptureSilent = mocks.tapOptions?.onCaptureSilent;
  if (!onCaptureSilent) {
    throw new Error("the hook gave the tap no onCaptureSilent");
  }
  onCaptureSilent();
}

describe("the recorder hook: capture goes silent with no event (R13)", () => {
  type Harness = { recorder: UseRecorder };

  const Probe = forwardRef<Harness>((_props, ref) => {
    const recorder = useRecorder();
    useImperativeHandle(ref, () => ({ recorder }), [recorder]);
    return null;
  });

  async function startATake() {
    const ref = createRef<Harness>();
    await act(async () => {
      root.render(createElement(Probe, { ref }));
    });
    await act(async () => {
      await ref.current!.recorder.start();
      await settle();
    });
    expect(ref.current?.recorder.state).toBe("recording");
    return ref;
  }

  it("with no silence reported, a take keeps recording and logs nothing", async () => {
    const ref = await startATake();
    await advance(60_000);
    expect(ref.current?.recorder.state).toBe("recording");
    expect(ref.current?.recorder.elapsedMs).toBe(60_000);
    expect(mocks.reportFailure).not.toHaveBeenCalled();
  });

  it("freezes at processing with the clock stopped, one row, and the native recorder left for the commit's flush", async () => {
    const ref = await startATake();
    const recorder = FakeMediaRecorder.last!;
    await advance(7_000);

    await act(async () => {
      tapReadsSilence();
    });

    expect(ref.current?.recorder.state).toBe("processing");
    expect(ref.current?.recorder.readScope()).toBeNull();
    expect(recorder.stopCalls).toBe(0);
    expect(track.stopped).toBe(false);
    expect(stallRows()).toHaveLength(1);
    expect(mocks.reportFailure).toHaveBeenCalledOnce();
    // Written at the seal, before any save (no sheet is mounted here), so the
    // row must not say the take was saved (#1747).
    expect((stallRows()[0]![0] as Error).message).toBe(
      "The level tap read exact silence for 30000 ms on a running clock with no track or recorder event; the take was sealed, and saving it comes after this row (#1294)"
    );

    // The timer stops where the seal landed, and a second report is a no-op.
    await advance(60_000);
    await act(async () => {
      tapReadsSilence();
    });
    expect(ref.current?.recorder.elapsedMs).toBe(7_000);
    expect(stallRows()).toHaveLength(1);
  });

  it("tells the stop that ends a silence-sealed take why it ended, and no later stop (#1986)", async () => {
    const ref = await startATake();
    const recorder = FakeMediaRecorder.last!;
    recorder.slice("one");
    await act(async () => {
      tapReadsSilence();
    });

    let sealed: StopResult | undefined;
    await act(async () => {
      const stopping = ref.current!.recorder.stop();
      recorder.deliverFinal();
      sealed = await stopping;
    });
    expect(sealed?.silenceSealed).toBe(true);
    // What is kept is unchanged by the flag: the take's samples, as on a Stop.
    expect(sealed?.samples).toBe(captured);

    // The next take, ended by a Stop, carries no such reason.
    await act(async () => {
      await ref.current!.recorder.start();
      await settle();
    });
    const next = FakeMediaRecorder.last!;
    next.slice("two");
    let stopped: StopResult | undefined;
    await act(async () => {
      const stopping = ref.current!.recorder.stop();
      next.deliverFinal();
      stopped = await stopping;
    });
    expect(stopped).toBeDefined();
    expect(stopped?.samples).toBe(captured);
    expect(stopped?.silenceSealed).toBeUndefined();
  });

  // #1971 (George on #1988): the flag is cleared in two places, and the case
  // above passes through both. Each case below can pass through only one.

  // Only `stopTake`'s own clear runs here: no new take starts in between.
  it("a second stop after a silence-sealed take does not repeat why it ended", async () => {
    const ref = await startATake();
    const recorder = FakeMediaRecorder.last!;
    recorder.slice("one");
    await act(async () => {
      tapReadsSilence();
    });

    let sealed: StopResult | undefined;
    await act(async () => {
      const stopping = ref.current!.recorder.stop();
      recorder.deliverFinal();
      sealed = await stopping;
    });
    expect(sealed?.silenceSealed).toBe(true);

    let again: StopResult | undefined;
    await act(async () => {
      again = await ref.current!.recorder.stop();
    });
    // A real result, so the flag read below cannot pass on a missing one
    // (George R1 on #2022).
    expect(again).toBeDefined();
    expect(again!.silenceSealed).toBeUndefined();
  });

  // Only `start`'s clear runs here: the sealed take is cancelled, so no stop
  // consumes the flag before the next take starts.
  it("a new take after a sealed take that was cancelled, not stopped, does not inherit why it ended", async () => {
    const ref = await startATake();
    FakeMediaRecorder.last!.slice("one");
    await act(async () => {
      tapReadsSilence();
    });
    await act(async () => {
      ref.current!.recorder.cancel();
    });

    await act(async () => {
      await ref.current!.recorder.start();
      await settle();
    });
    const next = FakeMediaRecorder.last!;
    next.slice("two");
    let stopped: StopResult | undefined;
    await act(async () => {
      const stopping = ref.current!.recorder.stop();
      next.deliverFinal();
      stopped = await stopping;
    });
    expect(stopped).toBeDefined();
    expect(stopped?.samples).toBe(captured);
    expect(stopped?.silenceSealed).toBeUndefined();
  });

  it("a report from a cancelled take's tap changes nothing", async () => {
    const ref = await startATake();
    await act(async () => {
      ref.current!.recorder.cancel();
    });
    await act(async () => {
      tapReadsSilence();
    });
    expect(ref.current?.recorder.state).toBe("idle");
    expect(stallRows()).toEqual([]);
  });

  it("an earlier take's tap cannot seal the take that replaced it", async () => {
    const ref = await startATake();
    const earlier = mocks.tapOptions?.onCaptureSilent;
    expect(earlier).toBeDefined();
    await act(async () => {
      ref.current!.recorder.cancel();
    });
    await act(async () => {
      await ref.current!.recorder.start();
      await settle();
    });
    expect(ref.current?.recorder.state).toBe("recording");

    await act(async () => {
      earlier!();
    });

    expect(ref.current?.recorder.state).toBe("recording");
    expect(stallRows()).toEqual([]);
  });
});

describe("the sheet: a take whose capture goes silent with no event (R13)", () => {
  type Harness = { audio: UseAudioSession };

  const Screen = forwardRef<Harness>((_props, ref) => {
    const audio = useAudioSession();
    useImperativeHandle(ref, () => ({ audio }), [audio]);
    return createElement(Recorder, {
      segmentId: "segment" as SegmentId,
      audio,
      erase,
      saveRecording,
      saveEditedSegment: vi.fn().mockResolvedValue(true),
      clipboard: null,
      onClipboardChange: vi.fn(),
      databaseUnreachable: false,
      onExit: vi.fn(),
      onRequestBack: vi.fn(),
    });
  });

  it("saves what was captured and leaves the recorder at rest, not recording", async () => {
    const ref = createRef<Harness>();
    await act(async () => {
      root.render(createElement(Screen, { ref }));
    });
    const record = [...document.querySelectorAll("button")].find(
      (b) => b.getAttribute("aria-label") === strings.record
    );
    expect(record, "Record").toBeDefined();
    await act(async () => {
      record!.click();
      await settle();
    });
    const recorder = FakeMediaRecorder.last!;
    expect(ref.current?.audio.recorderState).toBe("recording");
    recorder.slice("one");
    recorder.slice("two");

    await act(async () => {
      tapReadsSilence();
      await settle();
    });
    expect(ref.current?.audio.recorderState).toBe("processing");
    expect(recorder.stopCalls).toBe(1);

    await act(async () => {
      recorder.deliverFinal();
      await settle();
    });
    await drain();

    expect(saveRecording).toHaveBeenCalledOnce();
    expect(saveRecording).toHaveBeenCalledWith(
      "segment",
      original,
      captured,
      original.length,
      false
    );
    const blob = mocks.decodeToCanonical.mock.calls[0]?.[0] as Blob;
    expect(blob.size).toBe("onetwofinal".length);
    expect(track.stopped).toBe(true);
    expect(ref.current?.audio.recorderState).toBe("idle");
    expect(stallRows()).toHaveLength(1);
  });

  /** The Notice whose text is `text`, whatever its tone, or null. */
  function noticeSaying(text: string): Element | null {
    return (
      [...container.querySelectorAll(".notice")].find(
        (node) => node.textContent === text
      ) ?? null
    );
  }

  /** The Notice the sheet shows after a silence seal, or null. */
  function stoppedNotice(): Element | null {
    return noticeSaying(strings.captureStoppedSilent);
  }

  function buttonNamed(name: string): HTMLButtonElement {
    const button = [...document.querySelectorAll("button")].find(
      (b) => b.getAttribute("aria-label") === name
    );
    if (!button) throw new Error(`no button named ${name}`);
    return button;
  }

  /** Tap Record, capture a slice, end the take with `end`, and let it commit. */
  async function recordATake(end: () => Promise<void>): Promise<void> {
    await act(async () => {
      buttonNamed(strings.record).click();
      await settle();
    });
    const recorder = FakeMediaRecorder.last!;
    recorder.slice("one");
    await end();
    await act(async () => {
      recorder.deliverFinal();
      await settle();
    });
    await drain();
  }

  it("says in place that the recording stopped, and the next Record clears it (#1986)", async () => {
    const ref = createRef<Harness>();
    await act(async () => {
      root.render(createElement(Screen, { ref }));
    });
    expect(stoppedNotice()).toBeNull();

    await recordATake(async () => {
      await act(async () => {
        tapReadsSilence();
        await settle();
      });
    });

    expect(saveRecording).toHaveBeenCalledOnce();
    expect(ref.current?.audio.recorderState).toBe("idle");
    // Nothing failed, so it wears the calm info tone, announced politely —
    // not the failure tone (the DRI's pick on #1988, "Calmer info look").
    const notice = stoppedNotice();
    expect(notice).not.toBeNull();
    expect(notice!.getAttribute("data-tone")).toBe("info");
    expect(notice!.getAttribute("role")).toBe("status");

    // Starting a new recording is what clears it.
    await act(async () => {
      buttonNamed(strings.record).click();
      await settle();
    });
    expect(ref.current?.audio.recorderState).toBe("recording");
    expect(stoppedNotice()).toBeNull();
  });

  it("does not say it after a take the person stopped themselves", async () => {
    const ref = createRef<Harness>();
    await act(async () => {
      root.render(createElement(Screen, { ref }));
    });

    await recordATake(async () => {
      await act(async () => {
        buttonNamed(strings.stop).click();
        await settle();
      });
    });

    expect(saveRecording).toHaveBeenCalledOnce();
    expect(ref.current?.audio.recorderState).toBe("idle");
    expect(stoppedNotice()).toBeNull();
  });

  it("keeps a failed capture's Notice on the alert tone, beside the info one", async () => {
    const ref = createRef<Harness>();
    await act(async () => {
      root.render(createElement(Screen, { ref }));
    });
    // A capture that decodes to nothing: the "silence" failure code.
    mocks.decodeToCanonical.mockResolvedValue(new Int16Array(0));

    await recordATake(async () => {
      await act(async () => {
        buttonNamed(strings.stop).click();
        await settle();
      });
    });

    expect(saveRecording).not.toHaveBeenCalled();
    expect(ref.current?.audio.recorderState).toBe("idle");
    const failed = noticeSaying(strings.captureSilence);
    expect(failed).not.toBeNull();
    expect(failed!.getAttribute("data-tone")).toBe("alert");
    expect(failed!.getAttribute("role")).toBe("alert");
    expect(stoppedNotice()).toBeNull();
  });
});
