import { parentPort } from "node:worker_threads";
import { judge } from "./judge.ts";
import type { JudgeRequest, JudgeResponse } from "./judge-pool.ts";

parentPort!.on("message", ({ id, pdfPath, fixture, golden }: JudgeRequest) => {
  let response: JudgeResponse;
  try {
    response = { id, verdict: judge(pdfPath, fixture, golden) };
  } catch (e) {
    response = { id, error: e instanceof Error ? e.message : String(e) };
  }
  parentPort!.postMessage(response);
});
