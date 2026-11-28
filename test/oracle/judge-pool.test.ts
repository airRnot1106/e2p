import { describe, expect, it } from "vitest";

import { calibrationFor } from "./calibration.ts";
import type { ScreenEvidence } from "./evidence.ts";
import { createJudgePool } from "./judge-pool.ts";

const screen: ScreenEvidence = {
  size: { width: 0, height: 0 },
  chars: [],
  links: [],
  mustContain: [],
  ignoreRects: [],
  screenshot: new Uint8Array(),
};

const calibration = calibrationFor("darwin");

describe(createJudgePool, () => {
  it("fails only the request of a crashing worker, and keeps judging", async () => {
    const pool = createJudgePool(
      2,
      new URL("testing/crashing-judge-worker.ts", import.meta.url)
    );

    try {
      const healthy = pool.judge("ok-1", screen, calibration);
      const crashed = pool.judge("crash", screen, calibration);
      const queued = pool.judge("ok-2", screen, calibration);

      await expect(crashed).rejects.toThrow("worker crashed");
      await expect(healthy).resolves.toMatchObject({ pass: true });
      await expect(queued).resolves.toMatchObject({ pass: true });
      await expect(
        pool.judge("ok-3", screen, calibration)
      ).resolves.toMatchObject({ pass: true });
    } finally {
      await pool.close();
    }
  });
});
