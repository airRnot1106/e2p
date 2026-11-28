import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import type { BrowserContext } from "playwright-core";

import {
  calibrationFor,
  osFamily,
  parseCalibrationOverride,
} from "../../../../../test/oracle/calibration.ts";
import {
  extensionPagePadding,
  formatPolicyVerdict,
  judgePolicy,
  NO_PADDING,
} from "../../../../../test/oracle/policy.ts";
import { FIXTURES_DIR, fixtureUrl } from "./fixture-server.ts";
import { readPdfEvidence } from "./pdf-evidence.ts";
import { takeScreenEvidence } from "./screen-evidence.ts";

const FUZZY_META =
  /<meta\s+name="e2p-fuzzy"\s+content="(?<content>[^"]*)"\s*\/?>/u;

export interface JudgeRequest {
  readonly context: BrowserContext;
  readonly pdfPath: string;
  readonly fixture: string;
  readonly target: string;
  readonly viewportWidth: number;
  readonly padded: boolean;
  readonly outDir: string;
}

const fixtureOverride = (fixture: string) =>
  parseCalibrationOverride(
    FUZZY_META.exec(readFileSync(path.join(FIXTURES_DIR, fixture), "utf-8"))
      ?.groups?.content ?? "",
    fixture
  );

export const judgeExtensionPdf = async (request: JudgeRequest) => {
  const screen = await takeScreenEvidence(
    request.context,
    fixtureUrl(request.fixture),
    request.target
  );

  const pdf = readPdfEvidence(request.pdfPath);

  const padding = request.padded
    ? extensionPagePadding(screen.size.width, request.viewportWidth)
    : NO_PADDING;

  const verdict = judgePolicy(
    { screen, pdf },
    calibrationFor(osFamily(), fixtureOverride(request.fixture)),
    padding
  );

  const text = `${formatPolicyVerdict(verdict)}\n${verdict.pass ? "PASS" : "FAIL"}\n`;

  writeFileSync(
    path.join(request.outDir, "screen-target.png"),
    screen.screenshot
  );
  writeFileSync(path.join(request.outDir, "pdf-raster.png"), pdf.raster);
  writeFileSync(path.join(request.outDir, "verdict.txt"), text);
  writeFileSync(
    path.join(request.outDir, "verdict.json"),
    `${JSON.stringify({ target: request.target, padding, screenSize: screen.size, pdfPageSize: pdf.pageSize, ...verdict }, null, 2)}\n`
  );

  return { verdict, text };
};
