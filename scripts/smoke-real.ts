import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import type { BrowserContext } from "@playwright/test";

import { capture } from "../test/oracle/capture.ts";
import { fixtureName } from "../test/oracle/fixture-catalog.ts";
import type { Fixture, Fuzzy } from "../test/oracle/fixture-catalog.ts";
import { serializeExpected } from "../test/oracle/golden.ts";
import { formatCheck, judge } from "../test/oracle/judge.ts";
import type { Check, CheckKind } from "../test/oracle/judge.ts";
import { launchBrowser, newContext } from "../test/oracle/page.ts";
import { takeReference } from "../test/oracle/reference.ts";

interface Site {
  readonly name: string;
  readonly url: string;
  readonly selector: string;
}

const SITES: readonly Site[] = [
  {
    name: "wikipedia-infobox",
    url: "https://en.wikipedia.org/wiki/TypeScript",
    selector: "table.infobox",
  },
  {
    name: "mdn-article",
    url: "https://developer.mozilla.org/en-US/docs/Web/CSS/aspect-ratio",
    selector: ".layout__body",
  },
  {
    name: "github-readme",
    url: "https://github.com/microsoft/playwright",
    selector: "article.markdown-body",
  },
];

const REAL_SITE_FUZZY: Fuzzy = {
  maxOverall: 0.05,
  maxWorstBand: 1,
  minTokenCoverage: 0.95,
};

const INFORMATIONAL_ON_REAL_SITES: ReadonlySet<CheckKind> = new Set(["links"]);

const isInformational = (c: Check) => INFORMATIONAL_ON_REAL_SITES.has(c.kind);

const formatRealSiteCheck = (c: Check) =>
  isInformational(c)
    ? formatCheck(c).replace(` ${c.kind}`, ` ${c.kind} (informational)`)
    : formatCheck(c);

const outRoot = path.resolve("test-results/smoke");

const smokeSite = async (context: BrowserContext, site: Site) => {
  const dir = path.join(outRoot, site.name);

  mkdirSync(dir, { recursive: true });
  console.log(`${site.name} (${site.url})`);

  const refPage = await context.newPage();

  const { png, expected } = await takeReference(
    refPage,
    site.url,
    site.selector
  );

  await refPage.close();

  const refPngPath = path.join(dir, "ref.png");

  writeFileSync(refPngPath, png);
  writeFileSync(path.join(dir, "expected.json"), serializeExpected(expected));

  const capPage = await context.newPage();

  const pdf = await capture(
    capPage,
    site.url,
    undefined,
    undefined,
    site.selector
  );

  await capPage.close();

  const pdfPath = path.join(dir, "capture.pdf");

  writeFileSync(pdfPath, pdf);

  const fixture: Fixture = {
    name: fixtureName(site.name),
    url: site.url,
    fuzzy: REAL_SITE_FUZZY,
    expect: { pages: 1 },
  };

  const verdict = judge(pdfPath, fixture, { refPngPath, expected });
  const pass = verdict.checks.every((c) => c.pass || isInformational(c));

  const lines = [
    ...verdict.checks.map(formatRealSiteCheck),
    pass ? "PASS" : "FAIL",
  ];

  writeFileSync(path.join(dir, "verdict.txt"), `${lines.join("\n")}\n`);

  for (const l of lines) {
    console.log(`  ${l}`);
  }

  return pass;
};

const smokeSiteOrReport = async (context: BrowserContext, site: Site) => {
  try {
    return await smokeSite(context, site);
  } catch (error) {
    console.log(
      `  ERROR ${error instanceof Error ? error.message : String(error)}`
    );

    return false;
  }
};

const countFailedSites: (
  context: BrowserContext,
  sites: readonly Site[]
) => Promise<number> = async (context, sites) => {
  const [site, ...rest] = sites;

  if (site === undefined) {
    return 0;
  }

  const pass = await smokeSiteOrReport(context, site);
  const failedAfter = await countFailedSites(context, rest);

  return (pass ? 0 : 1) + failedAfter;
};

const browser = await launchBrowser();
let failed = 0;

try {
  const context = await newContext(browser);

  failed = await countFailedSites(context, SITES);
} finally {
  await browser.close();
}

console.log(
  `${SITES.length - failed}/${SITES.length} sites passed; output in ${outRoot}`
);

process.exit(failed > 0 ? 1 : 0);
