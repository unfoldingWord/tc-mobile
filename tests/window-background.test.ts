import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  blankGradleSwiftComments,
  bodyAfter,
  cssRule,
  cssScope,
  declarationValue,
  stripCssComments,
  stripComments,
  stripHtmlComments,
} from "./support";

/**
 * #2015 — the window behind Android's system bars is painted in the app's
 * floor colour, by the app's own `WindowBackground` plugin.
 *
 * These are source pins: nothing here builds or runs the Android app. They
 * hold the four places that must agree:
 *
 *   - `colors.xml`'s two colours equal `--s-floor` in each theme, resolved
 *     through `2-semantic.css` to `1-primitives.css`, so a palette change
 *     cannot leave the bars on the old colour;
 *   - `styles.xml`'s two overlays point `android:windowBackground` at them;
 *   - the plugin maps "dark" and "light" to those overlays, under the name
 *     `hooks/system-bars.ts` registers;
 *   - `MainActivity` registers the plugin before `super.onCreate`.
 *
 * What the plugin does on a phone is #2015's device rows, not this file.
 */

const read = (rel: string) => readFileSync(rel, "utf8");
const RES = "android/app/src/main/res/values";
const JAVA = "android/app/src/main/java/org/unfoldingword/tcmobile";

function floorHex(theme: "dark" | "light"): string {
  const semantic = cssScope(
    stripCssComments(read("src/app/styles/2-semantic.css")),
    ["@layer semantic"]
  );
  const selector =
    theme === "dark" ? ':root[data-theme="dark"]' : ':root[data-theme="light"]';
  const ref = declarationValue(cssRule(semantic, selector), "--s-floor");
  const name = /^var\((--p-[a-z0-9-]+)\)$/.exec(ref)?.[1];
  if (name === undefined)
    throw new Error(`--s-floor is not a primitive: ${ref}`);
  const primitives = cssScope(
    stripCssComments(read("src/app/styles/1-primitives.css")),
    ["@layer primitives"]
  );
  const hex = declarationValue(cssRule(primitives, ":root"), name);
  expect(hex).toMatch(/^#[0-9a-fA-F]{6}$/);
  return hex.toUpperCase();
}

function androidColour(name: string): string {
  const xml = stripHtmlComments(read(`${RES}/colors.xml`));
  const matches = [
    ...xml.matchAll(
      new RegExp(`<color name="${name}">(#[0-9A-Fa-f]{6})</color>`, "g")
    ),
  ];
  expect(matches).toHaveLength(1);
  return matches[0]![1]!.toUpperCase();
}

function overlayBackground(style: string): string {
  const xml = stripHtmlComments(read(`${RES}/styles.xml`));
  const block = new RegExp(`<style name="${style}">([\\s\\S]*?)</style>`).exec(
    xml
  )?.[1];
  if (block === undefined) throw new Error(`no style ${style}`);
  const item =
    /<item name="android:windowBackground">@color\/([a-z_]+)<\/item>/.exec(
      block
    )?.[1];
  if (item === undefined)
    throw new Error(`${style} sets no windowBackground colour`);
  return item;
}

describe("the native window colours match the app's floor (#2015)", () => {
  it.each([
    ["dark", "TcWindowDark"],
    ["light", "TcWindowLight"],
  ] as const)("the %s theme's overlay paints --s-floor", (theme, style) => {
    expect(androidColour(overlayBackground(style))).toBe(floorHex(theme));
  });

  it("the two themes' floors differ, so the overlay choice matters", () => {
    expect(floorHex("dark")).not.toBe(floorHex("light"));
  });
});

describe("the plugin is wired as hooks/system-bars.ts calls it (#2015)", () => {
  const plugin = blankGradleSwiftComments(
    read(`${JAVA}/WindowBackgroundPlugin.java`)
  );

  it("is named as the JS side registers it", () => {
    expect(plugin).toContain('@CapacitorPlugin(name = "WindowBackground")');
    // The file holds no `//` or `/*` inside a string, so the string-blind
    // strip is safe here and a commented-out call cannot satisfy the match.
    const js = stripComments(read("src/hooks/system-bars.ts"));
    expect(js).toMatch(/registerPlugin<\w+>\(\s*"WindowBackground"\s*\)/);
  });

  it("maps each theme to its own overlay", () => {
    expect(plugin).toMatch(
      /"light"\.equals\(theme\)\)\s*\{\s*style = R\.style\.TcWindowLight;/
    );
    expect(plugin).toMatch(
      /"dark"\.equals\(theme\)\)\s*\{\s*style = R\.style\.TcWindowDark;/
    );
  });

  // George R1 Low on #2016: an exception on the main looper is an app crash,
  // and a call that never settles leaves the JS failure row unwritten.
  it("rejects instead of crashing when the activity is gone, the colour does not resolve, or a call throws", () => {
    const body = bodyAfter(plugin, "getBridge().executeOnMainThread(() ->");
    expect(body).toMatch(
      /if \(activity == null \|\| activity\.getWindow\(\) == null\) \{\s*call\.reject\(/
    );
    expect(body).toMatch(
      /if \(!resolved \|\| value\.type < TypedValue\.TYPE_FIRST_COLOR_INT \|\| value\.type > TypedValue\.TYPE_LAST_COLOR_INT\) \{\s*call\.reject\(/
    );
    expect(body).toMatch(
      /\} catch \(RuntimeException e\) \{\s*call\.reject\("[^"]+", e\);\s*\}/
    );
    const tryAt = body.indexOf("try {");
    expect(tryAt).toBeGreaterThan(-1);
    expect(body.indexOf("applyStyle(style, true)")).toBeGreaterThan(tryAt);
    expect(body.indexOf("call.resolve();")).toBeGreaterThan(tryAt);
  });

  it("applies the overlay to the activity theme and repaints the root view from it", () => {
    expect(plugin).toContain("activity.getTheme().applyStyle(style, true);");
    expect(plugin).toContain(
      "activity.getTheme().resolveAttribute(android.R.attr.windowBackground, value, true);"
    );
    expect(plugin).toContain(
      "activity.getWindow().getDecorView().setBackgroundColor(value.data);"
    );
  });

  it("is registered in MainActivity before super.onCreate builds the bridge", () => {
    const activity = blankGradleSwiftComments(
      read(`${JAVA}/MainActivity.java`)
    );
    const body = bodyAfter(
      activity,
      "public void onCreate(Bundle savedInstanceState)"
    );
    const register = body.indexOf(
      "registerPlugin(WindowBackgroundPlugin.class);"
    );
    const superCall = body.indexOf("super.onCreate(savedInstanceState);");
    expect(register).toBeGreaterThan(-1);
    expect(superCall).toBeGreaterThan(register);
  });
});
