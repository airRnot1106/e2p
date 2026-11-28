import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import type { Browser } from "@playwright/test";
import { z } from "zod";

import { REFERENCE_ENV_PATH } from "./golden.ts";

const referenceEnvSchema = z.object({
  os: z.string(),
  chromium: z.string(),
  playwright: z.string(),
});

const packageVersionSchema = z.object({ version: z.string() });

export type ReferenceEnv = Readonly<z.infer<typeof referenceEnvSchema>>;

const REFERENCE_ENV_KEYS = referenceEnvSchema.keyof().options;

const osVersion = () => {
  if (process.platform === "darwin") {
    return `macOS ${execFileSync("sw_vers", ["-productVersion"], { encoding: "utf-8" }).trim()} (${os.arch()})`;
  }

  return `${os.type()} ${os.release()} (${os.arch()})`;
};

const playwrightVersion = () => {
  const pkg = path.resolve(
    import.meta.dirname,
    "../../node_modules/@playwright/test/package.json"
  );

  return packageVersionSchema.parse(JSON.parse(readFileSync(pkg, "utf-8")))
    .version;
};

export const currentEnv = (browser: Browser) => {
  const env: ReferenceEnv = {
    os: osVersion(),
    chromium: browser.version(),
    playwright: playwrightVersion(),
  };

  return env;
};

const parseReferenceEnv = (json: string) => {
  const env: ReferenceEnv = referenceEnvSchema.parse(JSON.parse(json));

  return env;
};

export const readReferenceEnv = () =>
  existsSync(REFERENCE_ENV_PATH)
    ? parseReferenceEnv(readFileSync(REFERENCE_ENV_PATH, "utf-8"))
    : undefined;

export const envMismatches = (reference: ReferenceEnv, current: ReferenceEnv) =>
  REFERENCE_ENV_KEYS.filter((key) => reference[key] !== current[key]).map(
    (key) =>
      `${key}: references were taken on ${reference[key]}, this run uses ${current[key]}`
  );
