import { existsSync } from "node:fs";

import { loadFixture } from "../test/oracle/fixture-catalog.ts";
import { loadGolden } from "../test/oracle/golden.ts";
import { formatCheck, judge } from "../test/oracle/judge.ts";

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

try {
  const fixture = loadFixture(name);
  const verdict = judge(pdfPath, fixture, loadGolden(fixture.name));

  for (const check of verdict.checks) {
    console.log(formatCheck(check));
  }

  console.log(verdict.pass ? "PASS" : "FAIL");
  process.exit(verdict.pass ? 0 : 1);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(2);
}
