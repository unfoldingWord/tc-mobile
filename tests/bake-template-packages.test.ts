import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { contentAttribution } from "../src/components/licenses";

import { describe, expect, it } from "vitest";

/**
 * The build step that bakes published template packages into the app (#1450
 * plan tasks 5–6, R6; a child of #1451). Every case runs the script the way a
 * build does, as `node scripts/bake-template-packages.mjs`, through its entry
 * path and its defaults, never through an exported function alone (AGENTS.md
 * "A gate is tested in both states"). Each refusal has a passing twin, so the
 * gate is shown to stay green on the states it must allow.
 *
 * The environment is built from nothing but PATH, so an opt-in flag or a CI
 * branch variable in the shell running the suite cannot leak into a case.
 */

const ROOT = path.resolve(import.meta.dirname, "..");
const SCRIPT = path.join(ROOT, "scripts", "bake-template-packages.mjs");
const FLAG = "TC_BAKE_PROVISIONAL_TEMPLATES";
const LOCAL_BRANCH = "TC_BAKE_BRANCH";
/** Opted in, on a branch a developer names locally: provisional bakes. */
const OPTED_IN = { [FLAG]: "1", [LOCAL_BRANCH]: "develop" };
const TITUS_FIXTURE = path.join(
  ROOT,
  "tests",
  "fixtures",
  "templates",
  "bible-passages-TIT.json"
);
const TITUS_SHA =
  "4509c28951531b41e16b7c9ae08e523b050ab26e2570cc0e952eabc3d78feeb6";
const TITUS_COMMIT = "ce92d4a1ffd6377cb5636c28c6b92328da5ed2b4";

function bake(args: string[] = [], env: Record<string, string> = {}) {
  if (!existsSync(SCRIPT)) {
    throw new Error(`the bake step does not exist yet: ${SCRIPT}`);
  }
  const run = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd: ROOT,
    env: { PATH: process.env.PATH ?? "", ...env },
    encoding: "utf8",
  });
  return { status: run.status, out: run.stdout, err: run.stderr };
}

const sha256 = (bytes: string | Buffer) =>
  createHash("sha256").update(bytes).digest("hex");

const titus = () =>
  JSON.parse(readFileSync(TITUS_FIXTURE, "utf8")) as Record<string, unknown> & {
    source: { url: string; revision: string };
  };

interface Entry {
  id: string;
  source: string;
  revision: string;
  path?: string;
  asset?: string;
  file: string;
  sha256: string;
  provisional: boolean;
  titles?: { path?: string; asset?: string; file: string; sha256: string }[];
}

/** A manifest in a fresh directory, with each file written beside it. */
function workspace(
  entries: Entry[],
  files: Record<string, string>
): { manifest: string } {
  const dir = mkdtempSync(path.join(tmpdir(), "bake-templates-"));
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  const manifest = path.join(dir, "manifest.json");
  writeFileSync(manifest, JSON.stringify({ packages: entries }, null, 2));
  return { manifest };
}

/** Titus as a package entry, with the bytes it is given and their real hash. */
function titusEntry(text: string, over: Partial<Entry> = {}): Entry {
  return {
    id: "bible-passages:TIT",
    source: "https://github.com/unfoldingWord/bible-passages",
    revision: TITUS_COMMIT,
    path: "dist/tc-mobile/TIT.json",
    file: "TIT.json",
    sha256: sha256(text),
    provisional: true,
    ...over,
  };
}

/** Titus as if released at `tag`: its revision and version both set. */
function releasedTitus(tag: string, revision = tag, version = tag.slice(1)) {
  const pkg = titus();
  return JSON.stringify({
    ...pkg,
    version,
    source: { ...pkg.source, revision },
  });
}

