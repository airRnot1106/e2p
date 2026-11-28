import { parentPort } from "node:worker_threads";
import type { JudgeRequest, JudgeResponse } from "../judge-pool.ts";

parentPort!.on("message", ({ id, pdfPath }: JudgeRequest) => {
  if (pdfPath === "crash") throw new Error("worker crashed");
  setTimeout(() => {
    const response: JudgeResponse = { id, verdict: { pass: true, checks: [] } };
    parentPort!.postMessage(response);
  }, 200);
});
