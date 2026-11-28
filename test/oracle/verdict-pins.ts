import { readFileSync } from "node:fs";
import path from "node:path";

import { z } from "zod";

import { REFERENCE_IMAGE_ORACLE_CHECK_CLAUSES } from "./mutations.ts";
import type { ReferenceImageOracleCheck } from "./mutations.ts";
import type { ClauseId } from "./policy.ts";

export const REFERENCE_IMAGE_ORACLE_VERDICTS_PATH = path.resolve(
  import.meta.dirname,
  "__pins__/verdicts.json"
);

const outcomeSchema = z.enum(["pass", "fail"]);

const referenceImageOracleCheckSchema = z.enum([
  "text",
  "visual",
  "pages",
  "links",
  "size",
  "qpdf",
]) satisfies z.ZodType<ReferenceImageOracleCheck>;

const referenceImageOracleVerdictsSchema = z.record(
  z.string(),
  z.partialRecord(referenceImageOracleCheckSchema, outcomeSchema)
);

export type ReferenceImageOracleVerdicts = Readonly<
  Record<
    string,
    Readonly<Partial<Record<ReferenceImageOracleCheck, "pass" | "fail">>>
  >
>;

export const readReferenceImageOracleVerdicts = () => {
  const pins: ReferenceImageOracleVerdicts =
    referenceImageOracleVerdictsSchema.parse(
      JSON.parse(readFileSync(REFERENCE_IMAGE_ORACLE_VERDICTS_PATH, "utf-8"))
    );

  return pins;
};

const isReferenceImageOracleCheck = (
  kind: string
): kind is ReferenceImageOracleCheck =>
  Object.hasOwn(REFERENCE_IMAGE_ORACLE_CHECK_CLAUSES, kind);

export const pinRegressions = (
  pins: ReferenceImageOracleVerdicts,
  live: ReadonlyMap<string, readonly ClauseId[]>
) =>
  Object.entries(pins).flatMap(([key, checks]) => {
    const failing = live.get(key);

    if (failing === undefined) {
      return [`${key}: not judged in this run`];
    }

    if (key.endsWith("/good")) {
      return failing.length === 0
        ? []
        : [`${key}: a good PDF fails ${failing.join(", ")}`];
    }

    const failedBefore = Object.entries(checks)
      .filter(([, outcome]) => outcome === "fail")
      .map(([kind]) => kind)
      .filter(isReferenceImageOracleCheck);

    const successors = [
      ...new Set(
        failedBefore.flatMap(
          (kind) => REFERENCE_IMAGE_ORACLE_CHECK_CLAUSES[kind]
        )
      ),
    ];

    return successors.some((c) => failing.includes(c))
      ? []
      : [
          `${key}: failed ${failedBefore.join(", ")} before, but ${successors.join(", ")} pass now`,
        ];
  });
