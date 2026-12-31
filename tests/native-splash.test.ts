import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";

import { stripHtmlComments } from "./support";

/**
 * #1975: the native startup (splash) screen is always light, with the
 * tC Mobile logo on the app's light floor colour (the DRI's pick, A-63).
 *
 * These are source pins: nothing here builds or runs a native app. They hold
 * three things:
 *
 *   - Android 12+: the launch theme gives the system splash screen
 *     `@color/tc_floor_light` as its background, so it no longer follows the
 *     phone's dark mode;
 *   - Android 11 and older, and iPhone: every splash picture is a new one, not
 *     the framework's placeholder, on the light floor colour, with the logo
 *     in the middle;
 *   - iPhone: the launch screen's own background is that fixed colour, not
 *     `systemBackgroundColor`, which follows the phone's dark mode.
 *
 * What a phone shows is #1975's device rows, not this file.
 */

const read = (rel: string) => readFileSync(rel, "utf8");

/** `tc_floor_light` in `colors.xml`; `window-background.test.ts` keeps it
 *  equal to the app's light `--s-floor`. */
const FLOOR_LIGHT = [0xf6, 0xf8, 0xfa] as const;

/** The framework's placeholder pictures, as they were before #1975. */
const PLACEHOLDER_SHA256 = new Set([
  "08cc34ad7713fe7ed58bceaa37b2387b670c53cd60264b4bd6442db3098e75dc",
  "5cf98b4451bd99b20df26f9e608a46946118be6b0ae90762f9ca1786a30c76ff",
  "22f87e1e3bc89aa01a7dbc39c9a4db058cd0bf4ad3fe9f55712bf69eb997f4bf",
  "42aa26392546fcdee1b8d3ac6d4b41bfcceb41dc6a4f3a3c30c24a8a8f4db862",
  "60393ce8636fd263e4e1fea3fd4ab2de948c6295e898fda9b50ac4e5283be809",
  "c5015f4ba3628392b538386c5e210f0b94f352a3160adab934fd0311972137ca",
  "07fa579e1c83e04ba7f9cbcbfcf41b68e15fe3638f2c44a04e58b809103e6b69",
  "b73049cb37fe76d6c11b87a796766bf6af0c85483b31eb6a921657b0d764a4b9",
  "0c7f1212f25b7b90e9a6e1d320013e4ff3d3e03e634cbb07b7b7981cac51627f",
  "3db071a03b2f8ffe0dfd4170fc59842d53cd15bba5e88af59401d58efabf7827",
  "1b5002b74a5500e697298ced06ca2811ac33f2771f236f3c720ff23243890530",
]);

/** Every splash picture and the size it must keep. */
const SPLASH: ReadonlyArray<readonly [string, number, number]> = [
  ["android/app/src/main/res/drawable/splash.png", 480, 320],
  ["android/app/src/main/res/drawable-land-mdpi/splash.png", 480, 320],
  ["android/app/src/main/res/drawable-land-hdpi/splash.png", 800, 480],
  ["android/app/src/main/res/drawable-land-xhdpi/splash.png", 1280, 720],
  ["android/app/src/main/res/drawable-land-xxhdpi/splash.png", 1600, 960],
  ["android/app/src/main/res/drawable-land-xxxhdpi/splash.png", 1920, 1280],
  ["android/app/src/main/res/drawable-port-mdpi/splash.png", 320, 480],
  ["android/app/src/main/res/drawable-port-hdpi/splash.png", 480, 800],
  ["android/app/src/main/res/drawable-port-xhdpi/splash.png", 720, 1280],
  ["android/app/src/main/res/drawable-port-xxhdpi/splash.png", 960, 1600],
  ["android/app/src/main/res/drawable-port-xxxhdpi/splash.png", 1280, 1920],
  ...[
    "splash-2732x2732.png",
    "splash-2732x2732-1.png",
    "splash-2732x2732-2.png",
  ].map(
    (f) =>
      [`ios/App/App/Assets.xcassets/Splash.imageset/${f}`, 2732, 2732] as const
  ),
];

interface Png {
  width: number;
  height: number;
  pixel(x: number, y: number): [number, number, number];
}

/** A minimal reader for the 8-bit RGB and RGBA, non-interlaced PNGs used
 *  here; it throws on anything else rather than misreading it. */
function readPng(path: string): Png {
  const buf = readFileSync(path);
  expect(buf.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  let at = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Buffer[] = [];
  while (at < buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString("latin1", at + 4, at + 8);
    const data = buf.subarray(at + 8, at + 8 + len);
    if (type === "IHDR") {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      const [depth, colour, , , interlace] = data.subarray(8, 13);
      if (depth !== 8 || interlace !== 0 || (colour !== 2 && colour !== 6))
        throw new Error(`${path}: unsupported PNG (${depth}/${colour})`);
      channels = colour === 6 ? 4 : 3;
    } else if (type === "IDAT") idat.push(data);
    at += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const rows: Buffer[] = [];
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < height; y++) {
    const filter = raw.readUInt8(y * (stride + 1));
    const line = Buffer.from(
      raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    );
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? line.readUInt8(i - channels) : 0;
      const b = prev.readUInt8(i);
      const c = i >= channels ? prev.readUInt8(i - channels) : 0;
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      } else if (filter !== 0) throw new Error(`${path}: filter ${filter}`);
      line.writeUInt8((line.readUInt8(i) + add) & 0xff, i);
    }
    rows.push(line);
    prev = line;
  }
  return {
    width,
    height,
    pixel: (x, y) => {
      const row = rows[y];
      if (!row) throw new Error(`${path}: no row ${y}`);
      const o = x * channels;
      return [row.readUInt8(o), row.readUInt8(o + 1), row.readUInt8(o + 2)];
    },
  };
}

