import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { stripYamlComments } from "./support";

/**
 * #2054: the pre-push hook runs the test suite with a capped worker count.
 *
 * With vitest's default (one worker per CPU, less one), the hook's own run
 * drove the machine hard enough that tests near the 5 s timeout missed it, and
 * pushes failed with no assertion failing. The cap is for the hook only: CI's
 * `npm test` and `verify` keep vitest's defaults, so nothing here changes what
 * CI runs.
 *
 * This reads the two files. Whether the cap keeps a given machine clean is the
 * measurement on #2054, not this file.
 */

const scripts = (
  JSON.parse(readFileSync("package.json", "utf8")) as {
    scripts: Record<string, string>;
  }
).scripts;

// Shell `#` comments follow the same rule YAML's do: start of line, or after
// a space. No line of the hook quotes a `#`.
const hookLines = stripYamlComments(readFileSync(".husky/pre-push", "utf8"))
  .split("\n")
  .map((line) => line.trim())
  .filter(Boolean);

describe("#2054: the pre-push hook caps vitest's workers", () => {
  it("runs the capped test script, not the plain one", () => {
    expect(hookLines).toContain("npm run test:prepush");
    expect(hookLines).not.toContain("npm run test");
    expect(hookLines).not.toContain("npm test");
  });

  it("caps the workers in that script and in no other", () => {
    expect(scripts["test:prepush"]).toBe("vitest run --maxWorkers=6");
    expect(scripts["test"]).toBe("vitest run");
    const capped = Object.entries(scripts)
      .filter(([, command]) => command.includes("--maxWorkers"))
      .map(([name]) => name);
    expect(capped).toEqual(["test:prepush"]);
  });

  it("keeps the hook's other steps", () => {
    expect(hookLines).toEqual([
      "npm run check:prepush",
      "npm run test:prepush",
      "npm run build",
      "npm run test:dist",
    ]);
  });
});
