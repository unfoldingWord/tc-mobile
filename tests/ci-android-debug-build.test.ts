import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import {
  blankGradleSwiftComments,
  region,
  stripYamlComments,
  uniqueIndexOf,
} from "./support";

/**
 * The PR-time Android debug build in `ci.yml` (after #2016).
 *
 * The job exists so a Java or resource error in a pull request shows at the
 * PR, not first at a staging promotion. It must never reach for the release
 * keystore: the `release-signing` environment and its four secrets are the
 * only control on the app's permanent Android identity (#1281), and a PR job
 * runs code from any branch. So this file pins, on the job's own text with
 * YAML comments stripped:
 *
 *   - it runs on pull requests only, with read-only contents permission;
 *   - it names no secret, no environment and none of the signing variables;
 *   - it builds `assembleDebug` and no release or bundle task;
 *   - it sets up JDK 21 (the same pinned setup-java as android-apk.yml),
 *     builds the web bundle in native mode (#923) and syncs it before
 *     Gradle runs.
 *
 * It also pins the half that lives in `android/app/build.gradle`: the
 * whenReady guard fails only for a `*Release` task, which is why a debug
 * build needs no signing variable. If that guard ever widens, this job would
 * start failing for want of secrets, and the fix is not to give it any.
 *
 * What this cannot show: that the build passes on the runner. That is the
 * job's own run on the PR.
 */

const read = (rel: string) => readFileSync(rel, "utf8");
const ci = stripYamlComments(read(".github/workflows/ci.yml"));

function job(): string {
  const from = uniqueIndexOf(ci, "\n  android-debug-build:\n");
  const next = ci.indexOf("\n  browser-smoke:\n", from + 1);
  return region(ci, { from, to: next });
}

function stepIndex(text: string, needle: string): number {
  return uniqueIndexOf(text, needle);
}

describe("the Android debug build job in ci.yml", () => {
  it("runs on pull requests only, on a hosted runner, with read-only contents and a time limit", () => {
    const j = job();
    expect(j).toContain("    name: Android Debug Build\n");
    expect(j).toContain("    if: github.event_name == 'pull_request'\n");
    // A GitHub-hosted image is ephemeral; a self-hosted runner could hold a
    // keystore or gradle.properties between jobs (George R1 on #2017).
    expect(j).toMatch(/\n {4}runs-on: ubuntu-24\.04\n/);
    expect(j).toMatch(/\n {4}timeout-minutes: 20\n/);
    // The whole permissions block, then no `write` anywhere in the job, in
    // any spelling (`write`, "write", a second key).
    expect(j).toMatch(/\n {4}permissions:\n {6}contents: read\n {4}steps:\n/);
    expect(j).not.toMatch(/write/);
  });

  it("does not keep the job token in the checkout", () => {
    const j = job();
    expect(j).toMatch(
      /uses: actions\/checkout@[0-9a-f]{40} *\n {8}with:\n {10}persist-credentials: false\n/
    );
  });

  it("names no secret, no environment and no signing variable", () => {
    const j = job();
    expect(j).not.toMatch(/secrets\./);
    expect(j).not.toMatch(/^\s*environment:/m);
    expect(j).not.toMatch(
      /ANDROID_KEYSTORE|ANDROID_STORE_PASSWORD|ANDROID_KEY_ALIAS|ANDROID_KEY_PASSWORD|release-signing/
    );
  });

  it("runs exactly one Gradle command, and it is the debug build", () => {
    const j = job();
    // An allowlist, not a denylist of Release task names (George R1 on
    // #2017): any other Gradle line, or a second task on this one, fails.
    const gradle = [...j.matchAll(/^.*gradlew.*$/gm)].map((m) => m[0].trim());
    expect(gradle).toEqual(["run: ./gradlew assembleDebug --no-daemon"]);
    expect(j).toContain("working-directory: android");
    expect(j).not.toMatch(/assemble\w*Release|bundle\w*Release|bundleDebug/);
  });

  it("sets up JDK 21 with the pin android-apk.yml uses", () => {
    const j = job();
    const lane = stripYamlComments(read(".github/workflows/android-apk.yml"));
    const pin = /uses: (actions\/setup-java@[0-9a-f]{40})/.exec(lane)?.[1];
    if (pin === undefined)
      throw new Error("android-apk.yml has no pinned setup-java");
    expect(j).toContain(`uses: ${pin}`);
    expect(j).toMatch(/distribution: temurin\n\s+java-version: "21"/);
  });

  it("installs, builds the web bundle and syncs it before Gradle, with the JDK set first", () => {
    const j = job();
    const java = stepIndex(j, "actions/setup-java@");
    const install = stepIndex(j, "run: npm ci");
    const web = stepIndex(j, "run: npm run build:native");
    const sync = stepIndex(j, "run: npx cap sync android");
    const gradle = stepIndex(j, "run: ./gradlew assembleDebug");
    expect(java).toBeLessThan(sync);
    expect(install).toBeLessThan(web);
    expect(web).toBeLessThan(sync);
    expect(sync).toBeLessThan(gradle);
  });
});

describe("why a debug build needs no signing variable (android/app/build.gradle)", () => {
  it("the whenReady guard fails only when a Release task is in the graph", () => {
    const gradle = blankGradleSwiftComments(read("android/app/build.gradle"));
    const at = uniqueIndexOf(gradle, "gradle.taskGraph.whenReady");
    const guard = region(gradle, {
      from: at,
      to: gradle.indexOf("\n}\n", at) + 2,
    });
    expect(guard).toContain(
      "taskGraph.allTasks.any { it.name ==~ /assemble.*Release|bundle.*Release/ }"
    );
    expect(guard).toContain("if (buildingRelease && !releaseSigningReady)");
  });
});
