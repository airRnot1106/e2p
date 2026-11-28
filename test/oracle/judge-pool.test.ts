import { expect, test } from "vitest";
import type { Golden } from "./golden.ts";
import { createJudgePool } from "./judge-pool.ts";
import type { Fixture } from "./fixture.ts";

const fixture = { fuzzy: { maxOverall: 0, maxWorstBand: 0, minTokenCoverage: 1 }, expect: { pages: 1 } } as Pick<Fixture, "fuzzy" | "expect">;
const golden = {} as Golden;

test("a crashing worker fails only its own request, and the pool keeps judging", async () => {
  const pool = createJudgePool(2, new URL("./testing/crashing-judge-worker.ts", import.meta.url));
  try {
    const healthy = pool.judge("ok-1", fixture, golden);
    const crashed = pool.judge("crash", fixture, golden);
    const queued = pool.judge("ok-2", fixture, golden);
    await expect(crashed).rejects.toThrow("worker crashed");
    await expect(healthy).resolves.toMatchObject({ pass: true });
    await expect(queued).resolves.toMatchObject({ pass: true });
    await expect(pool.judge("ok-3", fixture, golden)).resolves.toMatchObject({ pass: true });
  } finally {
    await pool.close();
  }
});
