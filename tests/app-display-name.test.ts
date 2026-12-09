import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  blankGradleSwiftComments,
  stripComments,
  stripHtmlComments,
} from "./support";

// #1998: the name the operating system shows under the installed app's icon.
// Source-reading pins only; nothing here has been seen on a device.

const NAME = "translationCore Mobile";
const read = (p: string) =>
  readFileSync(path.resolve(__dirname, "..", p), "utf8");

describe("installed app display name (#1998)", () => {
  it("Android release and Diagnostic launcher labels", () => {
    const gradle = blankGradleSwiftComments(read("android/app/build.gradle"));
    expect(gradle).toContain(
      `tcAppLabel: diagnosticBuild ? "${NAME} Diagnostic" : "${NAME}"`
    );
  });

  it("keeps the Android application id", () => {
    const gradle = blankGradleSwiftComments(read("android/app/build.gradle"));
    expect(gradle).toMatch(/applicationId\s+"org\.unfoldingword\.tcmobile"/);
  });

  it("iOS CFBundleDisplayName", () => {
    expect(stripHtmlComments(read("ios/App/App/Info.plist"))).toMatch(
      new RegExp(`<key>CFBundleDisplayName</key>\\s*<string>${NAME}</string>`)
    );
  });

  it("Capacitor appName and appId", () => {
    const config = stripComments(read("capacitor.config.ts"));
    expect(config).toContain(`appName: "${NAME}"`);
    expect(config).toContain('appId: "org.unfoldingword.tcmobile"');
  });

  it("PWA manifest short_name and name", () => {
    const vite = stripComments(read("vite.config.ts"));
    expect(vite).toContain(`short_name: "${NAME}"`);
    // \b: short_name's own text must not satisfy the name pin.
    expect(vite).toMatch(new RegExp(`\\bname: "${NAME}"`));
  });
});
