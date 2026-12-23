import { readFileSync } from "node:fs";
import path from "node:path";

import { Linter } from "eslint";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { stripHtmlComments } from "./support";

/**
 * The old-engine check in `index.html` (#1944) stays tied to the build target.
 *
 * Why a test that compares, rather than a feature list DERIVED from the
 * target: the check must run on engines that cannot parse the app, so it
 * cannot import anything and has no build step of its own. A derived list
 * would need a generated file, and a build plugin to keep it in step. The
 * pin is cheaper and fails loudly: the check carries `BUILT_FOR_CHROME`, and
 * this file fails when it differs from the Chrome number in `vite.config.ts`'s
 * `build.target`, so whoever raises the target is brought here to review the
 * list.
 *
 * Not covered: that every built-in the bundle needs is listed. Only the ones
 * known to be used are, and `e2e/old-webview-screen.spec.ts` drives the
 * behaviour.
 */

const ROOT = path.resolve(import.meta.dirname, "..");
const CONFIG = readFileSync(path.join(ROOT, "vite.config.ts"), "utf8");
const HTML = readFileSync(path.join(ROOT, "index.html"), "utf8");

/** The inline check's source, found by its id rather than by position. */
function checkSource(): string {
  const m = /<script id="old-webview-check">([\s\S]*?)<\/script>/.exec(HTML);
  if (!m?.[1]) throw new Error("index.html has no #old-webview-check script");
  return m[1];
}

/**
 * `build.target`'s entries, read from the parsed config (#1954). The TypeScript
 * parser finds the `target` property directly inside the `build` object, so a
 * nested `target: [` (in `rollupOptions`, say), a string holding `//` or `/*`,
 * or a comment naming `build.target` cannot be read in its place. An
 * `as const`, a `satisfies` or parentheses around the object or the array are
 * looked through, so an ordinary TypeScript spelling is read rather than
 * failing as "found 0" (#1954).
 */
function unwrap(node: ts.Expression): ts.Expression {
  let e = node;
  while (
    ts.isAsExpression(e) ||
    ts.isSatisfiesExpression(e) ||
    ts.isParenthesizedExpression(e) ||
    ts.isTypeAssertionExpression(e)
  ) {
    e = e.expression;
  }
  return e;
}

