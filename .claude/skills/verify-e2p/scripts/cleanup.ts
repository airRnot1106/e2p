#!/usr/bin/env node
import { existsSync, rmSync } from "node:fs";

import {
  EVIDENCE_ROOT,
  readState,
  STATE_FILE,
  stopProcessGroup,
} from "./lib/instance.ts";

if (!existsSync(STATE_FILE)) {
  console.log(`no instance recorded at ${STATE_FILE}; nothing to stop`);
  process.exit(0);
}

const state = readState();

await stopProcessGroup("Chromium", state.chromiumPid);

await stopProcessGroup("fixture server", state.serverPid);

rmSync(state.profileDir, { recursive: true, force: true });

rmSync(STATE_FILE, { force: true });

console.log(`removed ${state.profileDir} and ${STATE_FILE}`);

console.log(`evidence kept in ${EVIDENCE_ROOT}`);
