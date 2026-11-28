#!/usr/bin/env node
import { existsSync, rmSync } from "node:fs";

import {
  EVIDENCE_ROOT,
  isAlive,
  readState,
  STATE_FILE,
} from "./lib/instance.ts";

const STOP_TIMEOUT_MS = 5000;
const POLL_MS = 100;

const sleep = async (ms: number) => {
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

  await sleep(POLL_MS);

  return await waitForExit(pid, deadline);
};

const signalGroup = (pid: number, signal: NodeJS.Signals) => {
  if (isAlive(pid)) {
    process.kill(-pid, signal);
  }
};

const stop = async (name: string, pid: number) => {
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

if (!existsSync(STATE_FILE)) {
  console.log(`no instance recorded at ${STATE_FILE}; nothing to stop`);
  process.exit(0);
}

const state = readState();

await stop("Chromium", state.chromiumPid);

await stop("fixture server", state.serverPid);

rmSync(state.profileDir, { recursive: true, force: true });

rmSync(STATE_FILE, { force: true });

console.log(`removed ${state.profileDir} and ${STATE_FILE}`);

console.log(`evidence kept in ${EVIDENCE_ROOT}`);
