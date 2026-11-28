import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import type { Browser, BrowserContext } from "@playwright/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { startFixtureServer } from "../fixture-server.ts";
import type { FixtureServer } from "../fixture-server.ts";
import { calibrationFor, osFamily } from "./calibration.ts";
import { capture, DEFAULT_CAPTURE } from "./capture.ts";
import type { CaptureOptions, DomChange } from "./capture.ts";
import type { ScreenEvidence } from "./evidence.ts";
import { expectedFailures, settled } from "./expected-failures.ts";
import { listFixtures, SECONDARY_ORIGIN } from "./fixture-catalog.ts";
import type { Fixture } from "./fixture-catalog.ts";
import { createJudgePool } from "./judge-pool.ts";
import type { JudgePool } from "./judge-pool.ts";
import {
  FIXTURES_WITH_LINKS,
  mutationsFor,
  REFERENCE_IMAGE_ORACLE_CHECK_CLAUSES,
} from "./mutations.ts";
import type { Mutation } from "./mutations.ts";
import { launchBrowser, newContext } from "./page.ts";
import { CLAUSE_IDS, failingClauses, formatPolicyVerdict } from "./policy.ts";
import type { ClauseId, PolicyVerdict } from "./policy.ts";
import {
  recordClosedShadowRoots,
  takeScreenEvidence,
} from "./screen-evidence.ts";
import type { ShadowRecordingContext } from "./screen-evidence.ts";
import { assertToolsAvailable } from "./tools.ts";
import {
  pinRegressions,
  readReferenceImageOracleVerdicts,
} from "./verdict-pins.ts";
import { normalizeText } from "./word-match.ts";

const OUT_DIR = path.resolve("test-results/oracle");
const os = osFamily();

let server: FixtureServer;
let browser: Browser;
let captureContext: BrowserContext;
let screenContext: ShadowRecordingContext;
let pool: JudgePool;

const screens = new Map<string, Promise<ScreenEvidence>>();
const captures = new Map<string, Promise<Uint8Array>>();
const liveVerdicts = new Map<string, PolicyVerdict>();
const liveFailures = new Map<string, readonly ClauseId[]>();

const screenOf = async (fixture: Fixture) => {
  const cached = screens.get(fixture.name);

  if (cached) {
    return await cached;
  }

  const taken = takeScreenEvidence(screenContext, fixture.url);

  screens.set(fixture.name, taken);

  return await taken;
};

const captureFresh = async (
  fixture: Fixture,
  options: Partial<CaptureOptions> = {},
  change?: DomChange
) => {
  const page = await captureContext.newPage();

  try {
    return await capture(
      page,
      fixture.url,
      { ...DEFAULT_CAPTURE, ...options },
      change
    );
  } finally {
    await page.close();
  }
};

const captureShared = async (fixture: Fixture, mutation?: Mutation) => {
  const key = `${fixture.name}/${JSON.stringify(mutation?.options ?? {})}/${mutation?.change?.toString() ?? ""}`;
  const cached = captures.get(key);

  if (cached) {
    return await cached;
  }

  const captured = captureFresh(fixture, mutation?.options, mutation?.change);

  captures.set(key, captured);

  return await captured;
};

const writePdf = (name: string, pdf: Uint8Array) => {
  const pdfPath = path.join(OUT_DIR, `${name}.pdf`);

  writeFileSync(pdfPath, pdf);

  return pdfPath;
};

const caseKey = (fixture: Fixture, mutation?: Mutation) =>
  `${fixture.name}/${mutation?.id ?? "good"}`;

const pdfOf = async (fixture: Fixture, mutation?: Mutation) => {
  const captured = await captureShared(fixture, mutation);

  const pdf = mutation?.transform
    ? await mutation.transform(captured)
    : captured;

  return writePdf(caseKey(fixture, mutation).replace("/", "__"), pdf);
};

const calibrationOf = (fixture: Fixture) =>
  calibrationFor(os, fixture.calibrationOverride);

const judgeCase = async (fixture: Fixture, mutation?: Mutation) => {
  const [pdfPath, screen] = await Promise.all([
    pdfOf(fixture, mutation),
    screenOf(fixture),
  ]);

  const verdict = await pool.judge(pdfPath, screen, calibrationOf(fixture));
  const key = caseKey(fixture, mutation);

  liveVerdicts.set(key, verdict);
  liveFailures.set(key, failingClauses(verdict));

  return verdict;
};

const fixtures = listFixtures();

const findFixture = (name: string) => {
  const fixture = fixtures.find((f) => f.name === name);

  if (!fixture) {
    throw new Error(`missing fixture ${name}`);
  }

  return fixture;
};

const TIMEOUT = { timeout: 120_000 };

const mutantCases = fixtures.flatMap((f) =>
  mutationsFor(f.name).map((m) => [`${f.name}/${m.id}` as const, f, m] as const)
);

const fixtureCases = fixtures.map((f) => [f.name, f] as const);

const scrollElsewhere: DomChange = () => {
  scrollTo(0, document.documentElement.scrollHeight);
};

const moveWithinPage: DomChange = (t) => {
  const spacer = document.createElement("div");

  spacer.style.height = "137px";
  t.before(spacer);
  t.style.marginLeft = "41px";
};

const METAMORPHIC_CHANGES = [
  ["captured a second time", undefined],
  ["captured after scrolling the page elsewhere", scrollElsewhere],
  ["captured after moving the target within the page", moveWithinPage],
] as const;

const metamorphicCases = METAMORPHIC_CHANGES.flatMap(([label, change], i) =>
  fixtures.map(
    (f) => [`${f.name} ${label}`, f, change, `metamorphic-${i}`] as const
  )
);

