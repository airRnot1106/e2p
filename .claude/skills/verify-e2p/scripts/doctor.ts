#!/usr/bin/env node
import { existsSync } from "node:fs";

import { fixtureUrl, SECONDARY_ORIGIN } from "./lib/fixture-server.ts";
import {
  builtBackgroundSha256,
  cdpEndpoint,
  connect,
  EXTENSION_DIR,
  extensionFacts,
  extensionWorker,
  isAlive,
  readState,
} from "./lib/instance.ts";
import { runTool } from "./lib/tools.ts";
import type { ToolName } from "./lib/tools.ts";

interface Finding {
  readonly name: string;
  readonly pass: boolean;
  readonly detail: string;
}

const finding = (name: string, pass: boolean, detail: string) => {
  const f: Finding = { name, pass, detail };

  return f;
};

const answers = async (url: string) => {
  try {
    const response = await fetch(url);

    return response.ok;
  } catch {
    return false;
  }
};

const toolOnPath = (tool: ToolName) => {
  try {
    runTool(tool, ["-v"]);

    return true;
  } catch {
    return false;
  }
};

const state = readState();
const findings: Finding[] = [];

findings.push(
  finding(
    "chromium-process",
    isAlive(state.chromiumPid),
    `pid ${state.chromiumPid}, profile ${state.profileDir}`
  ),
  finding(
    "fixture-process",
    isAlive(state.serverPid),
    `pid ${state.serverPid}`
  ),
  finding(
    "fixture-origins",
    (await answers(fixtureUrl("grid-flex.html"))) &&
      (await answers(`${SECONDARY_ORIGIN}/iframe-inner.html`)),
    `${fixtureUrl("")} and ${SECONDARY_ORIGIN}/ serve the fixtures`
  ),
  finding(
    "cdp-endpoint",
    await answers(`${cdpEndpoint(state)}/json/version`),
    cdpEndpoint(state)
  )
);

const builtNow = existsSync(EXTENSION_DIR) ? builtBackgroundSha256() : "none";

findings.push(
  finding(
    "build-current",
    builtNow === state.backgroundSha256,
    builtNow === state.backgroundSha256
      ? "the loaded background.js is the one in .output/chrome-mv3-e2e"
      : "background.js changed since launch; run cleanup.ts and launch.ts again"
  )
);

if (findings.every((f) => f.pass)) {
  const { browser, context } = await connect(state);

  try {
    const worker = await extensionWorker(context);
    const facts = await extensionFacts(worker);

    findings.push(
      finding(
        "extension",
        facts.isE2eBuild,
        `${worker.url()} host_permissions ${JSON.stringify(facts.hostPermissions)}, e2pStartSession ${facts.hasStartHook ? "present" : "missing"}`
      )
    );
  } finally {
    await browser.close();
  }
}

const tools: readonly ToolName[] = ["pdftotext", "pdftoppm", "pdfinfo"];

findings.push(
  finding(
    "poppler",
    tools.every(toolOnPath),
    "pdftotext, pdftoppm and pdfinfo are on PATH"
  ),
  finding(
    "qpdf",
    toolOnPath("qpdf"),
    "qpdf is on PATH (otherwise prefix judging commands with `nix shell nixpkgs#qpdf -c`)"
  )
);

for (const f of findings) {
  console.log(`${f.pass ? "OK  " : "FAIL"} ${f.name.padEnd(16)} ${f.detail}`);
}

const healthy = findings.every((f) => f.pass || f.name === "qpdf");

console.log(healthy ? "HEALTHY" : "UNHEALTHY");

process.exit(healthy ? 0 : 1);
