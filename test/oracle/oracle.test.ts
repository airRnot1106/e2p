import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Browser, BrowserContext } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { type FixtureServer, startFixtureServer } from "../fixture-server.ts";
import { capture, DEFAULT_CAPTURE } from "./capture.ts";
import { type Fixture, listFixtures, SECONDARY_ORIGIN } from "./fixture.ts";
import { loadGolden } from "./golden.ts";
import { createJudgePool, type JudgePool } from "./judge-pool.ts";
import { type Check, formatCheck } from "./judge.ts";
import { KNOWN_MISSES, type Mutation, mutationsFor } from "./mutations.ts";
import { launchBrowser, newContext } from "./page.ts";
import { assertToolsAvailable } from "./tools.ts";
import { currentEnv, envMismatches, readReferenceEnv } from "./env.ts";

const OUT_DIR = path.resolve("test-results/oracle");

let server: FixtureServer;
let browser: Browser;
let context: BrowserContext;
let pool: JudgePool;

beforeAll(async () => {
  assertToolsAvailable();
  mkdirSync(OUT_DIR, { recursive: true });
  server = await startFixtureServer();
  browser = await launchBrowser();
  const reference = readReferenceEnv();
  if (!reference) throw new Error("missing test/fixtures/reference-env.json; run `pnpm refs:update`");
  const mismatches = envMismatches(reference, currentEnv(browser));
  if (mismatches.length) {
    throw new Error(`the golden files do not apply to this environment:\n${mismatches.join("\n")}\nrun \`pnpm refs:update\` here and review its summary`);
  }
  context = await newContext(browser);
  pool = createJudgePool();
});

afterAll(async () => {
  await pool?.close();
  await browser?.close();
  await server?.close();
});

async function captureAndJudge(fixture: Fixture, mutation?: Mutation) {
  const page = await context.newPage();
  let pdf: Uint8Array;
  try {
    pdf = await capture(page, fixture.url, { ...DEFAULT_CAPTURE, ...mutation?.options }, mutation?.change);
  } finally {
    await page.close();
  }
  const pdfPath = path.join(OUT_DIR, `${fixture.name}__${mutation?.id ?? "good"}.pdf`);
  writeFileSync(pdfPath, pdf);
  return pool.judge(pdfPath, fixture, loadGolden(fixture.name));
}

const report = (checks: readonly Check[]) => checks.map(formatCheck).join("\n");

const fixtures = listFixtures();

const TIMEOUT = { timeout: 120_000 };

describe.concurrent("a PDF from the reference capturer", TIMEOUT, () => {
  test.for(fixtures.map((f) => [f.name, f] as const))("passes on %s", async ([, fixture]) => {
    const verdict = await captureAndJudge(fixture);
    expect(verdict.pass, report(verdict.checks)).toBe(true);
  });
});

describe("the cross-origin iframe", () => {
  test("is served from the second origin and its text reaches the PDF", async () => {
    const fixture = fixtures.find((f) => f.name === "iframe-cross")!;
    const page = await context.newPage();
    try {
      await page.goto(fixture.url, { waitUntil: "load" });
      const frame = page.frames().find((f) => f.url().startsWith(`${SECONDARY_ORIGIN}/`));
      expect(await frame?.locator("body").innerText()).toContain("IFRAME CONTENT");
    } finally {
      await page.close();
    }
    expect(loadGolden(fixture.name).expected.mustContain).toContain("IFRAME CONTENT");
  });
});

const mutantCases = fixtures.flatMap((f) => mutationsFor(f.name).map((m) => [`${f.name}/${m.id}` as const, f, m] as const));

describe.concurrent("a mutant PDF", TIMEOUT, () => {
  test.for(mutantCases)("fails on %s", async ([key, fixture, mutation]) => {
    const verdict = await captureAndJudge(fixture, mutation);
    const caught = verdict.checks.find((c) => c.kind === mutation.caughtBy)!;
    if (KNOWN_MISSES.has(key)) {
      expect(caught.pass, `${key} is listed in KNOWN_MISSES but is now caught; remove the entry`).toBe(true);
      return;
    }
    expect(verdict.pass, report(verdict.checks)).toBe(false);
    expect(caught.pass, `expected the ${mutation.caughtBy} check to fail\n${report(verdict.checks)}`).toBe(false);
  });
});