describe("the element PDF oracle", () => {
  beforeAll(async () => {
    assertToolsAvailable();
    mkdirSync(OUT_DIR, { recursive: true });
    server = await startFixtureServer();
    browser = await launchBrowser();
    captureContext = await newContext(browser);
    screenContext = await recordClosedShadowRoots(await newContext(browser));
    pool = createJudgePool();
  });

  afterAll(async () => {
    writeFileSync(
      path.join(OUT_DIR, "verdicts.json"),
      `${JSON.stringify(
        Object.fromEntries(
          [...liveVerdicts].toSorted(([a], [b]) => a.localeCompare(b))
        ),
        null,
        2
      )}\n`
    );
    await pool?.close();
    await browser?.close();
    await server?.close();
  });

  describe.concurrent("a PDF from the reference capturer", TIMEOUT, () => {
    it.for(fixtureCases)("meets every clause on %s", async ([, fixture]) => {
      const verdict = await judgeCase(fixture);

      expect({
        failing: failingClauses(verdict),
        report: formatPolicyVerdict(verdict),
      }).toMatchObject({ failing: [] });
    });
  });

  describe("the screen evidence", TIMEOUT, () => {
    it("reads the cross-origin iframe, served from the second origin", async () => {
      const fixture = findFixture("iframe-cross");
      const page = await screenContext.newPage();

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

      const screen = await screenOf(fixture);

      expect(screen.mustContain).toContain("IFRAME CONTENT");
      expect(screen.chars.map((c) => c.char).join("")).toContain(
        normalizeText("IFRAME CONTENT")
      );
    });

    it("reads closed shadow roots", async () => {
      const screen = await screenOf(findFixture("shadow"));

      expect(screen.chars.map((c) => c.char).join("")).toContain(
        normalizeText("CLOSED SHADOW")
      );
    });

    it("leaves out text inside a transparent wrapper", async () => {
      const screen = await screenOf(findFixture("shadow"));

      expect(screen.chars.map((c) => c.char).join("")).not.toContain(
        normalizeText("TRANSPARENT WRAPPER")
      );
    });

    it("finds links exactly on the fixtures the link mutations name", async () => {
      const linkCounts = await Promise.all(
        fixtures.map(async (f) => {
          const screen = await screenOf(f);

          return { name: f.name, links: screen.links.length };
        })
      );

      expect(
        linkCounts
          .filter((f) => f.links > 0)
          .map((f) => f.name)
          .toSorted((a, b) => a.localeCompare(b))
      ).toStrictEqual(
        [...FIXTURES_WITH_LINKS].toSorted((a, b) => a.localeCompare(b))
      );
    });
  });

  describe.concurrent("a mutant PDF", TIMEOUT, () => {
    it.for(mutantCases)(
      "fails exactly the expected clauses on %s",
      async ([, fixture, mutation]) => {
        const verdict = await judgeCase(fixture, mutation);

        const expected = expectedFailures(fixture.name, mutation, os);

        expect({
          failing: settled(failingClauses(verdict), expected),
          report: formatPolicyVerdict(verdict),
        }).toMatchObject({ failing: settled(expected.fails, expected) });
      }
    );
  });

  describe("the mutation table", () => {
    it("expects every realistic mutant to fail a clause that took over the check that caught it", () => {
      const misses = mutantCases.flatMap(([key, fixture, mutation]) => {
        if (mutation.kind !== "realistic") {
          return [];
        }

        const clauses = REFERENCE_IMAGE_ORACLE_CHECK_CLAUSES[mutation.caughtBy];

        const { fails, unsettled } = expectedFailures(
          fixture.name,
          mutation,
          os
        );

        return clauses.some((c) => fails.includes(c) && !unsettled.includes(c))
          ? []
          : [key];
      });

      expect(misses).toStrictEqual([]);
    });

    it("has, for every clause, a mutant that fails only that clause on every fixture it applies to", () => {
      expect(liveFailures.size).toBe(fixtures.length + mutantCases.length);

      const casesByMutation = Map.groupBy(mutantCases, (c) => c[2].id);

      const isolated = new Set(
        [...casesByMutation.values()].flatMap((cases) => {
          const sets = cases.map(([key]) => liveFailures.get(key) ?? []);
          const clause = sets[0]?.[0];

          return clause !== undefined &&
            sets.every((s) => s.length === 1 && s[0] === clause)
            ? [clause]
            : [];
        })
      );

      expect(CLAUSE_IDS.filter((c) => !isolated.has(c))).toStrictEqual([]);
    });
  });

  describe("the verdict pins", () => {
    it("still pass every good PDF and still fail every old mutant on a clause that took over its failing check", () => {
      expect(
        pinRegressions(readReferenceImageOracleVerdicts(), liveFailures)
      ).toStrictEqual([]);
    });
  });

  describe.concurrent("a capture of the same target", TIMEOUT, () => {
    it.for(metamorphicCases)(
      "gives equivalent evidence when %s",
      async ([, fixture, change, name]) => {
        const [basePath, screen] = await Promise.all([
          pdfOf(fixture),
          screenOf(fixture),
        ]);

        const otherPath = writePdf(
          `${fixture.name}__${name}`,
          await captureFresh(fixture, {}, change)
        );

        const calibration = calibrationOf(fixture);

        const [equivalence, verdict] = await Promise.all([
          pool.compare(basePath, otherPath, screen, calibration),
          pool.judge(otherPath, screen, calibration),
        ]);

        expect({
          differences: equivalence.differences,
          failing: failingClauses(verdict),
        }).toStrictEqual({ differences: [], failing: [] });
      }
    );
  });
});
