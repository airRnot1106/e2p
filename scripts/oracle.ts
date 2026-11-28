import { existsSync } from "node:fs";

import { startFixtureServer } from "../test/fixture-server.ts";
import { calibrationFor, osFamily } from "../test/oracle/calibration.ts";
import { loadFixture } from "../test/oracle/fixture-catalog.ts";
import { judge } from "../test/oracle/judge.ts";
import { launchBrowser, newContext } from "../test/oracle/page.ts";
import { formatPolicyVerdict } from "../test/oracle/policy.ts";
import {
  recordClosedShadowRoots,
  takeScreenEvidence,
} from "../test/oracle/screen-evidence.ts";

const [pdfPath, name] = process.argv.slice(2);

if (
  pdfPath === undefined ||
  pdfPath === "" ||
  name === undefined ||
  name === ""
) {
  console.error("usage: pnpm oracle <pdf> <fixture-name>");
  process.exit(2);
}

if (!existsSync(pdfPath)) {
  console.error(`no such file: ${pdfPath}`);
  process.exit(2);
}

const screenEvidenceOf = async (url: string) => {
  const server = await startFixtureServer();
  const browser = await launchBrowser();

  try {
    const context = await recordClosedShadowRoots(await newContext(browser));

    return await takeScreenEvidence(context, url);
  } finally {
    await browser.close();
    await server.close();
  }
};

try {
  const fixture = loadFixture(name);
  const screen = await screenEvidenceOf(fixture.url);

  const verdict = judge(
    pdfPath,
    screen,
    calibrationFor(osFamily(), fixture.calibrationOverride)
  );

  console.log(formatPolicyVerdict(verdict));
  console.log(verdict.pass ? "PASS" : "FAIL");
  process.exit(verdict.pass ? 0 : 1);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(2);
}
