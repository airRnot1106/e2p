import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import type { Browser, BrowserContext } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { startFixtureServer } from "../fixture-server.ts";
import type { FixtureServer } from "../fixture-server.ts";
import { capture, DEFAULT_CAPTURE } from "./capture.ts";
import { currentEnv, envMismatches, readReferenceEnv } from "./env.ts";
import { listFixtures, SECONDARY_ORIGIN } from "./fixture-catalog.ts";
import type { Fixture } from "./fixture-catalog.ts";
import { loadGolden } from "./golden.ts";
import { createJudgePool } from "./judge-pool.ts";
import type { JudgePool } from "./judge-pool.ts";
import { formatCheck } from "./judge.ts";
import type { Check } from "./judge.ts";
import { KNOWN_MISSES, mutationsFor } from "./mutations.ts";
import type { Mutation } from "./mutations.ts";
import { launchBrowser, newContext } from "./page.ts";
import { assertToolsAvailable } from "./tools.ts";

const OUT_DIR = path.resolve("test-results/oracle");

let server: FixtureServer;
let browser: Browser;
let context: BrowserContext;
let pool: JudgePool;

const captureAndJudge = async (fixture: Fixture, mutation?: Mutation) => {
  const page = await context.newPage();
  let pdf: Uint8Array;

  try {
    pdf = await capture(
      page,
      fixture.url,
      { ...DEFAULT_CAPTURE, ...mutation?.options },
      mutation?.change
    );
  } finally {
    await page.close();
  }

  const pdfPath = path.join(
    OUT_DIR,
    `${fixture.name}__${mutation?.id ?? "good"}.pdf`
  );

  writeFileSync(pdfPath, pdf);

  return await pool.judge(pdfPath, fixture, loadGolden(fixture.name));
};

const report = (checks: readonly Check[]) => checks.map(formatCheck).join("\n");

const outcome = (pass: boolean, detail: string) => ({ pass, detail });

const fixtures = listFixtures();

const findFixture = (name: string) => {
  const fixture = fixtures.find((f) => f.name === name);

  if (!fixture) {
    throw new Error(`missing fixture ${name}`);
  }

  return fixture;
};

const caughtByCheck = (checks: readonly Check[], mutation: Mutation) => {
  const caught = checks.find((c) => c.kind === mutation.caughtBy);

  if (!caught) {
    throw new Error(`the verdict has no ${mutation.caughtBy} check`);
  }

  return caught;
};

const TIMEOUT = { timeout: 120_000 };

const mutantCases = fixtures.flatMap((f) =>
  mutationsFor(f.name).map((m) => [`${f.name}/${m.id}` as const, f, m] as const)
);

const knownMissCases = mutantCases.filter(([key]) => KNOWN_MISSES.has(key));

const caughtMutantCases = mutantCases.filter(([key]) => !KNOWN_MISSES.has(key));

describe("the element PDF oracle", () => {
  beforeAll(async () => {
    assertToolsAvailable();
    mkdirSync(OUT_DIR, { recursive: true });
    server = await startFixtureServer();
    browser = await launchBrowser();
    const reference = readReferenceEnv();

    if (!reference) {
      throw new Error(
        "missing test/fixtures/reference-env.json; run `pnpm refs:update`"
      );
    }

    const mismatches = envMismatches(reference, currentEnv(browser));

    if (mismatches.length) {
      throw new Error(
        `the golden files do not apply to this environment:\n${mismatches.join("\n")}\nrun \`pnpm refs:update\` here and review its summary`
      );
    }

    context = await newContext(browser);
    pool = createJudgePool();
  });

  afterAll(async () => {
    await pool?.close();
    await browser?.close();
    await server?.close();
  });

  describe.concurrent("a PDF from the reference capturer", TIMEOUT, () => {
    it.for(fixtures.map((f) => [f.name, f] as const))(
      "passes on %s",
      async ([, fixture]) => {
        const verdict = await captureAndJudge(fixture);

        expect(outcome(verdict.pass, report(verdict.checks))).toMatchObject({
          pass: true,
        });
      }
    );
  });

  describe("the cross-origin iframe", () => {
    it("is served from the second origin and its text reaches the PDF", async () => {
      const fixture = findFixture("iframe-cross");
      const page = await context.newPage();

      try {
        await page.goto(fixture.url, { waitUntil: "load" });

        const frame = page
          .frames()
          .find((f) => f.url().startsWith(`${SECONDARY_ORIGIN}/`));

        await expect(frame?.locator("body").textContent()).resolves.toContain(
          "IFRAME CONTENT"
        );
      } finally {
        await page.close();
      }

      expect(loadGolden(fixture.name).expected.mustContain).toContain(
        "IFRAME CONTENT"
      );
    });
  });

  describe.concurrent("a mutant PDF", TIMEOUT, () => {
    it.for(knownMissCases)(
      "is still missed on %s",
      async ([key, fixture, mutation]) => {
        const verdict = await captureAndJudge(fixture, mutation);
        const caught = caughtByCheck(verdict.checks, mutation);

        expect(
          outcome(
            caught.pass,
            `${key} is listed in KNOWN_MISSES but is now caught; remove the entry`
          )
        ).toMatchObject({ pass: true });
      }
    );

    it.for(caughtMutantCases)("fails on %s", async ([, fixture, mutation]) => {
      const verdict = await captureAndJudge(fixture, mutation);
      const caught = caughtByCheck(verdict.checks, mutation);

      expect(outcome(verdict.pass, report(verdict.checks))).toMatchObject({
        pass: false,
      });
      expect(
        outcome(
          caught.pass,
          `expected the ${mutation.caughtBy} check to fail\n${report(verdict.checks)}`
        )
      ).toMatchObject({ pass: false });
    });
  });
});
