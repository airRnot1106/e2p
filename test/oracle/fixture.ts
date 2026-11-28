import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export type FixtureName = string & { readonly __brand: "FixtureName" };

export type Fuzzy = {
  readonly maxOverall: number;
  readonly maxWorstBand: number;
  readonly minTokenCoverage: number;
};

export type Expect = { readonly pages: number };

export type Fixture = {
  readonly name: FixtureName;
  readonly url: string;
  readonly fuzzy: Fuzzy;
  readonly expect: Expect;
};

export const FIXTURES_DIR = path.resolve(import.meta.dirname, "../fixtures");
export const PRIMARY_ORIGIN = "http://localhost:8001";
export const SECONDARY_ORIGIN = "http://127.0.0.1:8002";

export function fixtureName(name: string): FixtureName {
  if (!/^[a-z0-9-]+$/.test(name)) throw new Error(`invalid fixture name: ${JSON.stringify(name)}`);
  return name as FixtureName;
}

function metaContent(html: string, name: string, file: string): string {
  const match = new RegExp(`<meta\\s+name="${name}"\\s+content="([^"]*)"\\s*>`).exec(html);
  if (!match?.[1]) throw new Error(`${file}: missing <meta name="${name}" content="...">`);
  return match[1];
}

function parsePairs(content: string, keys: readonly string[], file: string): Record<string, number> {
  const values: Record<string, number> = {};
  for (const pair of content.split(";")) {
    const [key, raw] = pair.split("=").map((s) => s.trim());
    if (!key || raw === undefined || !keys.includes(key)) throw new Error(`${file}: unexpected entry ${JSON.stringify(pair)}`);
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) throw new Error(`${file}: ${key} must be a non-negative number, got ${raw}`);
    values[key] = value;
  }
  for (const key of keys) if (!(key in values)) throw new Error(`${file}: missing ${key} in ${JSON.stringify(content)}`);
  return values;
}

export function parseFuzzy(content: string, file = "fixture"): Fuzzy {
  const v = parsePairs(content, ["visual", "band", "text"], file);
  if (v.text! > 1) throw new Error(`${file}: text is a share and must be at most 1`);
  return { maxOverall: v.visual!, maxWorstBand: v.band!, minTokenCoverage: v.text! };
}

export function parseExpect(content: string, file = "fixture"): Expect {
  const v = parsePairs(content, ["pages"], file);
  if (!Number.isInteger(v.pages) || v.pages! < 1) throw new Error(`${file}: pages must be a positive integer`);
  return { pages: v.pages! };
}

export function loadFixture(name: string): Fixture {
  const file = `${fixtureName(name)}.html`;
  const html = readFileSync(path.join(FIXTURES_DIR, file), "utf8");
  if (!html.includes("data-e2p-target")) throw new Error(`${file}: no element carries data-e2p-target`);
  return {
    name: fixtureName(name),
    url: `${PRIMARY_ORIGIN}/${file}`,
    fuzzy: parseFuzzy(metaContent(html, "e2p-fuzzy", file), file),
    expect: parseExpect(metaContent(html, "e2p-expect", file), file),
  };
}

export function listFixtures(): Fixture[] {
  return readdirSync(FIXTURES_DIR)
    .filter((f) => f.endsWith(".html") && readFileSync(path.join(FIXTURES_DIR, f), "utf8").includes("data-e2p-target"))
    .map((f) => loadFixture(f.slice(0, -".html".length)))
    .sort((a, b) => a.name.localeCompare(b.name));
}
