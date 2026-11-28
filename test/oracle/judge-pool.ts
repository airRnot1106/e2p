import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import type { Fixture } from "./fixture.ts";
import type { Golden } from "./golden.ts";
import type { Verdict } from "./judge.ts";

export type JudgeRequest = {
  readonly id: number;
  readonly pdfPath: string;
  readonly fixture: Pick<Fixture, "fuzzy" | "expect">;
  readonly golden: Golden;
};
export type JudgeResponse = { readonly id: number; readonly verdict: Verdict } | { readonly id: number; readonly error: string };

export type JudgePool = {
  readonly judge: (pdfPath: string, fixture: Pick<Fixture, "fuzzy" | "expect">, golden: Golden) => Promise<Verdict>;
  readonly close: () => Promise<void>;
};

export function createJudgePool(
  size = Math.max(1, Math.min(8, availableParallelism() - 2)),
  workerUrl = new URL("./judge-worker.ts", import.meta.url),
): JudgePool {
  const pending = new Map<number, { resolve: (v: Verdict) => void; reject: (e: Error) => void }>();
  const inFlight = new Map<Worker, number>();
  const workers = new Set<Worker>();
  const idle: Worker[] = [];
  const queue: JudgeRequest[] = [];
  let nextId = 0;
  let closed = false;
  const dispatch = () => {
    while (idle.length && queue.length) {
      const worker = idle.pop()!;
      const request = queue.shift()!;
      inFlight.set(worker, request.id);
      worker.postMessage(request);
    }
  };
  const settle = (id: number, outcome: { verdict: Verdict } | { error: Error }) => {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    if ("error" in outcome) p.reject(outcome.error);
    else p.resolve(outcome.verdict);
  };
  const spawn = () => {
    const worker = new Worker(workerUrl);
    workers.add(worker);
    worker.on("message", (r: JudgeResponse) => {
      inFlight.delete(worker);
      settle(r.id, "error" in r ? { error: new Error(r.error) } : { verdict: r.verdict });
      idle.push(worker);
      dispatch();
    });
    worker.on("error", (error) => {
      const id = inFlight.get(worker);
      inFlight.delete(worker);
      workers.delete(worker);
      if (id !== undefined) settle(id, { error });
      if (!closed) {
        idle.push(spawn());
        dispatch();
      }
    });
    return worker;
  };
  for (let i = 0; i < size; i++) idle.push(spawn());
  return {
    judge: (pdfPath, fixture, golden) =>
      new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        queue.push({ id, pdfPath, fixture: { fuzzy: fixture.fuzzy, expect: fixture.expect }, golden });
        dispatch();
      }),
    close: () => {
      closed = true;
      return Promise.all([...workers].map((w) => w.terminate())).then(() => undefined);
    },
  };
}
