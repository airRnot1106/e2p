import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { FIXTURES_DIR, type FixtureName } from "./fixture.ts";

export type TargetPixelRect = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

export type CssSize = { readonly width: number; readonly height: number };

export type Expected = {
  readonly text: string;
  readonly mustContain: readonly string[];
  readonly links: readonly string[];
  readonly ignoreRects: readonly TargetPixelRect[];
  readonly size: CssSize;
  readonly fonts: readonly string[];
};

export type Golden = { readonly refPngPath: string; readonly expected: Expected };

export const refPngPath = (name: FixtureName) => path.join(FIXTURES_DIR, `${name}.ref.png`);
export const expectedJsonPath = (name: FixtureName) => path.join(FIXTURES_DIR, `${name}.expected.json`);
export const REFERENCE_ENV_PATH = path.join(FIXTURES_DIR, "reference-env.json");

export function loadGolden(name: FixtureName): Golden {
  const png = refPngPath(name);
  const json = expectedJsonPath(name);
  for (const f of [png, json]) if (!existsSync(f)) throw new Error(`missing golden file ${f}; run \`pnpm refs:update\``);
  return { refPngPath: png, expected: JSON.parse(readFileSync(json, "utf8")) as Expected };
}

export function serializeExpected(expected: Expected): string {
  const ordered: Expected = {
    text: expected.text,
    mustContain: expected.mustContain,
    links: [...new Set(expected.links)].sort(),
    ignoreRects: expected.ignoreRects,
    size: expected.size,
    fonts: [...new Set(expected.fonts)].sort(),
  };
  return `${JSON.stringify(ordered, null, 2)}\n`;
}
