import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Browser } from "@playwright/test";
import { REFERENCE_ENV_PATH } from "./golden.ts";

export type ReferenceEnv = { readonly os: string; readonly chromium: string; readonly playwright: string };

function osVersion(): string {
  if (process.platform === "darwin") {
    return `macOS ${execFileSync("sw_vers", ["-productVersion"], { encoding: "utf8" }).trim()} (${os.arch()})`;
  }
  return `${os.type()} ${os.release()} (${os.arch()})`;
}

function playwrightVersion(): string {
  const pkg = path.resolve(import.meta.dirname, "../../node_modules/@playwright/test/package.json");
  return (JSON.parse(readFileSync(pkg, "utf8")) as { version: string }).version;
}

export const currentEnv = (browser: Browser): ReferenceEnv => ({
  os: osVersion(),
  chromium: browser.version(),
  playwright: playwrightVersion(),
});

export function readReferenceEnv(): ReferenceEnv | undefined {
  if (!existsSync(REFERENCE_ENV_PATH)) return undefined;
  const { os, chromium, playwright } = JSON.parse(readFileSync(REFERENCE_ENV_PATH, "utf8")) as ReferenceEnv;
  return { os, chromium, playwright };
}

export function envMismatches(reference: ReferenceEnv, current: ReferenceEnv): string[] {
  return (Object.keys(reference) as (keyof ReferenceEnv)[])
    .filter((key) => reference[key] !== current[key])
    .map((key) => `${key}: references were taken on ${reference[key]}, this run uses ${current[key]}`);
}
