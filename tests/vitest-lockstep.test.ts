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
  peerDependencies?: Record<string, string>;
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
 * The version `to` resolves to from the package at `from`, the way Node
 * looks it up: `from`'s own `node_modules` first, then each ancestor's, then
 * the root's. Null when no copy is installed on that path.
 */
function resolvedVersion(lock: Lock, from: string, to: string): string | null {
  for (let dir = from; ; ) {
    const hit = lock.packages[`${dir ? `${dir}/` : ""}node_modules/${to}`];
    if (hit) return hit.version ?? null;
    if (!dir) return null;
    const cut = dir.lastIndexOf("/node_modules/");
    dir = cut === -1 ? "" : dir.slice(0, cut);
  }
}

/** Every exact edge into the family: [from, to, wanted, installed]. */
function familyEdges(lock: Lock): [string, string, string, string | null][] {
  const out: [string, string, string, string | null][] = [];
  for (const [from, entry] of Object.entries(lock.packages)) {
    const edges = { ...entry.peerDependencies, ...entry.dependencies };
    for (const [to, wanted] of Object.entries(edges)) {
      if (!isFamily(to) || !EXACT.test(wanted)) continue;
      const installed = resolvedVersion(lock, from, to);
      out.push([from || "(root)", to, wanted, installed]);
    }
  }
  return out;
}

/** Exact edges whose target is installed at another version. */
function lockProblems(lock: Lock): string[] {
  return familyEdges(lock)
    .filter(([, , wanted, installed]) => installed && installed !== wanted)
    .map(
      ([from, to, wanted, installed]) =>
        `${from} wants ${to}@${wanted}, installed ${installed}`
    );
}

const manifest = readJson<Manifest>("package.json");
const lock = readJson<Lock>("package-lock.json");

describe("vitest and its @vitest/* packages stay in lockstep (#1954)", () => {
  it("finds the pins and edges it checks", () => {
    // Floors: a reader that matched nothing would pass both checks below.
    expect(directPins(manifest).map(([n]) => n)).toContain("vitest");
    expect(directPins(manifest).length).toBeGreaterThanOrEqual(2);
    const checked = familyEdges(lock).filter(([, , , i]) => i !== null);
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
});
