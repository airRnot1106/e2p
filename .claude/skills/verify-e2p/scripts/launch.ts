#!/usr/bin/env node
import { execFileSync, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

import { chromium } from "playwright-core";

import { fixtureUrl, SECONDARY_ORIGIN } from "./lib/fixture-server.ts";
import {
  builtBackgroundSha256,
  connect,
  extensionFacts,
  extensionWorker,
  EXTENSION_DIR,
  isAlive,
  OUT_ROOT,
  readState,
  REPO_ROOT,
  sleep,
  STATE_FILE,
  stopProcessGroup,
  writeState,
} from "./lib/instance.ts";
import type { InstanceState } from "./lib/instance.ts";

const READY_TIMEOUT_MS = 20_000;
const POLL_MS = 200;
const VIEWPORT = "1280,900";
const DEVICE_SCALE_FACTOR = "2";

const { values } = parseArgs({
  options: {
    headed: { type: "boolean", default: false },
    "skip-build": { type: "boolean", default: false },
  },
});

const waitFor = async (
  what: string,
  ready: () => Promise<boolean>,
  deadline = Date.now() + READY_TIMEOUT_MS
) => {
  if (await ready()) {
    return;
  }

  if (Date.now() > deadline) {
    throw new Error(
      `timed out after ${READY_TIMEOUT_MS} ms waiting for ${what}`
    );
  }

  await sleep(POLL_MS);
  await waitFor(what, ready, deadline);
};

const answers = async (url: string) => {
  try {
    const response = await fetch(url);

    return response.ok;
  } catch {
    return false;
  }
};

const refuseSecondInstance = () => {
  if (!existsSync(STATE_FILE)) {
    return;
  }

  const state = readState();

  if (isAlive(state.chromiumPid) || isAlive(state.serverPid)) {
    throw new Error(
      `an instance is already running (Chromium pid ${state.chromiumPid}, fixture server pid ${state.serverPid}); run scripts/doctor.ts to use it or scripts/cleanup.ts to stop it`
    );
  }
};

interface StartedProcess {
  readonly name: string;
  readonly pid: number;
}

const started: StartedProcess[] = [];

const installedChromium = () => {
  const executable = chromium.executablePath();

  if (!existsSync(executable)) {
    throw new Error(
      `Chromium for playwright-core is not installed at ${executable}; run \`pnpm exec playwright-core install chromium\``
    );
  }

  return executable;
};

const spawnDetached = (
  name: string,
  command: string,
  args: readonly string[],
  log: string
) => {
  const fd = openSync(log, "a");

  const child = spawn(command, args, {
    cwd: REPO_ROOT,
    detached: true,
    stdio: ["ignore", fd, fd],
  });

  child.unref();

  if (child.pid === undefined) {
    throw new Error(`could not start ${command}`);
  }

  started.push({ name, pid: child.pid });

  return child.pid;
};

const startFixtureServer = async () => {
  const pid = spawnDetached(
    "fixture server",
    process.execPath,
    [path.join(import.meta.dirname, "serve.ts")],
    path.join(OUT_ROOT, "fixture-server.log")
  );

  await waitFor("the fixture server on both origins", async () => {
    if (!isAlive(pid)) {
      throw new Error(
        `the fixture server exited; see ${path.join(OUT_ROOT, "fixture-server.log")}`
      );
    }

    return (
      (await answers(fixtureUrl("grid-flex.html"))) &&
      (await answers(`${SECONDARY_ORIGIN}/iframe-inner.html`))
    );
  });

  return pid;
};

const startChromium = async (executable: string, profileDir: string) => {
  const pid = spawnDetached(
    "Chromium",
    executable,
    [
      `--user-data-dir=${profileDir}`,
      "--remote-debugging-port=0",
      ...(values.headed ? [] : ["--headless=new"]),
      `--disable-extensions-except=${EXTENSION_DIR}`,
      `--load-extension=${EXTENSION_DIR}`,
      `--window-size=${VIEWPORT}`,
      `--force-device-scale-factor=${DEVICE_SCALE_FACTOR}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-search-engine-choice-screen",
      "about:blank",
    ],
    path.join(OUT_ROOT, "chromium.log")
  );

  const portFile = path.join(profileDir, "DevToolsActivePort");

  await waitFor("Chromium's DevTools port", async () => {
    if (!isAlive(pid)) {
      throw new Error(
        `Chromium exited; see ${path.join(OUT_ROOT, "chromium.log")}`
      );
    }

    return await Promise.resolve(existsSync(portFile));
  });

  const [port] = readFileSync(portFile, "utf-8").split("\n");

  return { pid, cdpPort: Number(port) };
};

const checkExtension = async (state: InstanceState) => {
  const { browser, context } = await connect(state);

  try {
    const worker = await extensionWorker(context);

    const facts = await extensionFacts(worker);

    if (!facts.isE2eBuild) {
      throw new Error(
        `the loaded extension is not the E2E build: ${JSON.stringify(facts)}`
      );
    }

    return worker.url();
  } finally {
    await browser.close();
  }
};

const stopStarted = async (profileDir: string) => {
  await Promise.all(
    started.map(async ({ name, pid }) => {
      await stopProcessGroup(name, pid);
    })
  );

  rmSync(profileDir, { recursive: true, force: true });
  rmSync(STATE_FILE, { force: true });
};

const launch = async (chromiumExecutable: string, profileDir: string) => {
  const serverPid = await startFixtureServer();

  const { pid: chromiumPid, cdpPort } = await startChromium(
    chromiumExecutable,
    profileDir
  );

  const state: InstanceState = {
    profileDir,
    chromiumPid,
    serverPid,
    cdpPort,
    headless: !values.headed,
    startedAt: new Date().toISOString(),
    backgroundSha256: builtBackgroundSha256(),
  };

  writeState(state);

  const workerUrl = await checkExtension(state);

  return { cdpPort, workerUrl };
};

refuseSecondInstance();

const chromiumExecutable = installedChromium();

mkdirSync(OUT_ROOT, { recursive: true });

if (!values["skip-build"]) {
  execFileSync("pnpm", ["build:e2e"], { cwd: REPO_ROOT, stdio: "inherit" });
}

const profileDir = mkdtempSync(path.join(tmpdir(), "verify-e2p-profile-"));

try {
  const { cdpPort, workerUrl } = await launch(chromiumExecutable, profileDir);

  console.log(
    `READY cdp=http://127.0.0.1:${cdpPort} worker=${workerUrl} fixtures=${fixtureUrl("")} state=${STATE_FILE}`
  );
} catch (error) {
  await stopStarted(profileDir);
  throw error;
}
