import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { PNG } from "pngjs";
import { startFixtureServer } from "../test/fixture-server.ts";
import { listFixtures } from "../test/oracle/fixture.ts";
import { type TargetPixelRect, type Expected, expectedJsonPath, REFERENCE_ENV_PATH, refPngPath, serializeExpected } from "../test/oracle/golden.ts";
import { launchBrowser, newContext } from "../test/oracle/page.ts";
import { takeReference } from "../test/oracle/reference.ts";
import { compareBanded } from "../test/oracle/visual.ts";

function osVersion(): string {
  if (process.platform === "darwin") {
    return `macOS ${execFileSync("sw_vers", ["-productVersion"], { encoding: "utf8" }).trim()} (${os.arch()})`;
  }
  return `${os.type()} ${os.release()} (${os.arch()})`;
}

function summarizeExpected(before: Expected | undefined, after: Expected): string[] {
  if (!before) return ["expected.json: new"];
  const lines: string[] = [];
  if (before.text !== after.text) lines.push(`text: ${before.text.length} → ${after.text.length} chars`);
  const setDiff = (label: string, a: readonly string[], b: readonly string[]) => {
    const added = b.filter((x) => !a.includes(x));
    const removed = a.filter((x) => !b.includes(x));
    if (added.length || removed.length) lines.push(`${label}: +${JSON.stringify(added)} -${JSON.stringify(removed)}`);
  };
  setDiff("mustContain", before.mustContain, after.mustContain);
  setDiff("links", before.links, after.links);
  setDiff("fonts", before.fonts, after.fonts);
  if (JSON.stringify(before.ignoreRects) !== JSON.stringify(after.ignoreRects)) {
    lines.push(`ignoreRects: ${JSON.stringify(before.ignoreRects)} → ${JSON.stringify(after.ignoreRects)}`);
  }
  if (JSON.stringify(before.size) !== JSON.stringify(after.size)) {
    lines.push(`size: ${before.size.width}×${before.size.height} → ${after.size.width}×${after.size.height} CSS px`);
  }
  return lines.map((l) => `expected.json ${l}`);
}

function comparePng(beforeBytes: Buffer | undefined, afterBytes: Buffer, expected: Expected): { changed: boolean; line: string } {
  const after = PNG.sync.read(afterBytes);
  const sizeOf = (p: PNG, bytes: Buffer) => `${p.width}×${p.height} px, ${(bytes.length / 1024).toFixed(0)} KiB`;
  if (!beforeBytes) return { changed: true, line: `ref.png: new (${sizeOf(after, afterBytes)})` };
  if (beforeBytes.equals(afterBytes)) return { changed: false, line: "" };
  const before = PNG.sync.read(beforeBytes);
  if (sameOutsideIgnored(before, after, expected.ignoreRects)) return { changed: false, line: "" };
  const { overall, worstBand } = compareBanded(before, after, expected.ignoreRects);
  return {
    changed: true,
    line: `ref.png: ${sizeOf(before, beforeBytes)} → ${sizeOf(after, afterBytes)}, banded diff ${overall.toFixed(4)} (worst band ${worstBand.toFixed(4)})`,
  };
}

function sameOutsideIgnored(a: PNG, b: PNG, ignore: readonly TargetPixelRect[]): boolean {
  if (a.width !== b.width || a.height !== b.height) return false;
  const ignored = (x: number, y: number) => ignore.some((r) => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height);
  for (let i = 0; i < a.width * a.height; i++) {
    const o = i * 4;
    const same = a.data[o] === b.data[o] && a.data[o + 1] === b.data[o + 1] && a.data[o + 2] === b.data[o + 2] && a.data[o + 3] === b.data[o + 3];
    if (!same && !ignored(i % a.width, Math.floor(i / a.width))) return false;
  }
  return true;
}

const server = await startFixtureServer();
const browser = await launchBrowser();
let anyChange = false;
try {
  const context = await newContext(browser);
  for (const fixture of listFixtures()) {
    const page = await context.newPage();
    const { png, expected } = await takeReference(page, fixture.url);
    await page.close();
    const jsonPath = expectedJsonPath(fixture.name);
    const pngPath = refPngPath(fixture.name);
    const beforeJson = existsSync(jsonPath) ? readFileSync(jsonPath, "utf8") : undefined;
    const afterJson = serializeExpected(expected);
    const jsonLines = beforeJson === afterJson ? [] : summarizeExpected(beforeJson ? (JSON.parse(beforeJson) as Expected) : undefined, expected);
    const pngResult = comparePng(existsSync(pngPath) ? readFileSync(pngPath) : undefined, png, expected);
    if (beforeJson !== afterJson) writeFileSync(jsonPath, afterJson);
    if (pngResult.changed) writeFileSync(pngPath, png);
    const lines = [...jsonLines, ...(pngResult.changed ? [pngResult.line] : [])];
    anyChange ||= lines.length > 0;
    console.log(`${fixture.name}: ${lines.length ? "changed" : "unchanged"}`);
    for (const l of lines) console.log(`  ${l}`);
  }

  const playwrightVersion = (
    JSON.parse(readFileSync(path.resolve(import.meta.dirname, "../node_modules/@playwright/test/package.json"), "utf8")) as { version: string }
  ).version;
  const env = { os: osVersion(), chromium: browser.version(), playwright: playwrightVersion };
  const before = existsSync(REFERENCE_ENV_PATH) ? (JSON.parse(readFileSync(REFERENCE_ENV_PATH, "utf8")) as Record<string, string>) : undefined;
  const envChanged = !before || Object.entries(env).some(([k, v]) => before[k] !== v);
  if (envChanged || anyChange) {
    writeFileSync(REFERENCE_ENV_PATH, `${JSON.stringify({ ...env, date: new Date().toISOString().slice(0, 10) }, null, 2)}\n`);
    console.log(`reference-env.json: ${JSON.stringify(env)}`);
  } else {
    console.log("reference-env.json: unchanged");
  }
  console.log(anyChange || envChanged ? "References changed. Review the summary above." : "No changes.");
} finally {
  await browser.close();
  await server.close();
}
