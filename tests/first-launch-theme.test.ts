// @vitest-environment jsdom
import "fake-indexeddb/auto";

import { openDB } from "idb";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { THEME_STORAGE_KEY } from "@/lib/theme";

/**
 * The first-launch theme (#1999): a fresh install opens light, an install that
 * already has the database and nothing stored stays dark, and a stored value is
 * never changed.
 *
 * Requirements owner, verbatim: "Light mode for new installs only."
 *
 * The signal is the database open's prior version (`lib/storage/db.ts`'s
 * `databaseExistedBeforeOpen`): `0` means the database did not exist. These
 * tests drive the real open against `fake-indexeddb` and the real hook in
 * jsdom, with fresh modules per case because both keep page-scoped state.
 *
 * What this cannot show: a painted frame, the launch intro, the native bars,
 * or a phone. `e2e/theme-toggle.spec.ts` covers the real browser; device checks
 * are #1999's own list.
 */

const reportFailure = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/report-failure", () => ({ reportFailure }));

const DB_NAME = "tc-mobile";

type DbModule = typeof import("@/lib/storage/db");
type ThemeModule = typeof import("@/hooks/use-theme");

let db: DbModule | null = null;

async function fresh(): Promise<{ db: DbModule; theme: ThemeModule }> {
  vi.resetModules();
  const dbModule = await import("@/lib/storage/db");
  const themeModule = await import("@/hooks/use-theme");
  db = dbModule;
  return { db: dbModule, theme: themeModule };
}

async function wipe(): Promise<void> {
  if (db) await db.closeDb();
  db = null;
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error("deleteDatabase blocked"));
  });
}

/**
 * The schema a 1.0.1-era install holds: v9, the v8 stores unchanged (v9 was a
 * row backfill). The same shape `tests/db-migration.test.ts` climbs from.
 */
async function seedSchema9(): Promise<void> {
  const legacy = await openDB(DB_NAME, 9, {
    upgrade(database) {
      database.createObjectStore("books", { keyPath: "id" });
      const chapters = database.createObjectStore("chapters", {
        keyPath: "id",
      });
      chapters.createIndex("bookId", "bookId");
      const segments = database.createObjectStore("segments", {
        keyPath: "id",
      });
      segments.createIndex("chapterId", "chapterId");
      const takes = database.createObjectStore("takes", { keyPath: "id" });
      takes.createIndex("segmentId", "segmentId");
      database.createObjectStore("clipMeta", { keyPath: "id" });
      database.createObjectStore("clipData");
      database.createObjectStore("failures", { autoIncrement: true });
    },
  });
  legacy.close();
}

/** An install already at this build's schema: opened once, then closed. */
async function seedCurrent(): Promise<void> {
  const first = await fresh();
  await first.db.getDb();
  await first.db.closeDb();
}

const stored = () => window.localStorage.getItem(THEME_STORAGE_KEY);
const shown = () => document.documentElement.getAttribute("data-theme");

beforeEach(async () => {
  reportFailure.mockClear();
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  await wipe();
});
afterEach(wipe);

describe("databaseExistedBeforeOpen (#1999)", () => {
  it("is false when this page's open created the database", async () => {
    const { db: dbModule } = await fresh();
    await dbModule.getDb();
    await expect(dbModule.databaseExistedBeforeOpen()).resolves.toBe(false);
  });

  it("is true for a schema-9 (1.0.1-era) database", async () => {
    await seedSchema9();
    const { db: dbModule } = await fresh();
    await dbModule.getDb();
    await expect(dbModule.databaseExistedBeforeOpen()).resolves.toBe(true);
  });

  it("is true for a database already at this build's version", async () => {
    await seedCurrent();
    const { db: dbModule } = await fresh();
    await dbModule.getDb();
    await expect(dbModule.databaseExistedBeforeOpen()).resolves.toBe(true);
  });

  it("does not settle before any open has succeeded", async () => {
    const { db: dbModule } = await fresh();
    let settled = false;
    void dbModule.databaseExistedBeforeOpen().then(() => {
      settled = true;
    });
    await new Promise((r) => setTimeout(r, 20));
    expect(settled).toBe(false);
  });
});

