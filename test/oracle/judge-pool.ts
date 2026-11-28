import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";

import type { Fixture } from "./fixture-catalog.ts";
import type { Golden } from "./golden.ts";
import type { Verdict } from "./judge.ts";

export interface JudgeRequest {
  readonly id: number;
  readonly pdfPath: string;
  readonly fixture: Pick<Fixture, "fuzzy" | "expect">;
  readonly golden: Golden;
}

export type JudgeResponse =
  | { readonly id: number; readonly verdict: Verdict }
  | { readonly id: number; readonly error: string };

export interface JudgePool {
  readonly judge: (
    pdfPath: string,
    fixture: Pick<Fixture, "fuzzy" | "expect">,
    golden: Golden
  ) => Promise<Verdict>;
  readonly close: () => Promise<void>;
}

export const createJudgePool = (
  size = Math.max(1, Math.min(8, availableParallelism() - 2)),
  workerUrl = new URL("judge-worker.ts", import.meta.url)
) => {
  const pending = new Map<
    number,
    { resolve: (v: Verdict) => void; reject: (e: Error) => void }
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
    outcome: { verdict: Verdict } | { error: Error }
  ) => {
    const p = pending.get(id);

    if (!p) {
      return;
    }

    pending.delete(id);

    if ("error" in outcome) {
      p.reject(outcome.error);
    } else {
      p.resolve(outcome.verdict);
    }
  };

  const spawn = () => {
    const worker = new Worker(workerUrl);

    workers.add(worker);
    worker.on("message", (r: JudgeResponse) => {
      inFlight.delete(worker);
      settle(
        r.id,
        "error" in r ? { error: new Error(r.error) } : { verdict: r.verdict }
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

  const pool: JudgePool = {
    judge: async (pdfPath, fixture, golden) => {
      const { promise, resolve, reject } = Promise.withResolvers<Verdict>();
      const id = nextId;

      nextId += 1;
      pending.set(id, { resolve, reject });
      queue.push({
        id,
        pdfPath,
        fixture: { fuzzy: fixture.fuzzy, expect: fixture.expect },
        golden,
      });
      dispatch();

      return await promise;
    },
    close: async () => {
      closed = true;
      await Promise.all([...workers].map(async (w) => await w.terminate()));
    },
  };

  return pool;
};
