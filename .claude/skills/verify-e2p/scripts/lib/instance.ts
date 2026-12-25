import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

import { chromium } from "playwright-core";
import type { BrowserContext, Worker } from "playwright-core";
import { z } from "zod";

export const REPO_ROOT = path.resolve(import.meta.dirname, "../../../../..");
export const OUT_ROOT = path.join(REPO_ROOT, "test-results/verify-e2p");
export const EVIDENCE_ROOT = path.join(OUT_ROOT, "evidence");
export const STATE_FILE = path.join(OUT_ROOT, "instance.json");
export const EXTENSION_DIR = path.join(REPO_ROOT, ".output/chrome-mv3-e2e");

export const E2E_HOST_PERMISSIONS = [
  "http://localhost/*",
  "http://127.0.0.1/*",
];

const EXTENSION_ID_LENGTH = 32;
const HEX_RADIX = 16;
const LOWERCASE_A = 97;

export const unpackedExtensionId = (dir: string) =>
  createHash("sha256")
    .update(dir)
    .digest("hex")
    .slice(0, EXTENSION_ID_LENGTH)
    .split("")
    .map((digit) =>
      String.fromCodePoint(LOWERCASE_A + Number.parseInt(digit, HEX_RADIX))
    )
    .join("");

export const BACKGROUND_URL = `chrome-extension://${unpackedExtensionId(EXTENSION_DIR)}/background.js`;
const SERVICE_WORKER_TIMEOUT_MS = 10_000;
const SERVICE_WORKER_POLL_MS = 100;

const stateSchema = z.object({
  profileDir: z.string(),
  chromiumPid: z.number().int().positive(),
  serverPid: z.number().int().positive(),
  cdpPort: z.number().int().positive(),
  headless: z.boolean(),
  startedAt: z.string(),
  backgroundSha256: z.string(),
});

export type InstanceState = z.infer<typeof stateSchema>;

export const writeState = (state: InstanceState) => {
  mkdirSync(OUT_ROOT, { recursive: true });
  writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);
};

export const readState = () => {
  if (!existsSync(STATE_FILE)) {
    throw new Error(
      `no instance: ${STATE_FILE} is missing, run scripts/launch.ts first`
    );
  }

  return stateSchema.parse(JSON.parse(readFileSync(STATE_FILE, "utf-8")));
};

export const builtBackgroundSha256 = () =>
  createHash("sha256")
    .update(readFileSync(path.join(EXTENSION_DIR, "background.js")))
    .digest("hex");

export const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
};

const STOP_TIMEOUT_MS = 5000;
const STOP_POLL_MS = 100;

export const sleep = async (ms: number) => {
  const { promise, resolve } = Promise.withResolvers<undefined>();

  setTimeout(resolve, ms);
  await promise;
};

const waitForExit = async (
  pid: number,
  deadline = Date.now() + STOP_TIMEOUT_MS
) => {
  if (!isAlive(pid) || Date.now() > deadline) {
    return !isAlive(pid);
  }

  await sleep(STOP_POLL_MS);

  return await waitForExit(pid, deadline);
};

const signalGroup = (pid: number, signal: NodeJS.Signals) => {
  if (isAlive(pid)) {
    process.kill(-pid, signal);
  }
};

export const stopProcessGroup = async (name: string, pid: number) => {
  if (!isAlive(pid)) {
    console.log(`${name} (pid ${pid}) was not running`);

    return;
  }

  signalGroup(pid, "SIGTERM");

  if (!(await waitForExit(pid))) {
    signalGroup(pid, "SIGKILL");
  }

  console.log(`stopped ${name} (pid ${pid} and its process group)`);
};

export const cdpEndpoint = (state: InstanceState) =>
  `http://127.0.0.1:${state.cdpPort}`;

export const connect = async (state: InstanceState) => {
  const browser = await chromium.connectOverCDP(cdpEndpoint(state));
  const [context] = browser.contexts();

  if (!context) {
    await browser.close();
    throw new Error("the browser has no default context");
  }

  return { browser, context };
};

const runningExtensionWorker = (context: BrowserContext) =>
  context.serviceWorkers().find((worker) => worker.url() === BACKGROUND_URL);

const waitForExtensionWorker = async (context: BrowserContext) => {
  const deadline = Date.now() + SERVICE_WORKER_TIMEOUT_MS;

  while (Date.now() < deadline) {
    const worker = runningExtensionWorker(context);

    if (worker) {
      return worker;
    }

    // oxlint-disable-next-line no-await-in-loop -- each look at the list waits for the one before
    await sleep(SERVICE_WORKER_POLL_MS);
  }

  throw new Error(
    `the extension's service worker did not start within ${SERVICE_WORKER_TIMEOUT_MS} ms`
  );
};

// WARNING: a worker that starts by itself between the connection and the wake-up emits no later serviceworker event, so the wake-up polls the list
const wakeExtensionWorker = async (context: BrowserContext) => {
  const page = await context.newPage();

  try {
    const cdp = await context.newCDPSession(page);

    await cdp.send("ServiceWorker.enable");
    await cdp.send("ServiceWorker.startWorker", {
      scopeURL: new URL("/", BACKGROUND_URL).href,
    });

    return await waitForExtensionWorker(context);
  } finally {
    await page.close();
  }
};

// WARNING: Chrome stops an idle MV3 service worker after about 30 seconds, and a CDP connection does not see a stopped one
export const extensionWorker = async (context: BrowserContext) => {
  const worker: Worker =
    runningExtensionWorker(context) ?? (await wakeExtensionWorker(context));

  return worker;
};

const extensionFactsSchema = z.object({
  manifest: z.object({ host_permissions: z.array(z.string()).optional() }),
  hasStartHook: z.boolean(),
});

export const extensionFacts = async (worker: Worker) => {
  const facts = extensionFactsSchema.parse(
    await worker.evaluate(() => {
      const manifest: unknown = chrome.runtime.getManifest();

      return {
        manifest,
        hasStartHook: globalThis.e2pStartSession !== undefined,
      };
    })
  );

  const hostPermissions = facts.manifest.host_permissions ?? [];

  return {
    hostPermissions,
    hasStartHook: facts.hasStartHook,
    isE2eBuild:
      facts.hasStartHook &&
      JSON.stringify(hostPermissions) === JSON.stringify(E2E_HOST_PERMISSIONS),
  };
};

export const evidenceDir = (journey: string) => {
  const stamp = new Date().toISOString().replaceAll(/[:.]/gu, "-");
  const dir = path.join(EVIDENCE_ROOT, `${stamp}-${journey}`);

  mkdirSync(dir, { recursive: true });

  return dir;
};
