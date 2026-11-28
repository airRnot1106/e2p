import { existsSync, readFileSync, writeFileSync } from "node:fs";

import type { Browser, BrowserContext } from "@playwright/test";
import { PNG } from "pngjs";

import { startFixtureServer } from "../test/fixture-server.ts";
import {
  currentEnv,
  envMismatches,
  readReferenceEnv,
} from "../test/oracle/env.ts";
import { listFixtures } from "../test/oracle/fixture-catalog.ts";
import type { Fixture } from "../test/oracle/fixture-catalog.ts";
import {
  expectedJsonPath,
  parseExpected,
  REFERENCE_ENV_PATH,
  refPngPath,
  serializeExpected,
} from "../test/oracle/golden.ts";
import type { Expected, TargetPixelRect } from "../test/oracle/golden.ts";
import { launchBrowser, newContext } from "../test/oracle/page.ts";
import { takeReference } from "../test/oracle/reference.ts";
import { compareBanded } from "../test/oracle/visual.ts";

const summarizeExpected = (before: Expected | undefined, after: Expected) => {
  if (!before) {
    return ["expected.json: new"];
  }

  const lines: string[] = [];

  if (before.text !== after.text) {
    lines.push(`text: ${before.text.length} → ${after.text.length} chars`);
  }

  const setDiff = (
    label: string,
    a: readonly string[],
    b: readonly string[]
  ) => {
    const added = b.filter((x) => !a.includes(x));
    const removed = a.filter((x) => !b.includes(x));

    if (added.length > 0 || removed.length > 0) {
      lines.push(
        `${label}: +${JSON.stringify(added)} -${JSON.stringify(removed)}`
      );
    }
  };

  setDiff("mustContain", before.mustContain, after.mustContain);
  setDiff("links", before.links, after.links);
  setDiff("fonts", before.fonts, after.fonts);

  if (
    JSON.stringify(before.ignoreRects) !== JSON.stringify(after.ignoreRects)
  ) {
    lines.push(
      `ignoreRects: ${JSON.stringify(before.ignoreRects)} → ${JSON.stringify(after.ignoreRects)}`
    );
  }

  if (JSON.stringify(before.size) !== JSON.stringify(after.size)) {
    lines.push(
      `size: ${before.size.width}×${before.size.height} → ${after.size.width}×${after.size.height} CSS px`
    );
  }

  return lines.map((l) => `expected.json ${l}`);
};

const pngSummary = (p: PNG, bytes: Buffer) =>
  `${p.width}×${p.height} px, ${(bytes.length / 1024).toFixed(0)} KiB`;

const sameOutsideIgnored = (
  a: PNG,
  b: PNG,
  ignore: readonly TargetPixelRect[]
) => {
  if (a.width !== b.width || a.height !== b.height) {
    return false;
  }

  const ignored = (x: number, y: number) =>
    ignore.some(
      (r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height
    );

  for (let i = 0; i < a.width * a.height; i += 1) {
    const o = i * 4;

    const same =
      a.data[o] === b.data[o] &&
      a.data[o + 1] === b.data[o + 1] &&
      a.data[o + 2] === b.data[o + 2] &&
      a.data[o + 3] === b.data[o + 3];

    if (!same && !ignored(i % a.width, Math.floor(i / a.width))) {
      return false;
    }
  }

  return true;
};

const comparePng = (
  beforeBytes: Buffer | undefined,
  afterBytes: Buffer,
  expected: Expected
) => {
  const after = PNG.sync.read(afterBytes);

  if (!beforeBytes) {
    return {
      changed: true,
      line: `ref.png: new (${pngSummary(after, afterBytes)})`,
    };
  }

  if (beforeBytes.equals(afterBytes)) {
    return { changed: false, line: "" };
  }

  const before = PNG.sync.read(beforeBytes);

  if (sameOutsideIgnored(before, after, expected.ignoreRects)) {
    return { changed: false, line: "" };
  }

  const { overall, worstBand } = compareBanded(
    before,
    after,
    expected.ignoreRects
  );

  return {
    changed: true,
    line: `ref.png: ${pngSummary(before, beforeBytes)} → ${pngSummary(after, afterBytes)}, banded diff ${overall.toFixed(4)} (worst band ${worstBand.toFixed(4)})`,
  };
};

const updateFixture = async (context: BrowserContext, fixture: Fixture) => {
  const page = await context.newPage();
  const { png, expected } = await takeReference(page, fixture.url);

  await page.close();

  const jsonPath = expectedJsonPath(fixture.name);
  const pngPath = refPngPath(fixture.name);

  const beforeJson = existsSync(jsonPath)
    ? readFileSync(jsonPath, "utf-8")
    : undefined;

  const afterJson = serializeExpected(expected);

  const jsonLines =
    beforeJson === afterJson
      ? []
      : summarizeExpected(
          beforeJson === undefined || beforeJson === ""
            ? undefined
            : parseExpected(beforeJson),
          expected
        );

  const pngResult = comparePng(
    existsSync(pngPath) ? readFileSync(pngPath) : undefined,
    png,
    expected
  );

  if (beforeJson !== afterJson) {
    writeFileSync(jsonPath, afterJson);
  }

  if (pngResult.changed) {
    writeFileSync(pngPath, png);
  }

  const lines = [...jsonLines, ...(pngResult.changed ? [pngResult.line] : [])];

  console.log(`${fixture.name}: ${lines.length > 0 ? "changed" : "unchanged"}`);

  for (const l of lines) {
    console.log(`  ${l}`);
  }

  return lines.length > 0;
};

const updateFixtures: (
  context: BrowserContext,
  fixtures: readonly Fixture[]
) => Promise<boolean> = async (context, fixtures) => {
  const [fixture, ...rest] = fixtures;

  if (fixture === undefined) {
    return false;
  }

  const changed = await updateFixture(context, fixture);
  const changedAfter = await updateFixtures(context, rest);

  return changed || changedAfter;
};

const updateReferenceEnv = (browser: Browser, anyChange: boolean) => {
  const env = currentEnv(browser);
  const before = readReferenceEnv();
  const envChanged = !before || envMismatches(before, env).length > 0;

  if (envChanged || anyChange) {
    writeFileSync(
      REFERENCE_ENV_PATH,
      `${JSON.stringify({ ...env, date: new Date().toISOString().slice(0, 10) }, null, 2)}\n`
    );
    console.log(`reference-env.json: ${JSON.stringify(env)}`);
  } else {
    console.log("reference-env.json: unchanged");
  }

  return envChanged;
};

const server = await startFixtureServer();
const browser = await launchBrowser();

try {
  const context = await newContext(browser);
  const anyChange = await updateFixtures(context, listFixtures());
  const envChanged = updateReferenceEnv(browser, anyChange);

  console.log(
    anyChange || envChanged
      ? "References changed. Review the summary above."
      : "No changes."
  );
} finally {
  await browser.close();
  await server.close();
}
