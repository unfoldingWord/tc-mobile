// @vitest-environment jsdom
import { act, createElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { THEME_STORAGE_KEY } from "@/lib/theme";

/**
 * #1973 — the phone's system bars follow the app's theme inside the native
 * shell, and nothing happens on the web.
 *
 * `@capacitor/core` is mocked at the seam `hooks/system-bars.ts` reads: the
 * platform probe and the core `SystemBars` plugin. The expected styles are
 * written as the plugin's wire strings ("LIGHT", "DARK") rather than through
 * the enum, so a swapped mapping fails here instead of agreeing with itself.
 *
 * What this cannot show: the native side. That `"LIGHT"` makes Android draw
 * dark icons is read from the plugin's Java source, and is for a phone to
 * confirm (#1973's device row).
 *
 * #2015 adds the app's own `WindowBackground` plugin, mocked at the same seam
 * through `registerPlugin`. That it repaints the window behind the bars is
 * read from `WindowBackgroundPlugin.java`, and is for a phone to confirm
 * (#2015's device rows).
 */

const native = vi.hoisted(() => ({
  isNative: true,
  platform: "android",
  throwFrom: null as "isNativePlatform" | "getPlatform" | null,
  setStyle: vi.fn<(options: { style: string }) => Promise<void>>(),
  setBackground: vi.fn<(options: { theme: string }) => Promise<void>>(),
}));
vi.mock("@capacitor/core", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@capacitor/core")>();
  return {
    ...actual,
    Capacitor: {
      ...actual.Capacitor,
      isNativePlatform: () => {
        if (native.throwFrom === "isNativePlatform") throw new Error("probe");
        return native.isNative;
      },
      getPlatform: () => {
        if (native.throwFrom === "getPlatform") throw new Error("probe");
        return native.platform;
      },
    },
    SystemBars: { setStyle: native.setStyle },
    registerPlugin: (name: string) => {
      if (name !== "WindowBackground") {
        throw new Error(`unexpected plugin ${name}`);
      }
      return { set: native.setBackground };
    },
  };
});

const reportFailure = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/report-failure", () => ({ reportFailure }));

type BarsModule = typeof import("@/hooks/system-bars");
type ThemeModule = typeof import("@/hooks/use-theme");

async function freshBars(): Promise<BarsModule> {
  vi.resetModules();
  return import("@/hooks/system-bars");
}

async function freshTheme(): Promise<ThemeModule> {
  vi.resetModules();
  return import("@/hooks/use-theme");
}

const styles = () => native.setStyle.mock.calls.map(([o]) => o.style);
const backgrounds = () => native.setBackground.mock.calls.map(([o]) => o.theme);
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

