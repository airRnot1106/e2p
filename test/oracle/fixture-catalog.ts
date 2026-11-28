import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { parseCalibrationOverride } from "./calibration.ts";
import type { CalibrationOverride } from "./calibration.ts";

export type FixtureName = string & { readonly __brand: "FixtureName" };

export interface Fixture {
  readonly name: FixtureName;
  readonly url: string;
  readonly calibrationOverride: CalibrationOverride;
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

const metaContent = (html: string, name: string) =>
  new RegExp(
    `<meta\\s+name="${name}"\\s+content="(?<content>[^"]*)"\\s*>`,
    "u"
  ).exec(html)?.groups?.content;

export const loadFixture = (name: string) => {
  const file = `${fixtureName(name)}${HTML_EXTENSION}`;
  const html = readFileSync(path.join(FIXTURES_DIR, file), "utf-8");

  if (!html.includes("data-e2p-target")) {
    throw new Error(`${file}: no element carries data-e2p-target`);
  }

  const fixture: Fixture = {
    name: fixtureName(name),
    url: `${PRIMARY_ORIGIN}/${file}`,
    calibrationOverride: parseCalibrationOverride(
      metaContent(html, "e2p-fuzzy") ?? "",
      file
    ),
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
