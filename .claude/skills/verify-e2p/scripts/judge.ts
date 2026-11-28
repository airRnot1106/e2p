#!/usr/bin/env node
import { existsSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import { connect, readState } from "./lib/instance.ts";
import { judgeExtensionPdf } from "./lib/judge.ts";

const DEFAULT_VIEWPORT_WIDTH = "1280";

const { values } = parseArgs({
  options: {
    pdf: { type: "string" },
    fixture: { type: "string" },
    target: { type: "string" },
    "viewport-width": { type: "string", default: DEFAULT_VIEWPORT_WIDTH },
    "no-padding": { type: "boolean", default: false },
  },
});

const { pdf, fixture, target } = values;

if (
  pdf === undefined ||
  fixture === undefined ||
  target === undefined ||
  !existsSync(pdf)
) {
  console.error(
    "usage: judge.ts --pdf <file> --fixture <file> --target <css> [--viewport-width <px>] [--no-padding]"
  );
  process.exit(2);
}

const { browser, context } = await connect(readState());

try {
  const { verdict, text } = await judgeExtensionPdf({
    context,
    pdfPath: pdf,
    fixture,
    target,
    viewportWidth: Number(values["viewport-width"]),
    padded: !values["no-padding"],
    outDir: path.dirname(path.resolve(pdf)),
  });

  console.log(text.trimEnd());
  process.exitCode = verdict.pass ? 0 : 1;
} finally {
  await browser.close();
}
