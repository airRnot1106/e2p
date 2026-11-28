#!/usr/bin/env node
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

import type { BrowserContext, Page, Worker } from "playwright-core";
import { z } from "zod";

import { fixtureUrl } from "./lib/fixture-server.ts";
import {
  connect,
  evidenceDir,
  extensionWorker,
  readState,
} from "./lib/instance.ts";
import { judgeExtensionPdf } from "./lib/judge.ts";

const DOWNLOAD_TIMEOUT_MS = 30_000;
const POLL_MS = 200;
const PDF_MAGIC = "%PDF-";
const JOURNEYS = ["save", "cancel"] as const;

type Journey = (typeof JOURNEYS)[number];

const USAGE = `usage:
  drive.ts save   --fixture <file> --hover <selector> [--up <n>] [--down <n>] [--scroll-to <selector>] [--position <x,y>] [--target <css>] [--no-padding]
  drive.ts cancel --fixture <file> --hover <selector> [--scroll-to <selector>]`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    fixture: { type: "string" },
    hover: { type: "string" },
    up: { type: "string", default: "0" },
    down: { type: "string", default: "0" },
    "scroll-to": { type: "string" },
    position: { type: "string" },
    target: { type: "string" },
    "no-padding": { type: "boolean", default: false },
  },
});

const isJourney = (name: string | undefined): name is Journey =>
  JOURNEYS.some((j) => j === name);

const [journey] = positionals;

if (
  !isJourney(journey) ||
  values.fixture === undefined ||
  values.hover === undefined
) {
  console.error(USAGE);
  process.exit(2);
}

const { fixture } = values;
const hoverSelector = values.hover;

const pointerOptions = (raw: string | undefined) => {
  if (raw === undefined) {
    return {};
  }

  const [x, y] = raw.split(",").map(Number);

  if (x === undefined || y === undefined || !Number.isFinite(x + y)) {
    throw new Error(`--position takes x,y in CSS px, got ${raw}`);
  }

  return { position: { x, y } };
};

const pointer = pointerOptions(values.position);

const sessionResultSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("saved"), downloadId: z.number() }),
  z.object({ kind: z.literal("cancelled") }),
  z.object({ kind: z.literal("busy") }),
  z.object({ kind: z.literal("error"), error: z.unknown() }),
]);

const downloadSchema = z
  .object({ state: z.string(), filename: z.string(), mime: z.string() })
  .optional();

const sleep = async (ms: number) => {
  const { promise, resolve } = Promise.withResolvers<undefined>();

  setTimeout(resolve, ms);
  await promise;
};

const viewState = async (page: Page) =>
  await page.evaluate(() => {
    // oxlint-disable-next-line unicorn/consistent-function-scoping -- Playwright serializes this callback into the page, so the helper must live inside it
    const pathOf = (element: Element) => {
      const steps: string[] = [];

      for (
        let e: Element | null = element;
        e && e !== document.documentElement;
        e = e.parentElement
      ) {
        const index = e.parentElement
          ? [...e.parentElement.children].indexOf(e) + 1
          : 1;

        steps.unshift(`${e.localName}:nth-child(${index})`);
      }

      return steps.join(" > ") || "html";
    };

    const scrolledElements = [...document.querySelectorAll("*")].flatMap((e) =>
      e.scrollTop === 0 && e.scrollLeft === 0
        ? []
        : [{ element: pathOf(e), top: e.scrollTop, left: e.scrollLeft }]
    );

    return {
      dom: document.documentElement.outerHTML,
      scroll: { x: scrollX, y: scrollY, elements: scrolledElements },
      overlayPresent: document.querySelector("e2p-picker") !== null,
      viewport: {
        width: innerWidth,
        height: innerHeight,
        devicePixelRatio,
      },
    };
  });

const downloadCount = async (worker: Worker) =>
  await worker.evaluate(async () => {
    const items = await chrome.downloads.search({});

    return items.length;
  });

const downloadItem = async (worker: Worker, id: number) =>
  downloadSchema.parse(
    await worker.evaluate(async (downloadId) => {
      const [item] = await chrome.downloads.search({ id: downloadId });

      return item
        ? { state: item.state, filename: item.filename, mime: item.mime }
        : undefined;
    }, id)
  );

const completedDownload = async (
  worker: Worker,
  id: number,
  deadline = Date.now() + DOWNLOAD_TIMEOUT_MS
) => {
  const item = await downloadItem(worker, id);

  if (item?.state === "complete" || Date.now() > deadline) {
    return item;
  }

  await sleep(POLL_MS);

  return await completedDownload(worker, id, deadline);
};

const startSession = async (worker: Worker, url: string) =>
  sessionResultSchema.parse(
    await worker.evaluate(async (tabUrl) => {
      const [tab] = await chrome.tabs.query({ url: tabUrl });

      if (tab?.id === undefined || !globalThis.e2pStartSession) {
        throw new Error(
          `no tab has ${tabUrl}, or the service worker exposes no e2pStartSession`
        );
      }

      return await globalThis.e2pStartSession(tab.id);
    }, url)
  );

const closeTabsAt = async (context: BrowserContext, url: string) => {
  await Promise.all(
    context
      .pages()
      .filter((p) => p.url() === url)
      .map(async (p) => {
        await p.close();
      })
  );
};

const pressRepeatedly = async (page: Page, key: string, times: number) => {
  for (let i = 0; i < times; i += 1) {
    // oxlint-disable-next-line no-await-in-loop -- each key press moves the picker from where the previous one left it
    await page.keyboard.press(key);
  }
};

