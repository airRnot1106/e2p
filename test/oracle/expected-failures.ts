import type { OsFamily } from "./calibration.ts";
import type { FixtureName } from "./fixture-catalog.ts";
import type { Mutation, RealisticMutationId } from "./mutations.ts";
import { CLAUSE_IDS } from "./policy.ts";
import type { ClauseId } from "./policy.ts";

type ClauseSet = readonly ClauseId[];

interface RealisticExpectation {
  readonly fails: ClauseSet;
  readonly fixtures?: Readonly<Partial<Record<string, ClauseSet>>>;
  readonly unsettled?: ClauseSet;
}

type RealisticExpectations = Readonly<
  Record<RealisticMutationId, RealisticExpectation>
>;

interface RealisticFailureRecord {
  readonly source: string;
  readonly expectations: RealisticExpectations;
}

const ALL_BUT_LINKS: ClauseSet = [
  "text-selectable",
  "single-page-fit",
  "words-in-place",
  "graphics-match",
];

const DARWIN_EXPECTATIONS: RealisticExpectations = {
  "extra-page": {
    fails: ["text-selectable", "single-page-fit", "graphics-match"],
    fixtures: {
      canvas: ["single-page-fit", "graphics-match"],
      "fixed-header": ["text-selectable", "single-page-fit"],
      "fixed-sticky": ["text-selectable", "single-page-fit"],
      "print-css": ["text-selectable", "single-page-fit"],
      responsive: ["text-selectable", "single-page-fit"],
      video: ["single-page-fit"],
    },
  },
  "text-missing": {
    fails: ALL_BUT_LINKS,
    fixtures: {
      canvas: ["text-selectable", "single-page-fit", "graphics-match"],
      "fixed-sticky": ["text-selectable", "words-in-place", "graphics-match"],
      "grid-flex": ["text-selectable", "words-in-place"],
      "lazy-img": ["text-selectable", "single-page-fit"],
      responsive: ["text-selectable", "words-in-place", "graphics-match"],
      video: ["text-selectable", "single-page-fit", "graphics-match"],
    },
  },
  offset: {
    fails: ["words-in-place", "graphics-match"],
    fixtures: {
      "fixed-sticky": ["text-selectable", "words-in-place", "graphics-match"],
      "float-right": ["text-selectable", "words-in-place", "graphics-match"],
      "lazy-img": ["text-selectable", "graphics-match"],
    },
  },
  "print-css": { fails: ALL_BUT_LINKS },
  "links-missing": { fails: ["links-preserved"] },
  rasterized: {
    fails: ["text-selectable"],
    fixtures: {
      "float-right": ["text-selectable", "links-preserved"],
      "grid-flex": ["text-selectable", "links-preserved"],
      "print-css": ["text-selectable", "links-preserved"],
    },
  },
  shrink: {
    fails: ["single-page-fit", "words-in-place", "graphics-match"],
    fixtures: {
      dark: ["single-page-fit", "words-in-place"],
      "fixed-sticky": ["single-page-fit", "words-in-place"],
      "float-right": ["single-page-fit", "words-in-place"],
      "print-css": ["single-page-fit", "words-in-place"],
      responsive: ["single-page-fit", "words-in-place"],
      video: ["single-page-fit", "words-in-place"],
    },
  },
  "fixed-bleed": { fails: ["graphics-match"] },
  "float-crop": { fails: ["text-selectable", "graphics-match"] },
};

const LINUX_EXPECTATIONS: RealisticExpectations = {
  ...DARWIN_EXPECTATIONS,
  "text-missing": {
    ...DARWIN_EXPECTATIONS["text-missing"],
    fixtures: {
      ...DARWIN_EXPECTATIONS["text-missing"].fixtures,
      dark: ["text-selectable", "single-page-fit", "words-in-place"],
    },
  },
  shrink: {
    ...DARWIN_EXPECTATIONS.shrink,
    unsettled: ["text-selectable", "words-in-place", "graphics-match"],
  },
};

export const REALISTIC_FAILURES: Readonly<
  Record<OsFamily, RealisticFailureRecord>
> = {
  darwin: {
    source:
      "phase-1 macos-latest CI run (3 repetitions) and one local macOS 26 run, judged by this oracle",
    expectations: DARWIN_EXPECTATIONS,
  },
  linux: {
    source:
      "phase-1 ubuntu-latest CI run (3 repetitions), judged by this oracle on macOS; confirmed by CI run 46134426249 on commit 9abd9c1",
    expectations: LINUX_EXPECTATIONS,
  },
};

export interface ExpectedFailures {
  readonly fails: ClauseSet;
  readonly unsettled: ClauseSet;
}

const inClauseOrder = (clauses: ClauseSet) =>
  CLAUSE_IDS.filter((c) => clauses.includes(c));

export const expectedFailures = (
  fixture: FixtureName,
  mutation: Mutation,
  os: OsFamily
) => {
  if (mutation.kind === "isolating") {
    const expected: ExpectedFailures = {
      fails: [mutation.isolates],
      unsettled: [],
    };

    return expected;
  }

  const expectation = REALISTIC_FAILURES[os].expectations[mutation.id];

  const expected: ExpectedFailures = {
    fails: inClauseOrder(expectation.fixtures?.[fixture] ?? expectation.fails),
    unsettled: expectation.unsettled ?? [],
  };

  return expected;
};

export const settled = (failing: ClauseSet, { unsettled }: ExpectedFailures) =>
  inClauseOrder(failing.filter((c) => !unsettled.includes(c)));
