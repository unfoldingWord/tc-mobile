import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Vitest and the `@vitest/*` packages released with it move in lockstep
 * (#1954). They pin each other by exact version: `@vitest/coverage-v8` 5.1.0
 * peers on `vitest` 5.1.0, and `vitest` depends on `@vitest/mocker` 5.1.0.
 * #1951 left `vitest` on a range while `@vitest/coverage-v8` was exact, and
 * #1961 pinned it by hand. This makes the next drift fail here, at the bump,
 * instead of in a coverage run.
 *
 * Two checks:
 * - `package.json`: every direct `vitest` / `@vitest/*` devDependency is an
 *   exact version, and they are all the same version.
 * - `package-lock.json`: every exact-version edge from any installed package
 *   to `vitest` or a `@vitest/*` package resolves to that version. The
 *   lockstep set is read from those edges, not listed here, so the
 *   independently versioned helpers (`@vitest/istanbul-lib-*`, depended on by
 *   range) are outside it without being named.
 *
 * It reads the two files only. It doesn't run npm, so an install that
 * disagrees with the lockfile isn't seen; `npm ci` refuses that state itself.
 */

type Manifest = { devDependencies?: Record<string, string> };
type LockEntry = {
  version?: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
};
type Lock = { packages: Record<string, LockEntry> };

const ROOT = path.resolve(import.meta.dirname, "..");
const readJson = <T>(file: string): T =>
  JSON.parse(readFileSync(path.join(ROOT, file), "utf8")) as T;

const isFamily = (name: string) =>
  name === "vitest" || name.startsWith("@vitest/");
const EXACT = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

/** The direct pins: name -> spec. */
function directPins(manifest: Manifest): [string, string][] {
  return Object.entries(manifest.devDependencies ?? {}).filter(([n]) =>
    isFamily(n)
  );
}

/** Problems with the direct pins, as sentences; empty when they agree. */
function pinProblems(manifest: Manifest): string[] {
  const pins = directPins(manifest);
  const out = pins
    .filter(([, spec]) => !EXACT.test(spec))
    .map(([n, spec]) => `${n} is "${spec}", not an exact version`);
  const versions = new Set(pins.map(([, spec]) => spec));
  if (versions.size > 1) {
    out.push(`direct pins differ: ${pins.map((p) => p.join("@")).join(", ")}`);
  }
  return out;
}

/**
 * The lockfile key `to` resolves to when required from the package at `from`,
 * the way Node looks it up: `from`'s own `node_modules` first, then each
 * enclosing package's, then the root's. So a nested copy at another version is
 * the one checked, not the root copy (Frank, round 1 on #2036).
 */
function resolveFrom(lock: Lock, from: string, to: string): string | null {
  let dir = from;
  for (;;) {
    const key = dir ? `${dir}/node_modules/${to}` : `node_modules/${to}`;
    if (lock.packages[key]) return key;
    if (!dir) return null;
    const up = dir.lastIndexOf("/node_modules/");
    dir = up >= 0 ? dir.slice(0, up) : "";
  }
}

/**
 * Every exact edge into the family: [from, to, wanted, installed, required].
 * `dependencies` and `devDependencies` (the root's direct pins live there)
 * are required; a `peerDependencies` edge may be absent, since vitest names
 * peers such as `@vitest/ui` that this repo doesn't install, and so may an
 * `optionalDependencies` edge, which npm skips when it can't install it. An
 * absent peer or optional edge passes; one installed at another version is
 * still red (#1954).
 */
function familyEdges(
  lock: Lock
): [string, string, string, string | null, boolean][] {
  const out: [string, string, string, string | null, boolean][] = [];
  for (const [from, entry] of Object.entries(lock.packages)) {
    const groups: [Record<string, string> | undefined, boolean][] = [
      [entry.peerDependencies, false],
      [entry.optionalDependencies, false],
      [entry.devDependencies, true],
      [entry.dependencies, true],
    ];
    for (const [edges, required] of groups) {
      for (const [to, wanted] of Object.entries(edges ?? {})) {
        if (!isFamily(to) || !EXACT.test(wanted)) continue;
        const key = resolveFrom(lock, from, to);
        const installed = key ? (lock.packages[key]?.version ?? null) : null;
        out.push([from || "(root)", to, wanted, installed, required]);
      }
    }
  }
  return out;
}

/** Exact edges whose target is installed at another version, or missing. */
function lockProblems(lock: Lock): string[] {
  const out: string[] = [];
  for (const [from, to, wanted, installed, required] of familyEdges(lock)) {
    if (installed === null) {
      if (required) out.push(`${from} needs ${to}@${wanted}, not installed`);
    } else if (installed !== wanted) {
      out.push(`${from} wants ${to}@${wanted}, installed ${installed}`);
    }
  }
  return out;
}

const manifest = readJson<Manifest>("package.json");
const lock = readJson<Lock>("package-lock.json");

describe("vitest and its @vitest/* packages stay in lockstep (#1954)", () => {
  it("finds the pins and edges it checks", () => {
    // Floors: a reader that matched nothing would pass both checks below.
    expect(directPins(manifest).map(([n]) => n)).toContain("vitest");
    expect(directPins(manifest).length).toBeGreaterThanOrEqual(2);
    const checked = familyEdges(lock).filter(([, , , i]) => i !== null);
    // The root's own pins are among them, not only package-to-package edges.
    expect(checked.some(([from]) => from === "(root)")).toBe(true);
    expect(checked.length).toBeGreaterThanOrEqual(2);
  });

  it("package.json pins vitest and every @vitest/* to one exact version", () => {
    expect(pinProblems(manifest)).toEqual([]);
  });

  it("package-lock.json installs what every exact edge asks for", () => {
    expect(lockProblems(lock)).toEqual([]);
  });

  it("goes red on #1951's shape: vitest on a range, coverage exact", () => {
    expect(
      pinProblems({
        devDependencies: {
          "@vitest/coverage-v8": "5.1.0",
          vitest: "^5.1.0",
        },
      })
    ).toEqual([
      'vitest is "^5.1.0", not an exact version',
      "direct pins differ: @vitest/coverage-v8@5.1.0, vitest@^5.1.0",
    ]);
  });

  it("goes red when one package moves without the other", () => {
    const moved: Lock = {
      packages: {
        "node_modules/vitest": {
          version: "5.1.2",
          dependencies: { "@vitest/mocker": "5.1.2" },
        },
        "node_modules/@vitest/mocker": { version: "5.1.2" },
        "node_modules/@vitest/coverage-v8": {
          version: "5.1.0",
          peerDependencies: { vitest: "5.1.0" },
        },
      },
    };
    expect(lockProblems(moved)).toEqual([
      "node_modules/@vitest/coverage-v8 wants vitest@5.1.0, installed 5.1.2",
    ]);
  });

  it("checks a nested copy against the edge that resolves to it", () => {
    // Frank's round-1 shape: the root copy is newer, but the dependent has
    // its own nested copy at the version it asks for, which is what Node
    // loads for it. That is a valid layout and must pass.
    const nested: Lock = {
      packages: {
        "node_modules/vitest": { version: "5.1.2" },
        "node_modules/some-plugin": {
          version: "1.0.0",
          peerDependencies: { vitest: "5.1.0" },
        },
        "node_modules/some-plugin/node_modules/vitest": { version: "5.1.0" },
      },
    };
    expect(lockProblems(nested)).toEqual([]);
  });

  it("goes red when the copy an edge resolves to is the wrong version", () => {
    const wrong: Lock = {
      packages: {
        "node_modules/vitest": { version: "5.1.0" },
        "node_modules/some-plugin": {
          version: "1.0.0",
          peerDependencies: { vitest: "5.1.0" },
        },
        "node_modules/some-plugin/node_modules/vitest": { version: "5.1.2" },
        "node_modules/a/node_modules/b": {
          version: "1.0.0",
          dependencies: { "@vitest/spy": "5.1.0" },
        },
        "node_modules/a/node_modules/@vitest/spy": { version: "5.1.1" },
      },
    };
    expect(lockProblems(wrong)).toEqual([
      "node_modules/some-plugin wants vitest@5.1.0, installed 5.1.2",
      "node_modules/a/node_modules/b wants @vitest/spy@5.1.0, installed 5.1.1",
    ]);
  });

  it("goes red when a root pin or a required dependency is not what is installed", () => {
    const broken: Lock = {
      packages: {
        "": { devDependencies: { vitest: "5.1.2" } },
        "node_modules/vitest": {
          version: "5.1.0",
          dependencies: { "@vitest/mocker": "5.1.0" },
        },
      },
    };
    expect(lockProblems(broken)).toEqual([
      "(root) wants vitest@5.1.2, installed 5.1.0",
      "node_modules/vitest needs @vitest/mocker@5.1.0, not installed",
    ]);
  });

  it("passes a valid nested install the root copy disagrees with", () => {
    const nested: Lock = {
      packages: {
        "node_modules/@vitest/coverage-v8": {
          version: "5.1.0",
          peerDependencies: { vitest: "5.1.0" },
        },
        "node_modules/@vitest/coverage-v8/node_modules/vitest": {
          version: "5.1.0",
        },
        "node_modules/vitest": { version: "5.1.2" },
      },
    };
    expect(lockProblems(nested)).toEqual([]);
  });

  it("goes red on the copy an edge resolves to, an ancestor's first", () => {
    const shadowed: Lock = {
      packages: {
        "node_modules/a/node_modules/b": { dependencies: { vitest: "5.1.0" } },
        "node_modules/a/node_modules/vitest": { version: "5.1.1" },
        "node_modules/vitest": { version: "5.1.0" },
      },
    };
    expect(lockProblems(shadowed)).toEqual([
      "node_modules/a/node_modules/b wants vitest@5.1.0, installed 5.1.1",
    ]);
  });

  it("ignores range edges and peers that are not installed", () => {
    const ok: Lock = {
      packages: {
        "node_modules/vitest": {
          version: "5.1.0",
          peerDependencies: { "@vitest/ui": "5.0.0" },
        },
        "node_modules/@vitest/coverage-v8": {
          version: "5.1.0",
          dependencies: { "@vitest/istanbul-lib-report": "^2.1.0" },
        },
        "node_modules/@vitest/istanbul-lib-report": { version: "2.1.1" },
      },
    };
    expect(lockProblems(ok)).toEqual([]);
  });

  it("lets an optional edge be absent, but not installed at another version", () => {
    const absent: Lock = {
      packages: {
        "node_modules/vitest": {
          version: "5.1.0",
          optionalDependencies: { "@vitest/browser": "5.1.0" },
        },
      },
    };
    expect(lockProblems(absent)).toEqual([]);

    const skewed: Lock = {
      packages: {
        "node_modules/vitest": {
          version: "5.1.0",
          optionalDependencies: { "@vitest/browser": "5.1.0" },
        },
        "node_modules/@vitest/browser": { version: "5.0.9" },
      },
    };
    expect(lockProblems(skewed)).toEqual([
      "node_modules/vitest wants @vitest/browser@5.1.0, installed 5.0.9",
    ]);
  });
});