type ViewState = Awaited<ReturnType<typeof viewState>>;

interface DriveReport {
  readonly journey: Journey;
  readonly fixture: string;
  readonly url: string;
  readonly outDir: string;
  viewport?: ViewState["viewport"];
  result?: z.infer<typeof sessionResultSchema>;
  scrollBefore?: ViewState["scroll"];
  scrollAfter?: ViewState["scroll"];
  downloadsAdded?: number;
  download?: z.infer<typeof downloadSchema>;
  checks?: readonly Check[];
}

interface Check {
  readonly name: string;
  readonly pass: boolean;
  readonly detail: string;
}

const check = (name: string, pass: boolean, detail: string) => {
  const c: Check = { name, pass, detail };

  return c;
};

const state = readState();
const { browser, context } = await connect(state);
const outDir = evidenceDir(`${journey}-${path.parse(fixture).name}`);
const url = fixtureUrl(fixture);
const checks: Check[] = [];
const report: DriveReport = { journey, fixture, url, outDir };

try {
  const worker = await extensionWorker(context);
  const viewportPage = await context.newPage();
  const { viewport } = await viewState(viewportPage);
  await viewportPage.close();

  await closeTabsAt(context, url);

  const page = await context.newPage();
  await page.goto(url, { waitUntil: "load" });
  await page.bringToFront();

  if (values["scroll-to"] !== undefined) {
    await page.locator(values["scroll-to"]).first().scrollIntoViewIfNeeded();
  }

  const before = await viewState(page);
  const downloadsBefore = await downloadCount(worker);
  await page.screenshot({ path: path.join(outDir, "before.png") });

  const session = startSession(worker, url);
  await page.waitForFunction(
    () => document.querySelector("e2p-picker") !== null
  );

  const hovered = page.locator(hoverSelector).first();
  await hovered.hover(pointer);
  await pressRepeatedly(page, "ArrowUp", Number(values.up));
  await pressRepeatedly(page, "ArrowDown", Number(values.down));
  await page.screenshot({ path: path.join(outDir, "picking.png") });

  await (journey === "save"
    ? hovered.click(pointer)
    : page.keyboard.press("Escape"));

  const result = await session;
  const after = await viewState(page);
  const downloadsAfter = await downloadCount(worker);
  await page.screenshot({ path: path.join(outDir, "after.png") });
  writeFileSync(path.join(outDir, "dom-before.html"), before.dom);
  writeFileSync(path.join(outDir, "dom-after.html"), after.dom);

  Object.assign(report, {
    viewport,
    result,
    scrollBefore: before.scroll,
    scrollAfter: after.scroll,
    downloadsAdded: downloadsAfter - downloadsBefore,
  });

  checks.push(
    check(
      "dom-restored",
      after.dom === before.dom,
      "documentElement.outerHTML after the session equals the one before"
    ),
    check(
      "scroll-restored",
      JSON.stringify(after.scroll) === JSON.stringify(before.scroll),
      `before ${JSON.stringify(before.scroll)}, after ${JSON.stringify(after.scroll)}`
    ),
    check(
      "overlay-removed",
      !after.overlayPresent,
      "no e2p-picker element is left on the page"
    )
  );

  if (journey === "cancel") {
    checks.push(
      check(
        "cancelled",
        result.kind === "cancelled",
        `the session ended with ${JSON.stringify(result)}`
      ),
      check(
        "no-download",
        downloadsAfter === downloadsBefore,
        `${downloadsAfter - downloadsBefore} downloads were added`
      )
    );
  }

  if (journey === "save") {
    checks.push(
      check(
        "saved",
        result.kind === "saved",
        `the session ended with ${JSON.stringify(result)}`
      )
    );
  }

  if (journey === "save" && result.kind === "saved") {
    const item = await completedDownload(worker, result.downloadId);
    const saved = item?.state === "complete" && existsSync(item.filename);
    const pdfPath = path.join(outDir, "element.pdf");

    if (saved) {
      copyFileSync(item.filename, pdfPath);
    }

    report.download = item;

    checks.push(
      check(
        "pdf-downloaded",
        saved &&
          readFileSync(pdfPath).subarray(0, PDF_MAGIC.length).toString() ===
            PDF_MAGIC,
        `chrome.downloads reports ${JSON.stringify(item)}`
      )
    );

    if (saved && values.target !== undefined) {
      const { verdict, text } = await judgeExtensionPdf({
        context,
        pdfPath,
        fixture,
        target: values.target,
        viewportWidth: viewport.width,
        padded: !values["no-padding"],
        outDir,
      });

      console.log(text.trimEnd());
      checks.push(
        check(
          "policy",
          verdict.pass,
          `every policy clause holds; see ${path.join(outDir, "verdict.txt")}`
        )
      );
    }
  }

  await page.close();
} finally {
  await browser.close();
}

report.checks = checks;

writeFileSync(
  path.join(outDir, "report.json"),
  `${JSON.stringify(report, null, 2)}\n`
);

for (const c of checks) {
  console.log(`${c.pass ? "PASS" : "FAIL"} ${c.name.padEnd(16)} ${c.detail}`);
}

const pass = checks.every((c) => c.pass);

console.log(
  `${pass ? "PASS" : "FAIL"} ${journey} ${fixture}; evidence in ${outDir}`
);

process.exit(pass ? 0 : 1);