// The 66 books in canonical order, the order the Template Library lists them.
const CANON = [
  "GEN",
  "EXO",
  "LEV",
  "NUM",
  "DEU",
  "JOS",
  "JDG",
  "RUT",
  "1SA",
  "2SA",
  "1KI",
  "2KI",
  "1CH",
  "2CH",
  "EZR",
  "NEH",
  "EST",
  "JOB",
  "PSA",
  "PRO",
  "ECC",
  "SNG",
  "ISA",
  "JER",
  "LAM",
  "EZK",
  "DAN",
  "HOS",
  "JOL",
  "AMO",
  "OBA",
  "JON",
  "MIC",
  "NAM",
  "HAB",
  "ZEP",
  "HAG",
  "ZEC",
  "MAL",
  "MAT",
  "MRK",
  "LUK",
  "JHN",
  "ACT",
  "ROM",
  "1CO",
  "2CO",
  "GAL",
  "EPH",
  "PHP",
  "COL",
  "1TH",
  "2TH",
  "1TI",
  "2TI",
  "TIT",
  "PHM",
  "HEB",
  "JAS",
  "1PE",
  "2PE",
  "1JN",
  "2JN",
  "3JN",
  "JUD",
  "REV",
];

describe("the pinned manifest, at the script's default path (#1797)", () => {
  const manifest = () =>
    JSON.parse(
      readFileSync(path.join(ROOT, "templates", "manifest.json"), "utf8")
    ) as { packages: Entry[] };
  const BAKED = /^baked bible-passages:([1-3A-Z]{3}) 0\.1\.0, 1 title table$/gm;

  it("bakes all 66 released books, each with its English titles, with nothing set", () => {
    const run = bake();
    expect(run.err).toBe("");
    expect(run.status).toBe(0);
    expect([...run.out.matchAll(BAKED)]).toHaveLength(66);
    expect(run.out).not.toMatch(/^left out /m);
  });

  it("bakes the same 66 on a production build of main", () => {
    const run = bake([], { WORKERS_CI_BRANCH: "main" });
    expect(run.status).toBe(0);
    expect([...run.out.matchAll(BAKED)]).toHaveLength(66);
  });

  it("pins every entry to a v0.1.0 release asset, none provisional, in canonical order", () => {
    const { packages } = manifest();
    expect(packages.map((p) => p.id.replace("bible-passages:", ""))).toEqual(
      CANON
    );
    for (const p of packages) {
      const book = p.id.replace("bible-passages:", "");
      expect(p).toMatchObject({
        revision: "v0.1.0",
        asset: `${book}.json`,
        file: `bible-passages/${book}.json`,
        sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
        provisional: false,
      });
      expect(p.path).toBeUndefined();
      expect(p.titles).toEqual([
        expect.objectContaining({
          asset: `titles.en.${book}.json`,
          file: `bible-passages/titles/en/${book}.json`,
          sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
        }),
      ]);
      // The package inside the file is the book its entry names.
      const pkg = JSON.parse(
        readFileSync(path.join(ROOT, "templates", p.file), "utf8")
      ) as { id: string; bookCode: string };
      expect(pkg.id, p.id).toBe(p.id);
      expect(pkg.bookCode, p.id).toBe(book);
    }
  });

  it("credits what every baked package names, in About & licenses", () => {
    const credit = contentAttribution.find(
      (c) => c.what === "Bible Passages templates"
    );
    expect(credit).toMatchObject({ license: "CC BY-SA 4.0" });
    for (const p of manifest().packages) {
      const pkg = JSON.parse(
        readFileSync(path.join(ROOT, "templates", p.file), "utf8")
      ) as { dataLicence: string; attribution: string };
      expect(pkg.dataLicence, p.id).toBe("CC-BY-SA-4.0");
      // The sources the package names are the ones the credit names.
      expect(pkg.attribution, p.id).toContain(
        "Berean Standard Bible (BSB), section headings, public domain"
      );
      expect(pkg.attribution, p.id).toContain(
        "unfoldingWord versification, CC BY-SA 4.0"
      );
      expect(pkg.attribution, p.id).toContain(
        "unfoldingWord chunk divisions, CC BY-SA 4.0"
      );
    }
    expect(credit!.holder).toContain("Berean Standard Bible, public domain");
    expect(credit!.holder).toContain("versification and chunk divisions");
  });

  it("holds the #1791 Titus but for its release stamp, so the Titus counts still hold", () => {
    const entry = manifest().packages.find(
      (p) => p.id === "bible-passages:TIT"
    );
    const released = JSON.parse(
      readFileSync(path.join(ROOT, "templates", entry!.file), "utf8")
    ) as ReturnType<typeof titus>;
    expect(released.version).toBe("0.1.0");
    expect(released.source.revision).toBe("v0.1.0");
    // Only the two stamp fields are put back; `source.url` and the rest are
    // compared as shipped.
    const fixture = titus();
    expect({
      ...released,
      version: fixture.version,
      source: { ...released.source, revision: fixture.source.revision },
    }).toEqual(fixture);
  });
});

