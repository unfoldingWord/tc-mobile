// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { BooksScreen } from "@/components/books-screen";
import { idleChapterAudio } from "./chapter-audio";
import { strings } from "@/lib/strings";
import type { Layer } from "@/lib/nav/layer-stack";
import type { BookId, ChapterId } from "@/types/domain";
import type { BookCard } from "@/types/view";

/**
 * #36 / Codex review at `723f4e24e`: opening About used to hide the global menu
 * with a bare `setMenuOpen(false)`, leaving the `books:global-menu` Back layer
 * registered while About — which had no layer of its own — showed on top. A
 * system Back then dismissed the hidden menu (a no-op) instead of the visible
 * panel, and a following Back at the Books floor could leave the app with About
 * still up. The fix gives About's two levels their own layers — the list is
 * `books:about`, an open licence text is `books:about-text` on top of it — and
 * routes `openAbout` through `closeGlobalMenu` so the menu's layer is dropped as
 * About's is pushed.
 *
 * This drives the same first defect this file guards by simulating a system
 * Back the way `hooks/use-nav-stack.ts` does: dismiss the top layer, then remove
 * it. The `#517` delete-guard test is the harness shape (react-dom + `act()` in
 * jsdom, `pushLayer`/`popLayer` captured into a Map).
 */

/**
 * #2001: the build stamp lives in About, not on the Books screen, and the five
 * taps that open the tester phone check (#1009) moved with it. This mounts the
 * real `BooksScreen` with the real `BuildStamp`: the shelf renders no stamp,
 * About does, and five taps on About's stamp close About (a registered Back
 * layer, which `App` refuses to reveal over) and then call
 * `onRevealPhoneCheck`. The harness is `about-back-navigation.test.ts`'s.
 */

const bookId = "book-0000-4000-8000-000000000001" as BookId;
const shelf = (): BookCard[] => [
  {
    bookId,
    name: "Mark",
    number: 1,
    chapters: [
      {
        chapterId: "chapter-0000-4000-8000-000000000001" as ChapterId,
        number: 1,
        templateNumber: null,
        name: null,
        finishedCount: 0,
        totalCount: 0,
        recordedCount: 0,
      },
    ],
  },
];

vi.mock("@/hooks/use-books", () => ({
  useBooks: () => ({
    books: shelf(),
    newBookNumber: 1,
    loading: false,
    loaded: true,
    error: null,
    deleteFailed: false,
    reload: vi.fn(),
    createBook: vi.fn(),
    addChapter: vi.fn(),
    renameBook: vi.fn(),
    deleteBook: vi.fn(),
    deleting: false,
    isDeleting: () => false,
  }),
}));
vi.mock("@/hooks/use-book-share", () => ({
  useBookShare: () => ({
    status: "idle",
    error: null,
    sendUnconfirmed: false,
    missing: 0,
    partialSegments: 0,
    progress: { phase: "hidden" },
    prepare: vi.fn(),
    send: vi.fn(),
    ownsScreen: () => false,
    dismissProgress: vi.fn(),
    reset: vi.fn(),
  }),
}));
vi.mock("@/hooks/failure-log", () => ({
  useFailureCount: () => 0,
  useMarkedFailureCount: () => 0,
}));
vi.mock("@/hooks/mp3-codec", () => ({
  encoderHealth: () => "ok",
  subscribeToEncoderHealth: () => () => {},
}));

let root: Root;
const layers = new Map<string, Layer>();
const pushLayer = (layer: Layer) => layers.set(layer.id, layer);
const popLayer = (id: string) => {
  layers.delete(id);
};

beforeEach(() => {
  layers.clear();
  document.body.innerHTML = "<div id='root'></div>";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("__APP_VERSION__", "9.9.9");
  vi.stubGlobal("__BUILD_SHA__", "abc1234");
  vi.stubGlobal(
    "__BUILD_SHA_FULL__",
    "0123456789abcdef0123456789abcdef01234567"
  );
  vi.stubGlobal("fetch", () => new Promise<Response>(() => {}));
  root = createRoot(document.getElementById("root")!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

async function mount(onRevealPhoneCheck?: () => void) {
  await act(async () => {
    root.render(
      createElement(BooksScreen, {
        audio: idleChapterAudio(),
        onOpenChapter: vi.fn(),
        pushLayer,
        popLayer,
        onRevealPhoneCheck,
      })
    );
  });
}

async function click(label: string) {
  const found = [...document.querySelectorAll("button")].filter(
    (el) => el.getAttribute("aria-label") === label
  );
  expect(found, `expected exactly one button labelled "${label}"`).toHaveLength(
    1
  );
  await act(async () => found[0]!.click());
}

const stamps = () => [...document.querySelectorAll(".build-stamp")];

async function openAbout() {
  await click(strings.menuOpen);
  await click(strings.aboutOpen);
}

async function tapStamp(times: number) {
  for (let i = 0; i < times; i++) {
    await act(async () => (stamps()[0] as HTMLElement).click());
  }
}

it("renders no build stamp on the Books screen", async () => {
  await mount(vi.fn());
  expect(stamps()).toHaveLength(0);
  await click(strings.menuOpen);
  expect(stamps()).toHaveLength(0);
});

it("renders the build stamp in About", async () => {
  await mount();
  await openAbout();
  expect(stamps()).toHaveLength(1);
  expect(stamps()[0]!.textContent).toBe("v9.9.9 · abc1234");
});

it("five taps on About's stamp close About, then reveal the phone check", async () => {
  const seen: string[][] = [];
  const reveal = vi.fn(() => seen.push([...layers.keys()]));
  await mount(reveal);
  await openAbout();
  expect(layers.has("books:about")).toBe(true);

  await tapStamp(4);
  expect(reveal).not.toHaveBeenCalled();
  await tapStamp(1);
  expect(reveal).toHaveBeenCalledTimes(1);
  // No Back layer is registered when App is asked, or App would refuse it.
  expect(seen[0]).toEqual([]);
  expect(layers.size).toBe(0);
});

it("leaves the stamp inert when App withholds the reveal", async () => {
  await mount(undefined);
  await openAbout();
  await tapStamp(5);
  expect(layers.has("books:about")).toBe(true);
});
