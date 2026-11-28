import { parentPort } from "node:worker_threads";

import type { JudgeRequest, JudgeResponse } from "../judge-pool.ts";

const port = parentPort;

if (port === null) {
  throw new Error("crashing-judge-worker.ts must run in a worker thread");
}

port.on("message", ({ id, pdfPath }: JudgeRequest) => {
  if (pdfPath === "crash") {
    throw new Error("worker crashed");
  }

  setTimeout(() => {
    const response: JudgeResponse = {
      id,
      result: { op: "judge", verdict: { pass: true, clauses: [] } },
    };

    port.postMessage(response);
  }, 200);
});
