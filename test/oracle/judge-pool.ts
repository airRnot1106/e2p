import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";

import type { Calibration } from "./calibration.ts";
import type { ScreenEvidence } from "./evidence.ts";
import type { Equivalence } from "./judge.ts";
import type { PolicyVerdict } from "./policy.ts";

export type JudgeTask =
  | {
      readonly op: "judge";
      readonly pdfPath: string;
      readonly screen: ScreenEvidence;
      readonly calibration: Calibration;
    }
  | {
      readonly op: "compare";
      readonly pdfPath: string;
      readonly otherPdfPath: string;
      readonly screen: ScreenEvidence;
      readonly calibration: Calibration;
    };

export type JudgeRequest = JudgeTask & { readonly id: number };

export type JudgeResult =
  | { readonly op: "judge"; readonly verdict: PolicyVerdict }
  | { readonly op: "compare"; readonly equivalence: Equivalence };

export type JudgeResponse =
  | { readonly id: number; readonly result: JudgeResult }
  | { readonly id: number; readonly error: string };

export interface JudgePool {
  readonly judge: (
    pdfPath: string,
    screen: ScreenEvidence,
    calibration: Calibration
  ) => Promise<PolicyVerdict>;
  readonly compare: (
    pdfPath: string,
    otherPdfPath: string,
    screen: ScreenEvidence,
    calibration: Calibration
  ) => Promise<Equivalence>;
  readonly close: () => Promise<void>;
}

export const createJudgePool = (
  size = Math.max(1, Math.min(8, availableParallelism() - 2)),
  workerUrl = new URL("judge-worker.ts", import.meta.url)
) => {
  const pending = new Map<
    number,
    { resolve: (r: JudgeResult) => void; reject: (e: Error) => void }
  >();

  const inFlight = new Map<Worker, number>();
  const workers = new Set<Worker>();
  const idle: Worker[] = [];
  const queue: JudgeRequest[] = [];
  let nextId = 0;
  let closed = false;

  const dispatch = () => {
    while (idle.length > 0 && queue.length > 0) {
      const worker = idle.pop();
      const request = queue.shift();

      if (worker !== undefined && request !== undefined) {
        inFlight.set(worker, request.id);
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- worker_threads Worker.postMessage takes a transfer list, not a target origin
        worker.postMessage(request);
      }
    }
  };

  const settle = (
    id: number,
    outcome: { result: JudgeResult } | { error: Error }
  ) => {
    const p = pending.get(id);

    if (!p) {
      return;
    }

    pending.delete(id);

    if ("error" in outcome) {
      p.reject(outcome.error);
    } else {
      p.resolve(outcome.result);
    }
  };

  const spawn = () => {
    const worker = new Worker(workerUrl);

    workers.add(worker);
    worker.on("message", (r: JudgeResponse) => {
      inFlight.delete(worker);
      settle(
        r.id,
        "error" in r ? { error: new Error(r.error) } : { result: r.result }
      );
      idle.push(worker);
      dispatch();
    });
    worker.on("error", (error: Error) => {
      const id = inFlight.get(worker);

      inFlight.delete(worker);
      workers.delete(worker);

      if (id !== undefined) {
        settle(id, { error });
      }

      if (!closed) {
        idle.push(spawn());
        dispatch();
      }
    });

    return worker;
  };

  for (let i = 0; i < size; i += 1) {
    idle.push(spawn());
  }

  const run = async (task: JudgeTask) => {
    const { promise, resolve, reject } = Promise.withResolvers<JudgeResult>();
    const id = nextId;

    nextId += 1;
    pending.set(id, { resolve, reject });
    queue.push({ ...task, id });
    dispatch();

    return await promise;
  };

  const pool: JudgePool = {
    judge: async (pdfPath, screen, calibration) => {
      const result = await run({ op: "judge", pdfPath, screen, calibration });

      if (result.op !== "judge") {
        throw new Error(`a judge task returned a ${result.op} result`);
      }

      return result.verdict;
    },
    compare: async (pdfPath, otherPdfPath, screen, calibration) => {
      const result = await run({
        op: "compare",
        pdfPath,
        otherPdfPath,
        screen,
        calibration,
      });

      if (result.op !== "compare") {
        throw new Error(`a compare task returned a ${result.op} result`);
      }

      return result.equivalence;
    },
    close: async () => {
      closed = true;
      await Promise.all([...workers].map(async (w) => await w.terminate()));
    },
  };

  return pool;
};