let root: Root;
beforeEach(() => {
  native.isNative = true;
  native.platform = "android";
  native.throwFrom = null;
  native.setStyle.mockReset();
  native.setStyle.mockResolvedValue(undefined);
  native.setBackground.mockReset();
  native.setBackground.mockResolvedValue(undefined);
  reportFailure.mockClear();
  window.localStorage.clear();
  document.documentElement.removeAttribute("data-theme");
  document.body.innerHTML = "<div id='root'></div>";
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(document.getElementById("root")!);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

describe("applySystemBarsStyle (#1973)", () => {
  it("asks for dark icons (LIGHT) on the light theme and light icons (DARK) on the dark theme", async () => {
    const bars = await freshBars();
    bars.applySystemBarsStyle("light");
    bars.applySystemBarsStyle("dark");
    expect(native.setStyle.mock.calls).toEqual([
      [{ style: "LIGHT" }],
      [{ style: "DARK" }],
    ]);
  });

  it("does nothing outside the native shell", async () => {
    native.isNative = false;
    native.platform = "web";
    const bars = await freshBars();
    bars.applySystemBarsStyle("light");
    expect(native.setStyle).not.toHaveBeenCalled();
    expect(native.setBackground).not.toHaveBeenCalled();
  });

  it("reports a rejected call once per page, under system-bars-style", async () => {
    native.setStyle.mockRejectedValue(new Error("unimplemented"));
    const bars = await freshBars();
    bars.applySystemBarsStyle("light");
    bars.applySystemBarsStyle("dark");
    await flush();
    expect(native.setStyle).toHaveBeenCalledTimes(2);
    expect(reportFailure).toHaveBeenCalledTimes(1);
    expect(reportFailure.mock.calls[0]?.[1]).toBe("system-bars-style");
  });

  it("reports a synchronous throw instead of letting it escape", async () => {
    native.setStyle.mockImplementation(() => {
      throw new Error("bridge gone");
    });
    const bars = await freshBars();
    expect(() => bars.applySystemBarsStyle("light")).not.toThrow();
    expect(reportFailure).toHaveBeenCalledTimes(1);
    expect(reportFailure.mock.calls[0]?.[1]).toBe("system-bars-style");
  });
});

/**
 * #1971 (George on #1977): the platform probes ran outside the `try`, so a
 * throw from either one escaped `applySystemBarsStyle`, and with it
 * `installStoredTheme`, before React renders, over a cosmetic call.
 */
describe("a throwing platform probe stays inside (#1971)", () => {
  it("reports a throw from isNativePlatform and touches no bar", async () => {
    native.throwFrom = "isNativePlatform";
    const bars = await freshBars();
    expect(() => bars.applySystemBarsStyle("light")).not.toThrow();
    expect(native.setStyle).not.toHaveBeenCalled();
    expect(native.setBackground).not.toHaveBeenCalled();
    expect(reportFailure).toHaveBeenCalledTimes(1);
    expect(reportFailure.mock.calls[0]?.[1]).toBe("system-bars-style");
  });

  it("still styles the bars when only getPlatform throws, and reports it", async () => {
    native.throwFrom = "getPlatform";
    const bars = await freshBars();
    expect(() => bars.applySystemBarsStyle("light")).not.toThrow();
    expect(styles()).toEqual(["LIGHT"]);
    expect(native.setBackground).not.toHaveBeenCalled();
    expect(reportFailure).toHaveBeenCalledTimes(1);
    expect(reportFailure.mock.calls[0]?.[1]).toBe("system-bars-style");
  });

  it("lets installStoredTheme finish when the probe throws", async () => {
    native.throwFrom = "isNativePlatform";
    window.localStorage.setItem(THEME_STORAGE_KEY, "light");
    const theme = await freshTheme();
    expect(() => theme.installStoredTheme()).not.toThrow();
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
  });
});

describe("the theme drives the system bars (#1973)", () => {
  it("styles the bars from the stored theme at install", async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "light");
    const theme = await freshTheme();
    theme.installStoredTheme();
    expect(styles()).toEqual(["LIGHT"]);
  });

  it("restyles the bars on every runtime toggle", async () => {
    const theme = await freshTheme();
    let toggle: (() => void) | null = null;
    function Probe() {
      const api = theme.useTheme();
      useEffect(() => {
        toggle = api.toggle;
      });
      return null;
    }
    await act(async () => root.render(createElement(Probe)));
    expect(styles()).toEqual(["DARK"]);
    await act(async () => toggle!());
    await act(async () => toggle!());
    expect(styles()).toEqual(["DARK", "LIGHT", "DARK"]);
  });
});

describe("the window behind the bars follows the app theme on Android (#2015)", () => {
  it("paints the window for each theme on Android", async () => {
    const bars = await freshBars();
    bars.applySystemBarsStyle("dark");
    bars.applySystemBarsStyle("light");
    expect(native.setBackground.mock.calls).toEqual([
      [{ theme: "dark" }],
      [{ theme: "light" }],
    ]);
  });

  it("is not called on iOS, which has no implementation", async () => {
    native.platform = "ios";
    const bars = await freshBars();
    bars.applySystemBarsStyle("dark");
    expect(native.setStyle).toHaveBeenCalledTimes(1);
    expect(native.setBackground).not.toHaveBeenCalled();
  });

  it("still paints the window when the icon style call throws", async () => {
    native.setStyle.mockImplementation(() => {
      throw new Error("bridge gone");
    });
    const bars = await freshBars();
    bars.applySystemBarsStyle("dark");
    expect(backgrounds()).toEqual(["dark"]);
  });

  it("reports a rejected paint under system-bars-style, once per page with the style row", async () => {
    native.setBackground.mockRejectedValue(new Error("not implemented"));
    native.setStyle.mockRejectedValue(new Error("unimplemented"));
    const bars = await freshBars();
    bars.applySystemBarsStyle("dark");
    bars.applySystemBarsStyle("light");
    await flush();
    expect(native.setBackground).toHaveBeenCalledTimes(2);
    expect(reportFailure).toHaveBeenCalledTimes(1);
    expect(reportFailure.mock.calls[0]?.[1]).toBe("system-bars-style");
  });

  it("reports a synchronous throw from the paint instead of letting it escape", async () => {
    native.setBackground.mockImplementation(() => {
      throw new Error("plugin missing");
    });
    const bars = await freshBars();
    expect(() => bars.applySystemBarsStyle("dark")).not.toThrow();
    expect(reportFailure).toHaveBeenCalledTimes(1);
    expect(reportFailure.mock.calls[0]?.[1]).toBe("system-bars-style");
  });

  it("repaints the window from the stored theme and on every runtime toggle", async () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, "light");
    const theme = await freshTheme();
    theme.installStoredTheme();
    expect(backgrounds()).toEqual(["light"]);
    let toggle: (() => void) | null = null;
    function Probe() {
      const api = theme.useTheme();
      useEffect(() => {
        toggle = api.toggle;
      });
      return null;
    }
    await act(async () => root.render(createElement(Probe)));
    await act(async () => toggle!());
    expect(backgrounds().at(-1)).toBe("dark");
  });
});