// The guard is about provisional entries, and the shipped manifest holds none
// since the 66 released books replaced the provisional Titus (#1797). So these
// cases run on a manifest of their own: the #1791 Titus, provisional.
function provisionalTitus(): string {
  const text = readFileSync(TITUS_FIXTURE, "utf8");
  return workspace([titusEntry(text)], { "TIT.json": text }).manifest;
}

describe("the production guard: provisional bakes only on a named non-main branch", () => {
  for (const branchVar of ["WORKERS_CI_BRANCH", "GITHUB_REF_NAME"]) {
    it(`leaves Titus out of an opted-in build whose ${branchVar} is main, and says why`, () => {
      const run = bake(["--manifest", provisionalTitus()], {
        [FLAG]: "1",
        [branchVar]: "main",
      });
      expect(run.err).toBe("");
      expect(run.status).toBe(0);
      expect(run.out).toContain(
        `left out bible-passages:TIT (provisional, and ${branchVar}=main is a production build`
      );
      expect(run.out).not.toMatch(/^baked /m);
    });

    it(`leaves Titus out, and passes, on main with nothing opted in (${branchVar})`, () => {
      const run = bake(["--manifest", provisionalTitus()], {
        [branchVar]: "main",
      });
      expect(run.status).toBe(0);
      expect(run.out).toMatch(/left out bible-passages:TIT/);
    });

    for (const branch of ["staging", "develop"]) {
      it(`bakes Titus when opted in and ${branchVar} is ${branch}`, () => {
        const run = bake(["--manifest", provisionalTitus()], {
          [FLAG]: "1",
          [branchVar]: branch,
        });
        expect(run.err).toBe("");
        expect(run.status).toBe(0);
        expect(run.out).toMatch(/^baked bible-passages:TIT \(provisional\)$/m);
      });
    }

    it(`leaves Titus out when opted in and ${branchVar} is empty`, () => {
      const run = bake(["--manifest", provisionalTitus()], {
        [FLAG]: "1",
        [branchVar]: "",
      });
      expect(run.status).toBe(0);
      expect(run.out).toContain(
        "left out bible-passages:TIT (provisional, and no branch variable names a branch other than main"
      );
      expect(run.out).not.toMatch(/^baked /m);
    });
  }

  it("leaves Titus out when the two branch variables disagree and one is main", () => {
    const run = bake(["--manifest", provisionalTitus()], {
      [FLAG]: "1",
      WORKERS_CI_BRANCH: "staging",
      GITHUB_REF_NAME: "main",
    });
    expect(run.status).toBe(0);
    expect(run.out).toContain("GITHUB_REF_NAME=main is a production build");
    expect(run.out).not.toMatch(/^baked /m);
  });

  it("leaves Titus out of an opted-in build with no branch variable, and says why", () => {
    const run = bake(["--manifest", provisionalTitus()], { [FLAG]: "1" });
    expect(run.err).toBe("");
    expect(run.status).toBe(0);
    expect(run.out).toContain(
      "left out bible-passages:TIT (provisional, and no branch variable names a branch other than main"
    );
    expect(run.out).not.toMatch(/^baked /m);
  });

  it("leaves Titus out of an opted-in CI build with no branch variable", () => {
    const run = bake(["--manifest", provisionalTitus()], {
      [FLAG]: "1",
      CI: "true",
      WORKERS_CI: "1",
      GITHUB_ACTIONS: "true",
    });
    expect(run.status).toBe(0);
    expect(run.out).toMatch(
      /left out bible-passages:TIT \(provisional, and no/
    );
    expect(run.out).not.toMatch(/^baked /m);
  });

  it("leaves Titus out of an opted-in tag build (GITHUB_REF_TYPE=tag), and says why", () => {
    const run = bake(["--manifest", provisionalTitus()], {
      [FLAG]: "1",
      GITHUB_REF_TYPE: "tag",
      GITHUB_REF_NAME: "v1.2.3",
      GITHUB_REF: "refs/tags/v1.2.3",
    });
    expect(run.err).toBe("");
    expect(run.status).toBe(0);
    expect(run.out).toContain(
      "left out bible-passages:TIT (provisional, and GITHUB_REF_TYPE=tag is a tag build"
    );
    expect(run.out).not.toMatch(/^baked /m);
  });

  it("leaves Titus out of an opted-in tag build that only GITHUB_REF shows", () => {
    const run = bake(["--manifest", provisionalTitus()], {
      [FLAG]: "1",
      GITHUB_REF_NAME: "v1.2.3",
      GITHUB_REF: "refs/tags/v1.2.3",
    });
    expect(run.status).toBe(0);
    expect(run.out).toContain(
      "left out bible-passages:TIT (provisional, and GITHUB_REF=refs/tags/v1.2.3 is a tag build"
    );
    expect(run.out).not.toMatch(/^baked /m);
  });

  it(`bakes Titus with the local override, ${LOCAL_BRANCH}, outside CI`, () => {
    const run = bake(["--manifest", provisionalTitus()], {
      [FLAG]: "1",
      [LOCAL_BRANCH]: "feat/my-work",
    });
    expect(run.err).toBe("");
    expect(run.status).toBe(0);
    expect(run.out).toMatch(/^baked bible-passages:TIT \(provisional\)$/m);
  });

  it(`leaves Titus out when ${LOCAL_BRANCH} names main`, () => {
    const run = bake(["--manifest", provisionalTitus()], {
      [FLAG]: "1",
      [LOCAL_BRANCH]: "main",
    });
    expect(run.status).toBe(0);
    expect(run.out).toContain(`${LOCAL_BRANCH}=main is a production build`);
    expect(run.out).not.toMatch(/^baked /m);
  });

  for (const ci of ["CI", "WORKERS_CI", "GITHUB_ACTIONS"]) {
    it(`ignores ${LOCAL_BRANCH} in a CI build (${ci} set), so it cannot stand in for the CI branch`, () => {
      const run = bake(["--manifest", provisionalTitus()], {
        [FLAG]: "1",
        [LOCAL_BRANCH]: "staging",
        [ci]: "1",
      });
      expect(run.status).toBe(0);
      expect(run.out).toMatch(
        /left out bible-passages:TIT \(provisional, and no/
      );
      expect(run.out).not.toMatch(/^baked /m);
    });
  }

  it("refuses a flag value other than 1, rather than reading it as off", () => {
    const run = bake(["--manifest", provisionalTitus()], { [FLAG]: "true" });
    expect(run.status).toBe(1);
    expect(run.err).toMatch(new RegExp(FLAG));
  });
});

describe("refusals (R6), each beside the state it must allow", () => {
  it("refuses bytes that do not match the pinned SHA-256, naming the file", () => {
    const text = readFileSync(TITUS_FIXTURE, "utf8");
    const { manifest } = workspace(
      [{ ...titusEntry(text), sha256: TITUS_SHA }],
      { "TIT.json": text.replace("TIT.1.1-3", "TIT.1.1-4") }
    );
    const run = bake(["--manifest", manifest], { [FLAG]: "1" });
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/TIT\.json/);
    expect(run.err).toMatch(/sha256/);
  });

  it("refuses a tampered file even when provisional packages are left out", () => {
    const text = readFileSync(TITUS_FIXTURE, "utf8");
    const { manifest } = workspace(
      [{ ...titusEntry(text), sha256: TITUS_SHA }],
      { "TIT.json": `${text} ` }
    );
    expect(bake(["--manifest", manifest]).status).toBe(1);
  });

  it("refuses a non-provisional entry pinned to a commit rather than a tag", () => {
    const text = releasedTitus("v0.1.0");
    const { manifest } = workspace([titusEntry(text, { provisional: false })], {
      "TIT.json": text,
    });
    const run = bake(["--manifest", manifest]);
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/revision/);
  });

  it('refuses a non-provisional package whose source.revision is "unreleased"', () => {
    const text = releasedTitus("v0.1.0", "unreleased");
    const { manifest } = workspace(
      [titusEntry(text, { provisional: false, revision: "v0.1.0" })],
      { "TIT.json": text }
    );
    const run = bake(["--manifest", manifest]);
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/source\.revision/);
  });

  it("refuses a non-provisional package whose version is not the tag without its v", () => {
    const text = releasedTitus("v0.1.0", "v0.1.0", "0.0.0");
    const { manifest } = workspace(
      [titusEntry(text, { provisional: false, revision: "v0.1.0" })],
      { "TIT.json": text }
    );
    const run = bake(["--manifest", manifest]);
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/version/);
  });

  it("bakes a released package pinned to its tag, with nothing opted in", () => {
    const text = releasedTitus("v0.1.0");
    const { manifest } = workspace(
      [titusEntry(text, { provisional: false, revision: "v0.1.0" })],
      { "TIT.json": text }
    );
    const run = bake(["--manifest", manifest], { WORKERS_CI_BRANCH: "main" });
    expect(run.err).toBe("");
    expect(run.status).toBe(0);
    expect(run.out).toMatch(/^baked bible-passages:TIT 0\.1\.0$/m);
  });

  it('allows "unreleased" and 0.0.0 only on a provisional entry', () => {
    const text = readFileSync(TITUS_FIXTURE, "utf8");
    const { manifest } = workspace([titusEntry(text)], { "TIT.json": text });
    const run = bake(["--manifest", manifest], OPTED_IN);
    expect(run.status).toBe(0);
    expect(run.out).toMatch(/^baked bible-passages:TIT \(provisional\)$/m);
    const { manifest: hardened } = workspace(
      [titusEntry(text, { provisional: false, revision: "v0.1.0" })],
      { "TIT.json": text }
    );
    expect(bake(["--manifest", hardened], { [FLAG]: "1" }).status).toBe(1);
  });

  const table = (over: Record<string, unknown> = {}) =>
    JSON.stringify({
      packageId: "bible-passages:TIT",
      version: "0.0.0",
      language: "en",
      chapters: {},
      segments: { "TIT.1.1-3": "Greeting" },
      ...over,
    });

  function withTable(tableText: string) {
    const text = readFileSync(TITUS_FIXTURE, "utf8");
    return workspace(
      [
        titusEntry(text, {
          titles: [
            {
              path: "dist/tc-mobile/titles/en/TIT.json",
              file: "titles/en/TIT.json",
              sha256: sha256(tableText),
            },
          ],
        }),
      ],
      { "TIT.json": text, "titles/en/TIT.json": tableText }
    ).manifest;
  }

  it("refuses a title table that fails parseTemplateTitleTable, naming the table", () => {
    const run = bake(
      ["--manifest", withTable(table({ segments: { "TIT.P.1": "Greeting" } }))],
      { [FLAG]: "1" }
    );
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/titles\/en\/TIT\.json/);
  });

  it("bakes a title table that fits its package", () => {
    const run = bake(["--manifest", withTable(table())], OPTED_IN);
    expect(run.err).toBe("");
    expect(run.status).toBe(0);
    expect(run.out).toMatch(
      /^baked bible-passages:TIT \(provisional\), 1 title table$/m
    );
  });

  it("refuses a table whose bytes do not match its pin", () => {
    const text = readFileSync(TITUS_FIXTURE, "utf8");
    const { manifest } = workspace(
      [
        titusEntry(text, {
          titles: [{ path: "t", file: "t.json", sha256: sha256("other") }],
        }),
      ],
      { "TIT.json": text, "t.json": table() }
    );
    const run = bake(["--manifest", manifest], { [FLAG]: "1" });
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/t\.json/);
  });

  it("refuses an entry whose id is not the package's own", () => {
    const text = readFileSync(TITUS_FIXTURE, "utf8");
    const { manifest } = workspace([titusEntry(text, { id: "other:TIT" })], {
      "TIT.json": text,
    });
    const run = bake(["--manifest", manifest], { [FLAG]: "1" });
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/other:TIT/);
  });

  it("refuses a package id listed twice", () => {
    const text = readFileSync(TITUS_FIXTURE, "utf8");
    const { manifest } = workspace([titusEntry(text), titusEntry(text)], {
      "TIT.json": text,
    });
    const run = bake(["--manifest", manifest], { [FLAG]: "1" });
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/twice/);
  });

  it("refuses a manifest it cannot read, naming it", () => {
    const run = bake([
      "--manifest",
      path.join(tmpdir(), "no-such-manifest.json"),
    ]);
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/no-such-manifest\.json/);
  });
});

