import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";

/**
 * Every Android XML file the app ships must be well-formed XML (#2015, #2016).
 *
 * The source pins on these files (`tests/window-background.test.ts`) strip
 * comments before they read them, so a comment that breaks the XML itself
 * passed every Node test. Frank's round 3 on #2016 found one: `--s-floor`
 * inside a comment in `colors.xml`, where XML forbids `--`. Only the Android
 * Debug Build job (#2017) caught it, at `:app:mergeDebugResources`. This
 * parses each file whole, comments included, so that class fails here first.
 *
 * The list comes from git, so a new resource file is covered without an
 * edit here.
 */
const files = execFileSync(
  "git",
  [
    "ls-files",
    "android/app/src/main/AndroidManifest.xml",
    // `**/` matches nested folders under git's default and `:(glob)`
    // pathspec rules alike (George R4 on #2016), so GIT_GLOB_PATHSPECS
    // cannot empty this list; the toContain cases below would catch that.
    "android/app/src/main/res/**/*.xml",
  ],
  { encoding: "utf8" }
)
  .split("\n")
  .filter(Boolean);

function parseError(xml: string): string | null {
  const { window } = new JSDOM("");
  const parser = new window.DOMParser();
  const doc = parser.parseFromString(xml, "text/xml");
  const error = doc.getElementsByTagName("parsererror")[0];
  return error ? (error.textContent ?? "parsererror") : null;
}

describe("Android XML is well-formed (#2016)", () => {
  it("finds the files it checks", () => {
    expect(files).toContain("android/app/src/main/res/values/colors.xml");
    expect(files).toContain("android/app/src/main/res/values/styles.xml");
    expect(files).toContain("android/app/src/main/AndroidManifest.xml");
  });

  it("rejects a comment holding a double hyphen, as aapt2 does", () => {
    expect(
      parseError("<resources><!-- the --s-floor token --></resources>")
    ).not.toBeNull();
    expect(
      parseError("<resources><!-- the s-floor token --></resources>")
    ).toBeNull();
  });

  for (const file of files) {
    it(`${file} parses`, () => {
      expect(parseError(readFileSync(file, "utf8")), file).toBeNull();
    });
  }
});
