import { parentPort } from "node:worker_threads";

import type { JudgeRequest, JudgeResponse, JudgeResult } from "./judge-pool.ts";
import { compareCaptures, judge } from "./judge.ts";

const port = parentPort;

if (port === null) {
  throw new Error("judge-worker.ts must run in a worker thread");
}

const runTask = (request: JudgeRequest) => {
  if (request.op === "judge") {
    const result: JudgeResult = {
      op: "judge",
      verdict: judge(request.pdfPath, request.screen, request.calibration),
    };

    return result;
  }

  const result: JudgeResult = {
    op: "compare",
    equivalence: compareCaptures(
      request.pdfPath,
      request.otherPdfPath,
      request.screen,
      request.calibration
    ),
  };

  return result;
};

port.on("message", (request: JudgeRequest) => {
  let response: JudgeResponse;

  try {
    response = { id: request.id, result: runTask(request) };
  } catch (error) {
    response = {
      id: request.id,
      error: error instanceof Error ? error.message : String(error),
    };
  }

  port.postMessage(response);
});
