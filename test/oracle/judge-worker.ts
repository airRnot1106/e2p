import { parentPort } from "node:worker_threads";

import type { JudgeRequest, JudgeResponse } from "./judge-pool.ts";
import { judge } from "./judge.ts";

const port = parentPort;

if (port === null) {
  throw new Error("judge-worker.ts must run in a worker thread");
}

port.on("message", ({ id, pdfPath, fixture, golden }: JudgeRequest) => {
  let response: JudgeResponse;

  try {
    response = { id, verdict: judge(pdfPath, fixture, golden) };
  } catch (error) {
    response = {
      id,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  port.postMessage(response);
});