describe("readPinned keeps every file inside the manifest's directory", () => {
  it("refuses an absolute package path, even to valid bytes", () => {
    const text = readFileSync(TITUS_FIXTURE, "utf8");
    const { manifest } = workspace(
      [titusEntry(text, { file: TITUS_FIXTURE })],
      {}
    );
    const run = bake(["--manifest", manifest], OPTED_IN);
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/must be a relative path/);
  });

  it("refuses a package path that climbs out with ..", () => {
    const text = readFileSync(TITUS_FIXTURE, "utf8");
    const { manifest } = workspace(
      [titusEntry(text, { file: "../TIT.json" })],
      {
        "TIT.json": text,
        "sub/.keep": "",
      }
    );
    const nested = path.join(path.dirname(manifest), "sub", "manifest.json");
    writeFileSync(nested, readFileSync(manifest));
    const run = bake(["--manifest", nested], OPTED_IN);
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/is outside the manifest's directory/);
  });

  it("refuses an absolute title-table path", () => {
    const text = readFileSync(TITUS_FIXTURE, "utf8");
    const tableText = JSON.stringify({
      packageId: "bible-passages:TIT",
      version: "0.0.0",
      language: "en",
      chapters: {},
      segments: {},
    });
    const { manifest } = workspace([titusEntry(text)], {
      "TIT.json": text,
      "t.json": tableText,
    });
    const entries = JSON.parse(readFileSync(manifest, "utf8")) as {
      packages: Entry[];
    };
    entries.packages[0]!.titles = [
      {
        path: "t",
        file: path.join(path.dirname(manifest), "t.json"),
        sha256: sha256(tableText),
      },
    ];
    writeFileSync(manifest, JSON.stringify(entries));
    const run = bake(["--manifest", manifest], OPTED_IN);
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/must be a relative path/);
  });

  it("still reads a relative path in a subdirectory", () => {
    const text = readFileSync(TITUS_FIXTURE, "utf8");
    const { manifest } = workspace(
      [titusEntry(text, { file: "bible-passages/./TIT.json" })],
      { "bible-passages/TIT.json": text }
    );
    const run = bake(["--manifest", manifest], OPTED_IN);
    expect(run.err).toBe("");
    expect(run.status).toBe(0);
  });
});

