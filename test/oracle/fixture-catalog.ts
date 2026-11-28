import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export type FixtureName = string & { readonly __brand: "FixtureName" };

export interface Fuzzy {
  readonly maxOverall: number;
  readonly maxWorstBand: number;
  readonly minTokenCoverage: number;
}

export interface Expect {
  readonly pages: number;
}

export interface Fixture {
  readonly name: FixtureName;
  readonly url: string;
  readonly fuzzy: Fuzzy;
  readonly expect: Expect;
}

export const FIXTURES_DIR = path.resolve(import.meta.dirname, "../fixtures");
export const PRIMARY_ORIGIN = "http://localhost:8001";
export const SECONDARY_ORIGIN = "http://127.0.0.1:8002";

const FIXTURE_NAME_PATTERN = /^[a-z0-9-]+$/u;
const HTML_EXTENSION = ".html";

const isFixtureName = (name: string): name is FixtureName =>
  FIXTURE_NAME_PATTERN.test(name);

export const fixtureName = (name: string) => {
  if (!isFixtureName(name)) {
    throw new Error(`invalid fixture name: ${JSON.stringify(name)}`);
  }

  return name;
};

const metaContent = (html: string, name: string, file: string) => {
  const content = new RegExp(
    `<meta\\s+name="${name}"\\s+content="(?<content>[^"]*)"\\s*>`,
    "u"
  ).exec(html)?.groups?.content;

  if (content === undefined || content === "") {
    throw new Error(`${file}: missing <meta name="${name}" content="...">`);
  }

  return content;
};

const parsePairs = (content: string, keys: readonly string[], file: string) => {
  const values = new Map<string, number>();

  for (const pair of content.split(";")) {
    const [key, raw] = pair.split("=").map((s) => s.trim());

    if (
      key === undefined ||
      key === "" ||
      raw === undefined ||
      !keys.includes(key)
    ) {
      throw new Error(`${file}: unexpected entry ${JSON.stringify(pair)}`);
    }

    const value = Number(raw);

    if (!Number.isFinite(value) || value < 0) {
      throw new Error(
        `${file}: ${key} must be a non-negative number, got ${raw}`
      );
    }

    values.set(key, value);
  }

  const pairValue = (key: string) => {
    const value = values.get(key);

    if (value === undefined) {
      throw new Error(`${file}: missing ${key} in ${JSON.stringify(content)}`);
    }

    return value;
  };

  for (const key of keys) {
    pairValue(key);
  }

  return pairValue;
};

export const parseFuzzy = (content: string, file = "fixture") => {
  const value = parsePairs(content, ["visual", "band", "text"], file);

  if (value("text") > 1) {
    throw new Error(`${file}: text is a share and must be at most 1`);
  }

  const fuzzy: Fuzzy = {
    maxOverall: value("visual"),
    maxWorstBand: value("band"),
    minTokenCoverage: value("text"),
  };

  return fuzzy;
};

export const parseExpect = (content: string, file = "fixture") => {
  const pages = parsePairs(content, ["pages"], file)("pages");

  if (!Number.isInteger(pages) || pages < 1) {
    throw new Error(`${file}: pages must be a positive integer`);
  }

  const expect: Expect = { pages };

  return expect;
};

export const loadFixture = (name: string) => {
  const file = `${fixtureName(name)}${HTML_EXTENSION}`;
  const html = readFileSync(path.join(FIXTURES_DIR, file), "utf-8");

  if (!html.includes("data-e2p-target")) {
    throw new Error(`${file}: no element carries data-e2p-target`);
  }

  const fixture: Fixture = {
    name: fixtureName(name),
    url: `${PRIMARY_ORIGIN}/${file}`,
    fuzzy: parseFuzzy(metaContent(html, "e2p-fuzzy", file), file),
    expect: parseExpect(metaContent(html, "e2p-expect", file), file),
  };

  return fixture;
};

export const listFixtures = () =>
  readdirSync(FIXTURES_DIR)
    .filter(
      (f) =>
        f.endsWith(HTML_EXTENSION) &&
        readFileSync(path.join(FIXTURES_DIR, f), "utf-8").includes(
          "data-e2p-target"
        )
    )
    .map((f) => loadFixture(f.slice(0, -HTML_EXTENSION.length)))
    .toSorted((a, b) => a.name.localeCompare(b.name));
