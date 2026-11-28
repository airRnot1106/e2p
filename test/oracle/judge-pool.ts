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

export function createJudgePool(size = Math.max(1, Math.min(8, availableParallelism() - 2))): JudgePool {
  const workers = Array.from({ length: size }, () => new Worker(new URL("./judge-worker.ts", import.meta.url)));
  const pending = new Map<number, { resolve: (v: Verdict) => void; reject: (e: Error) => void }>();
  const idle = [...workers];
  const queue: JudgeRequest[] = [];
  let nextId = 0;
  const dispatch = () => {
    while (idle.length && queue.length) idle.pop()!.postMessage(queue.shift());
  };
  for (const w of workers) {
    w.on("message", (r: JudgeResponse) => {
      const p = pending.get(r.id)!;
      pending.delete(r.id);
      if ("error" in r) p.reject(new Error(r.error));
      else p.resolve(r.verdict);
      idle.push(w);
      dispatch();
    });
    w.on("error", (e) => {
      for (const p of pending.values()) p.reject(e);
      pending.clear();
    });
  }
  return {
    judge: (pdfPath, fixture, golden) =>
      new Promise((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        queue.push({ id, pdfPath, fixture: { fuzzy: fixture.fuzzy, expect: fixture.expect }, golden });
        dispatch();
      }),
    close: () => Promise.all(workers.map((w) => w.terminate())).then(() => undefined),
  };
}