describe("where a file came from: a path at the revision, or a release asset (#1797)", () => {
  const releasedTable = () =>
    JSON.stringify({
      packageId: "bible-passages:TIT",
      version: "0.1.0",
      language: "en",
      chapters: {},
      segments: { "TIT.1.1-3": "Greeting" },
    });

  /** Titus released at v0.1.0, named by its release asset rather than a path. */
  const fromAsset = (over: Partial<Entry> = {}) => {
    const text = releasedTitus("v0.1.0");
    const entry: Entry = {
      ...titusEntry(text, { provisional: false, revision: "v0.1.0" }),
      asset: "TIT.json",
      ...over,
    };
    if (!("path" in over)) delete entry.path;
    return { entry, text };
  };

  it("bakes a released entry that names a release asset instead of a path", () => {
    const { entry, text } = fromAsset();
    const { manifest } = workspace([entry], { "TIT.json": text });
    const run = bake(["--manifest", manifest], { WORKERS_CI_BRANCH: "main" });
    expect(run.err).toBe("");
    expect(run.status).toBe(0);
    expect(run.out).toMatch(/^baked bible-passages:TIT 0\.1\.0$/m);
  });

  it("refuses an entry that names both a path and an asset", () => {
    const { entry, text } = fromAsset({ path: "dist/tc-mobile/TIT.json" });
    const { manifest } = workspace([entry], { "TIT.json": text });
    const run = bake(["--manifest", manifest]);
    expect(run.status).toBe(1);
    expect(run.err).toMatch(
      /bible-passages:TIT.*names both "path" and "asset"/
    );
  });

  it("refuses an entry that names neither a path nor an asset", () => {
    const { entry, text } = fromAsset();
    delete entry.asset;
    const { manifest } = workspace([entry], { "TIT.json": text });
    const run = bake(["--manifest", manifest]);
    expect(run.status).toBe(1);
    expect(run.err).toMatch(
      /bible-passages:TIT.*names neither "path" nor "asset"/
    );
  });

  it("refuses an asset on an entry pinned to a commit: only a release has assets", () => {
    const text = readFileSync(TITUS_FIXTURE, "utf8");
    const entry: Entry = { ...titusEntry(text), asset: "TIT.json" };
    delete entry.path;
    const { manifest } = workspace([entry], { "TIT.json": text });
    const run = bake(["--manifest", manifest]);
    expect(run.status).toBe(1);
    expect(run.err).toMatch(
      new RegExp(
        `bible-passages:TIT.*asset TIT\\.json needs a release tag vX\\.Y\\.Z, not ${TITUS_COMMIT}`
      )
    );
  });

  it("holds a title table to the same rule: an asset bakes, both is refused", () => {
    const { entry, text } = fromAsset();
    const ok = workspace(
      [
        {
          ...entry,
          titles: [
            {
              asset: "titles.en.TIT.json",
              file: "t.json",
              sha256: sha256(releasedTable()),
            },
          ],
        },
      ],
      { "TIT.json": text, "t.json": releasedTable() }
    );
    const good = bake(["--manifest", ok.manifest]);
    expect(good.err).toBe("");
    expect(good.out).toMatch(
      /^baked bible-passages:TIT 0\.1\.0, 1 title table$/m
    );

    const both = workspace(
      [
        {
          ...entry,
          titles: [
            {
              path: "t",
              asset: "titles.en.TIT.json",
              file: "t.json",
              sha256: sha256(releasedTable()),
            },
          ],
        },
      ],
      { "TIT.json": text, "t.json": releasedTable() }
    );
    const bad = bake(["--manifest", both.manifest]);
    expect(bad.status).toBe(1);
    expect(bad.err).toMatch(/t\.json.*names both "path" and "asset"/);
  });
});
