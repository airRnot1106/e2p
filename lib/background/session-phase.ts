export type SessionPhase =
  | { readonly kind: "starting" }
  | { readonly kind: "picking" }
  | { readonly kind: "cancelling" }
  | { readonly kind: "capturing" };

export type SessionEvent =
  | { readonly type: "toolbar-clicked" }
  | { readonly type: "picker-opened" }
  | { readonly type: "pick-ended"; readonly picked: boolean }
  | { readonly type: "session-ended" };

export type SessionEffect =
  | "start-session"
  | "cancel-pick"
  | "ignore"
  | "capture"
  | "abandon";

export interface SessionTransition {
  readonly phase: SessionPhase | undefined;
  readonly effect: SessionEffect;
}

const transition = (phase: SessionPhase | undefined, effect: SessionEffect) =>
  ({ phase, effect }) satisfies SessionTransition;

const onToolbarClicked = (phase: SessionPhase | undefined) => {
  if (phase === undefined) {
    return transition({ kind: "starting" }, "start-session");
  }

  if (phase.kind === "picking") {
    return transition({ kind: "cancelling" }, "cancel-pick");
  }

  return transition(phase, "ignore");
};

const onPickerOpened = (phase: SessionPhase | undefined) =>
  transition(
    phase?.kind === "starting" ? { kind: "picking" } : phase,
    "ignore"
  );

const onPickEnded = (phase: SessionPhase | undefined, picked: boolean) =>
  picked && phase?.kind === "picking"
    ? transition({ kind: "capturing" }, "capture")
    : transition(phase, "abandon");

export const nextPhase = (
  phase: SessionPhase | undefined,
  event: SessionEvent
) => {
  switch (event.type) {
    case "toolbar-clicked": {
      return onToolbarClicked(phase);
    }

    case "picker-opened": {
      return onPickerOpened(phase);
    }

    case "pick-ended": {
      return onPickEnded(phase, event.picked);
    }

    case "session-ended": {
      return transition(undefined, "ignore");
    }

    default: {
      throw new Error(`unhandled session event ${JSON.stringify(event)}`);
    }
  }
};
