import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

import { calibrationFor, osFamily } from "../test/oracle/calibration.ts";
import type { CalibrationOverride } from "../test/oracle/calibration.ts";
import { capture } from "../test/oracle/capture.ts";
import { judge } from "../test/oracle/judge.ts";
import { launchBrowser, newContext } from "../test/oracle/page.ts";
import { formatClauseVerdict } from "../test/oracle/policy.ts";
import type { ClauseId, ClauseVerdict } from "../test/oracle/policy.ts";
import {
  recordClosedShadowRoots,
  takeScreenEvidence,
} from "../test/oracle/screen-evidence.ts";
import type { ShadowRecordingContext } from "../test/oracle/screen-evidence.ts";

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

const REAL_SITE_OVERRIDE: CalibrationOverride = {
  graphicsOverall: 0.05,
  graphicsWorstBand: 1,
};

const INFORMATIONAL_ON_REAL_SITES: ReadonlySet<ClauseId> = new Set([
  "links-preserved",
]);

const isInformational = (c: ClauseVerdict) =>
  INFORMATIONAL_ON_REAL_SITES.has(c.id);

const formatRealSiteClause = (c: ClauseVerdict) =>
  isInformational(c)
    ? formatClauseVerdict(c).replace(` ${c.id}`, ` ${c.id} (informational)`)
    : formatClauseVerdict(c);

const outRoot = path.resolve("test-results/smoke");

const smokeSite = async (context: ShadowRecordingContext, site: Site) => {
  const dir = path.join(outRoot, site.name);

  mkdirSync(dir, { recursive: true });
  console.log(`${site.name} (${site.url})`);

  const screen = await takeScreenEvidence(context, site.url, site.selector);

  writeFileSync(path.join(dir, "screen.png"), screen.screenshot);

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

  const verdict = judge(
    pdfPath,
    screen,
    calibrationFor(osFamily(), REAL_SITE_OVERRIDE)
  );

  const pass = verdict.clauses.every((c) => c.pass || isInformational(c));

  const lines = [
    ...verdict.clauses.map(formatRealSiteClause),
    pass ? "PASS" : "FAIL",
  ];

  writeFileSync(path.join(dir, "verdict.txt"), `${lines.join("\n")}\n`);

  for (const l of lines) {
    console.log(`  ${l}`);
  }

  return pass;
};

const smokeSiteOrReport = async (
  context: ShadowRecordingContext,
  site: Site
) => {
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
  context: ShadowRecordingContext,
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
  const context = await recordClosedShadowRoots(await newContext(browser));

  failed = await countFailedSites(context, SITES);
} finally {
  await browser.close();
}

console.log(
  `${SITES.length - failed}/${SITES.length} sites passed; output in ${outRoot}`
);

process.exit(failed > 0 ? 1 : 0);