type Face = "ink" | "teal" | "blue" | "orange";

/** Which of the logo's colours a pixel is, if any. */
function faceOf([r, g, b]: [number, number, number]): Face | null {
  if (Math.max(r, g, b) < 64) return "ink";
  if (
    r < 120 &&
    g >= 150 &&
    g <= 210 &&
    b >= 150 &&
    b <= 215 &&
    Math.abs(g - b) < 30
  )
    return "teal";
  if (b > 200 && r < 120 && g >= 130 && g <= 190) return "blue";
  if (r > 210 && g >= 150 && g <= 210 && b < 120) return "orange";
  return null;
}

/** A 41 × 41 grid over the middle of the picture (a box 0.4 of its short
 *  side across): for each face, the share of samples and their mean place. */
function sampleLogo(
  png: Png
): Record<Face, { share: number; meanX: number; meanY: number }> {
  const n = 41;
  const half = Math.min(png.width, png.height) * 0.2;
  const cx = png.width / 2;
  const cy = png.height / 2;
  const acc = {
    ink: [0, 0, 0],
    teal: [0, 0, 0],
    blue: [0, 0, 0],
    orange: [0, 0, 0],
  };
  for (let i = 0; i < n; i++)
    for (let j = 0; j < n; j++) {
      const x = Math.round(cx - half + (2 * half * i) / (n - 1));
      const y = Math.round(cy - half + (2 * half * j) / (n - 1));
      const face = faceOf(png.pixel(x, y));
      if (!face) continue;
      const a = acc[face];
      a[0] = (a[0] ?? 0) + 1;
      a[1] = (a[1] ?? 0) + x;
      a[2] = (a[2] ?? 0) + y;
    }
  const out = {} as Record<
    Face,
    { share: number; meanX: number; meanY: number }
  >;
  for (const face of Object.keys(acc) as Face[]) {
    const [count = 0, sx = 0, sy = 0] = acc[face];
    out[face] = {
      share: count / (n * n),
      meanX: count ? sx / count : NaN,
      meanY: count ? sy / count : NaN,
    };
  }
  return out;
}

describe("#1975: the native splash screen is always light", () => {
  it("gives Android 12+'s system splash the light floor colour", () => {
    const styles = stripHtmlComments(
      read("android/app/src/main/res/values/styles.xml")
    );
    const launch = styles.match(
      /<style name="AppTheme\.NoActionBarLaunch"[^>]*>([\s\S]*?)<\/style>/
    );
    expect(launch).not.toBeNull();
    const items = [
      ...(launch?.[1] ?? "").matchAll(
        /<item name="([^"]+)">\s*([^<]*?)\s*<\/item>/g
      ),
    ].map(([, name, value]) => [name, value]);
    expect(items).toContainEqual([
      "windowSplashScreenBackground",
      "@color/tc_floor_light",
    ]);
    // Android 11 and older show this picture; without it the 11 PNGs below
    // would ship unused (#2055).
    expect(items).toContainEqual(["android:background", "@drawable/splash"]);
  });

  it.each(SPLASH)(
    "%s is the logo on the light floor, not the placeholder",
    (path, width, height) => {
      const sha = createHash("sha256").update(readFileSync(path)).digest("hex");
      expect(PLACEHOLDER_SHA256.has(sha)).toBe(false);
      const png = readPng(path);
      expect([png.width, png.height]).toEqual([width, height]);
      const corners: ReadonlyArray<readonly [number, number]> = [
        [0, 0],
        [width - 1, 0],
        [0, height - 1],
        [width - 1, height - 1],
      ];
      for (const [x, y] of corners)
        expect(png.pixel(x, y)).toEqual([...FLOOR_LIGHT]);
      // The logo is a hexagon with a teal top face, a blue left face, an
      // orange right face and a near-black microphone in a white disc (#2055:
      // one dark centre pixel let any dark-centred mark pass). Sample a grid
      // over the middle of the picture: each colour must cover part of it,
      // and the faces must sit where the logo has them.
      const logo = sampleLogo(png);
      for (const face of ["ink", "teal", "blue", "orange"] as const)
        expect(logo[face].share, face).toBeGreaterThanOrEqual(0.02);
      expect(logo.blue.meanX).toBeLessThan(width / 2);
      expect(logo.orange.meanX).toBeGreaterThan(width / 2);
      expect(logo.teal.meanY).toBeLessThan(height / 2);
    }
  );

  it("paints the iPhone launch screen the fixed light colour", () => {
    const board = stripHtmlComments(
      read("ios/App/App/Base.lproj/LaunchScreen.storyboard")
    );
    expect(board).not.toContain("systemBackgroundColor");
    const view = board.match(
      /<imageView [^>]*image="Splash"[\s\S]*?<\/imageView>/
    );
    expect(view).not.toBeNull();
    const colour = view?.[0].match(
      /<color key="backgroundColor" red="([\d.]+)" green="([\d.]+)" blue="([\d.]+)" alpha="1" colorSpace="custom" customColorSpace="sRGB"\/>/
    );
    expect(colour).not.toBeNull();
    const rgb = (colour ?? [])
      .slice(1, 4)
      .map((v) => Math.round(Number(v) * 255));
    expect(rgb).toEqual([...FLOOR_LIGHT]);
  });
});
