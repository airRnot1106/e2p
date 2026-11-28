import { describe, expect, it } from "vitest";

import { nextPhase } from "../lib/background/session-phase";
import type {
  SessionEvent,
  SessionPhase,
} from "../lib/background/session-phase";

const run = (events: readonly SessionEvent[]) => {
  let phase: SessionPhase | undefined;
  const effects: string[] = [];

  for (const event of events) {
    const next = nextPhase(phase, event);
    ({ phase } = next);
    effects.push(next.effect);
  }

  return { phase, effects };
};

describe(nextPhase, () => {
  it("starts a session on a click when the tab has none", () => {
    expect(nextPhase(undefined, { type: "toolbar-clicked" })).toStrictEqual({
      phase: { kind: "starting" },
      effect: "start-session",
    });
  });

  it("picks once the picker opens", () => {
    expect(
      run([{ type: "toolbar-clicked" }, { type: "picker-opened" }]).phase
    ).toStrictEqual({ kind: "picking" });
  });

  it("cancels the pick on a click while picking", () => {
    expect(
      run([
        { type: "toolbar-clicked" },
        { type: "picker-opened" },
        { type: "toolbar-clicked" },
      ])
    ).toStrictEqual({
      phase: { kind: "cancelling" },
      effects: ["start-session", "ignore", "cancel-pick"],
    });
  });

  it("abandons the session when the pick ends after a cancel, even with an element", () => {
    expect(
      run([
        { type: "toolbar-clicked" },
        { type: "picker-opened" },
        { type: "toolbar-clicked" },
        { type: "pick-ended", picked: true },
      ]).effects.at(-1)
    ).toBe("abandon");
  });

  it("abandons the session when the user presses Esc", () => {
    expect(
      run([
        { type: "toolbar-clicked" },
        { type: "picker-opened" },
        { type: "pick-ended", picked: false },
      ]).effects.at(-1)
    ).toBe("abandon");
  });

  it("captures the picked element and ignores clicks while printing and saving", () => {
    expect(
      run([
        { type: "toolbar-clicked" },
        { type: "picker-opened" },
        { type: "pick-ended", picked: true },
        { type: "toolbar-clicked" },
      ])
    ).toStrictEqual({
      phase: { kind: "capturing" },
      effects: ["start-session", "ignore", "capture", "ignore"],
    });
  });

  it("ignores a click before the picker opens", () => {
    expect(
      run([{ type: "toolbar-clicked" }, { type: "toolbar-clicked" }])
    ).toStrictEqual({
      phase: { kind: "starting" },
      effects: ["start-session", "ignore"],
    });
  });

  it("ignores a second click while cancelling", () => {
    expect(
      nextPhase({ kind: "cancelling" }, { type: "toolbar-clicked" })
    ).toStrictEqual({ phase: { kind: "cancelling" }, effect: "ignore" });
  });

  it("clears the tab when the session ends, so the next click starts again", () => {
    const { phase } = run([
      { type: "toolbar-clicked" },
      { type: "picker-opened" },
      { type: "pick-ended", picked: true },
      { type: "session-ended" },
    ]);

    expect(phase).toBeUndefined();
    expect(nextPhase(phase, { type: "toolbar-clicked" }).effect).toBe(
      "start-session"
    );
  });
});