function buildTarget(source: string = CONFIG): string[] {
  const file = ts.createSourceFile(
    "vite.config.ts",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  const nameOf = (p: ts.ObjectLiteralElementLike) =>
    p.name && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name))
      ? p.name.text
      : undefined;
  const found: string[][] = [];
  const visit = (node: ts.Node) => {
    const build =
      ts.isPropertyAssignment(node) && nameOf(node) === "build"
        ? unwrap(node.initializer)
        : undefined;
    if (build && ts.isObjectLiteralExpression(build)) {
      for (const p of build.properties) {
        const target =
          ts.isPropertyAssignment(p) && nameOf(p) === "target"
            ? unwrap(p.initializer)
            : undefined;
        if (target && ts.isArrayLiteralExpression(target)) {
          found.push(
            target.elements.map((e) => {
              if (!ts.isStringLiteral(e)) {
                throw new Error("build.target has a non-string entry");
              }
              return e.text;
            })
          );
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  if (found.length !== 1) {
    throw new Error(`expected one build.target array, found ${found.length}`);
  }
  return found[0]!;
}

function targetChrome(source: string = CONFIG): number {
  const chrome = buildTarget(source)
    .map((t) => /^chrome(\d+)$/.exec(t)?.[1])
    .filter((n): n is string => n !== undefined);
  if (chrome.length !== 1)
    throw new Error("build.target has no one chrome entry");
  return Number(chrome[0]);
}

/**
 * Every property in capacitor.config.ts that can change a shell's scheme or
 * origin, found by the parser (George, round 1 on #2036): a `server`,
 * `androidScheme`, `iosScheme` or `cleartext` property, written out or as a
 * shorthand, anywhere in the file, and any object spread, since a spread can
 * carry `server` without naming it. Comments and strings are not properties.
 */
function schemeOverrides(source: string): string[] {
  const BANNED = new Set(["server", "androidScheme", "iosScheme", "cleartext"]);
  const file = ts.createSourceFile(
    "capacitor.config.ts",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  );
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isSpreadAssignment(node)) out.push("...spread");
    if (
      (ts.isPropertyAssignment(node) ||
        ts.isShorthandPropertyAssignment(node)) &&
      (ts.isIdentifier(node.name) || ts.isStringLiteral(node.name)) &&
      BANNED.has(node.name.text)
    ) {
      out.push(node.name.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return out;
}

function features(): { name: string; since: number }[] {
  const out: { name: string; since: number }[] = [];
  const re = /name:\s*"([^"]+)",\s*since:\s*(\d+)/g;
  for (const m of checkSource().matchAll(re)) {
    out.push({ name: m[1]!, since: Number(m[2]) });
  }
  return out;
}

describe("the old-engine check (#1944)", () => {
  it("parses as ES5, so a very old WebView can run it", () => {
    const messages = new Linter().verify(checkSource(), {
      languageOptions: { ecmaVersion: 5, sourceType: "script" },
    });
    // A parse error is the only message with `fatal` set; no rules are on.
    expect(messages.filter((m) => m.fatal)).toEqual([]);
  });

  it("is a classic script, not a module", () => {
    expect(HTML).toMatch(/<script id="old-webview-check">/);
    expect(HTML).not.toMatch(
      /<script[^>]*type="module"[^>]*id="old-webview-check"/
    );
  });

  it("is built for the Chrome number in vite.config.ts's build.target", () => {
    const m = /var BUILT_FOR_CHROME = (\d+);/.exec(checkSource());
    expect(m?.[1]).toBeDefined();
    expect(Number(m![1])).toBe(targetChrome());
  });

  it("lists features, none newer than the build target", () => {
    const list = features();
    expect(list.length).toBeGreaterThanOrEqual(2);
    for (const f of list) {
      expect(f.since, f.name).toBeLessThanOrEqual(targetChrome());
    }
  });

  it("lists only built-ins Safari/iOS 15.4 also has", () => {
    // The target's other floor is iOS 15.4 (`safari15.4`, `ios15.4`). The
    // check shows "Update Android System WebView", so a row for a built-in
    // Safari 15.4 lacks would put that screen on a supported iPhone. This
    // runs without a build; `tests/dist-old-webview-features.test.ts` only
    // asks "listed or exempt", which cannot catch it. Adding a name here is a
    // claim that iOS 15.4 has it: check MDN or caniuse first.
    const IN_SAFARI_15_4 = new Set([
      "Object.hasOwn",
      "crypto.randomUUID",
      "String.prototype.replaceAll",
    ]);
    const names = features().map((f) => f.name);
    expect(names.filter((n) => !IN_SAFARI_15_4.has(n))).toEqual([]);
  });

  it("finds the iOS 15.4 floor in the same build.target array (#1954)", () => {
    // The allowlist above is named for this floor. Raising or dropping it in
    // vite.config.ts must bring someone back here to review the list.
    const target = buildTarget();
    expect(target).toContain("safari15.4");
    expect(target).toContain("ios15.4");
  });

  it("reads build.target, not a nested or commented target (#1954)", () => {
    const decoy = `export default {
      build: {
        // target: ["chrome1"]
        note: "/* target: [\\"chrome1\\"] */ // target",
        rollupOptions: { target: ["chrome2"], glob: "**/*.js" },
        target: ["chrome111", "safari15.4", "ios15.4"],
      },
    };`;
    expect(targetChrome(decoy)).toBe(111);
    expect(() => buildTarget("export default { build: {} };")).toThrow(
      /found 0/
    );
  });

  it("reads a target written with as const, satisfies or parentheses (#1954)", () => {
    const forms = [
      `target: ["chrome111", "ios15.4"] as const,`,
      `target: ["chrome111", "ios15.4"] satisfies string[],`,
      `target: (["chrome111", "ios15.4"]),`,
      `target: (["chrome111", "ios15.4"] as const) satisfies readonly string[],`,
    ];
    for (const form of forms) {
      expect(
        buildTarget(`export default { build: { ${form} } };`),
        form
      ).toEqual(["chrome111", "ios15.4"]);
    }
    // The same, around the build object itself.
    expect(
      targetChrome(
        `export default { build: ({ target: ["chrome111"] }) satisfies object };`
      )
    ).toBe(111);
  });

  it("keeps the shells on Capacitor's default schemes (#1954)", () => {
    // index.html's comment says no supported origin is insecure, so the
    // check never meets a missing `crypto.randomUUID` there. That holds only
    // while capacitor.config.ts overrides no scheme. Capacitor 8's defaults
    // are `https` on Android and `capacitor` on iOS (`@default` in
    // @capacitor/cli's declarations).
    const cap = readFileSync(path.join(ROOT, "capacitor.config.ts"), "utf8");
    expect(schemeOverrides(cap)).toEqual([]);
  });

  it("catches a scheme override however it is written (#1954)", () => {
    expect(
      schemeOverrides(
        `const config = { appId: "x", server: { androidScheme: "http" } };`
      )
    ).toEqual(["server", "androidScheme"]);
    // A shorthand `server` whose object lives elsewhere names no scheme key.
    expect(
      schemeOverrides(
        `const server = { url: "http://x" }; const config = { appId: "x", server };`
      )
    ).toEqual(["server"]);
    // A spread can carry `server` without naming it.
    expect(
      schemeOverrides(
        `const extra = {}; const config = { appId: "x", ...extra };`
      )
    ).toEqual(["...spread"]);
    // A comment or a string naming the keys is not an override.
    expect(
      schemeOverrides(
        `// server: { androidScheme: "http" }\nconst config = { appId: "server: androidScheme" };`
      )
    ).toEqual([]);
  });

  it("runs before the module bundle, and the module tag is untouched", () => {
    const code = stripHtmlComments(HTML);
    const check = code.indexOf('<script id="old-webview-check">');
    const bundle = code.indexOf(
      '<script type="module" src="/src/app/main.tsx">'
    );
    expect(check).toBeGreaterThan(-1);
    expect(bundle).toBeGreaterThan(check);
  });
});
