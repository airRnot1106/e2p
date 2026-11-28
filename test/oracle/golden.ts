import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { z } from "zod";

import { FIXTURES_DIR } from "./fixture-catalog.ts";
import type { FixtureName } from "./fixture-catalog.ts";

const targetPixelRectSchema = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});

const cssSizeSchema = z.object({
  width: z.number(),
  height: z.number(),
});

const expectedSchema = z.object({
  text: z.string(),
  mustContain: z.array(z.string()).readonly(),
  links: z.array(z.string()).readonly(),
  ignoreRects: z.array(targetPixelRectSchema.readonly()).readonly(),
  size: cssSizeSchema.readonly(),
  fonts: z.array(z.string()).readonly(),
});

export type TargetPixelRect = Readonly<z.infer<typeof targetPixelRectSchema>>;

export type CssSize = Readonly<z.infer<typeof cssSizeSchema>>;

export type Expected = Readonly<z.infer<typeof expectedSchema>>;

export interface Golden {
  readonly refPngPath: string;
  readonly expected: Expected;
}

export const refPngPath = (name: FixtureName) =>
  path.join(FIXTURES_DIR, `${name}.ref.png`);

export const expectedJsonPath = (name: FixtureName) =>
  path.join(FIXTURES_DIR, `${name}.expected.json`);

export const REFERENCE_ENV_PATH = path.join(FIXTURES_DIR, "reference-env.json");

export const parseExpected = (json: string) =>
  expectedSchema.parse(JSON.parse(json));

export const loadGolden = (name: FixtureName) => {
  const png = refPngPath(name);
  const json = expectedJsonPath(name);

  for (const f of [png, json]) {
    if (!existsSync(f)) {
      throw new Error(`missing golden file ${f}; run \`pnpm refs:update\``);
    }
  }

  const golden: Golden = {
    refPngPath: png,
    expected: parseExpected(readFileSync(json, "utf-8")),
  };

  return golden;
};

export const serializeExpected = (expected: Expected) => {
  const ordered: Expected = {
    text: expected.text,
    mustContain: expected.mustContain,
    links: [...new Set(expected.links)].toSorted(),
    ignoreRects: expected.ignoreRects,
    size: expected.size,
    fonts: [...new Set(expected.fonts)].toSorted(),
  };

  return `${JSON.stringify(ordered, null, 2)}\n`;
};