describe("the first-launch theme through the hook (#1999)", () => {
  it("a fresh install ends with light stored and shown", async () => {
    const { db: dbModule, theme } = await fresh();
    theme.installStoredTheme();
    // Before the open settles nothing is known, so the unstored default shows.
    expect(shown()).toBe("dark");
    await dbModule.getDb();
    await vi.waitFor(() => expect(stored()).toBe("light"));
    expect(shown()).toBe("light");
  });

  it("an existing schema-9 install with nothing stored ends dark, stored and shown", async () => {
    await seedSchema9();
    const { db: dbModule, theme } = await fresh();
    theme.installStoredTheme();
    await dbModule.getDb();
    await vi.waitFor(() => expect(stored()).toBe("dark"));
    expect(shown()).toBe("dark");
  });

  it("an existing current-schema install with nothing stored ends dark, stored and shown", async () => {
    await seedCurrent();
    const { db: dbModule, theme } = await fresh();
    theme.installStoredTheme();
    await dbModule.getDb();
    await vi.waitFor(() => expect(stored()).toBe("dark"));
    expect(shown()).toBe("dark");
  });

  it("an existing install is never shown light, before or after the open", async () => {
    await seedSchema9();
    const { db: dbModule, theme } = await fresh();
    const seen: Array<string | null> = [];
    // Every record's old value plus the value after each batch (#2007, George
    // on #2006): a light -> dark flip inside one batch would otherwise show
    // only its final "dark".
    const observer = new MutationObserver((records) => {
      for (const record of records) seen.push(record.oldValue);
      seen.push(shown());
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeOldValue: true,
      attributeFilter: ["data-theme"],
    });
    theme.installStoredTheme();
    await dbModule.getDb();
    await vi.waitFor(() => expect(stored()).toBe("dark"));
    await new Promise((r) => setTimeout(r, 0));
    observer.disconnect();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen).not.toContain("light");
  });

  for (const value of ["dark", "light"] as const) {
    it(`a stored "${value}" is never changed on a fresh database`, async () => {
      window.localStorage.setItem(THEME_STORAGE_KEY, value);
      const { db: dbModule, theme } = await fresh();
      theme.installStoredTheme();
      await dbModule.getDb();
      await expect(dbModule.databaseExistedBeforeOpen()).resolves.toBe(false);
      await new Promise((r) => setTimeout(r, 0));
      expect(stored()).toBe(value);
      expect(shown()).toBe(value);
    });

    it(`a stored "${value}" is never changed on an existing database`, async () => {
      await seedSchema9();
      window.localStorage.setItem(THEME_STORAGE_KEY, value);
      const { db: dbModule, theme } = await fresh();
      theme.installStoredTheme();
      await dbModule.getDb();
      await expect(dbModule.databaseExistedBeforeOpen()).resolves.toBe(true);
      await new Promise((r) => setTimeout(r, 0));
      expect(stored()).toBe(value);
      expect(shown()).toBe(value);
    });
  }

  it("a value stored by another copy before the open settles is kept", async () => {
    const { db: dbModule, theme } = await fresh();
    theme.installStoredTheme();
    window.localStorage.setItem(THEME_STORAGE_KEY, "dark");
    await dbModule.getDb();
    await expect(dbModule.databaseExistedBeforeOpen()).resolves.toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    expect(stored()).toBe("dark");
  });

  it("a toggle made before the decision lands is not overridden, even when its write failed", async () => {
    const { db: dbModule, theme } = await fresh();
    theme.installStoredTheme();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });
    // A toggle needs a mounted hook; drive the store the way the hook does by
    // rendering it once.
    const { act, createElement } = await import("react");
    const { createRoot } = await import("react-dom/client");
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    document.body.innerHTML = "<div id='root'></div>";
    const root = createRoot(document.getElementById("root")!);
    let toggle: (() => void) | null = null;
    function Probe() {
      toggle = theme.useTheme().toggle;
      return null;
    }
    await act(async () => root.render(createElement(Probe)));
    act(() => toggle?.());
    expect(shown()).toBe("light");
    act(() => toggle?.());
    expect(shown()).toBe("dark");
    vi.mocked(Storage.prototype.setItem).mockRestore();
    await dbModule.getDb();
    await expect(dbModule.databaseExistedBeforeOpen()).resolves.toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    // The person chose dark in this page; the fresh-install light must not
    // replace it, and nothing is written on their behalf.
    expect(shown()).toBe("dark");
    expect(stored()).toBeNull();
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });

  // #2007 (George on #2006): the write itself failing after the decision. The
  // spy stays in place across the open, so the decision's own `setItem` is the
  // one that throws. The screen still shows light for this launch, nothing is
  // stored or reported, and nothing escapes as an unhandled rejection.
  it("a fresh install whose write throws still shows light, and stores and reports nothing", async () => {
    const { db: dbModule, theme } = await fresh();
    theme.installStoredTheme();
    // Only the theme key throws (George R1 on #2020), so an unrelated write
    // during the open cannot share this failure.
    const realSetItem = Storage.prototype.setItem;
    const setItem = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(function (this: Storage, key, value) {
        if (key === THEME_STORAGE_KEY) throw new Error("quota");
        realSetItem.call(this, key, value);
      });
    const rejections: unknown[] = [];
    const onRejection = (reason: unknown) => rejections.push(reason);
    process.on("unhandledRejection", onRejection);
    try {
      await dbModule.getDb();
      await vi.waitFor(() => expect(shown()).toBe("light"));
      await new Promise((r) => setTimeout(r, 0));
      expect(setItem).toHaveBeenCalledWith(THEME_STORAGE_KEY, "light");
    } finally {
      process.off("unhandledRejection", onRejection);
      setItem.mockRestore();
    }
    expect(stored()).toBeNull();
    expect(reportFailure).not.toHaveBeenCalled();
    expect(rejections).toEqual([]);
  });

  it("decides nothing when the stored theme cannot be read", async () => {
    const { db: dbModule, theme } = await fresh();
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    theme.installStoredTheme();
    await dbModule.getDb();
    await expect(dbModule.databaseExistedBeforeOpen()).resolves.toBe(false);
    await new Promise((r) => setTimeout(r, 0));
    vi.mocked(Storage.prototype.getItem).mockRestore();
    expect(stored()).toBeNull();
    expect(shown()).toBe("dark");
    expect(reportFailure).not.toHaveBeenCalled();
  });
});
