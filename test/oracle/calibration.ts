export type OsFamily = "darwin" | "linux";

export const osFamily = (platform: string = process.platform) => {
  if (platform === "darwin" || platform === "linux") {
    const family: OsFamily = platform;

    return family;
  }

  throw new Error(`the oracle has no calibration for ${platform}`);
};

export interface Calibration {
  readonly wordXPx: number;
  readonly wordYBand: { readonly min: number; readonly max: number };
  readonly wordYExcessPx: number;
  readonly pageSizePx: number;
  readonly graphicsOverall: number;
  readonly graphicsWorstBand: number;
}

export type LimitName = Exclude<keyof Calibration, "wordYBand">;

export type CalibrationOverride = Readonly<Partial<Record<LimitName, number>>>;

export const LIMIT_NAMES: readonly LimitName[] = [
  "wordXPx",
  "wordYExcessPx",
  "pageSizePx",
  "graphicsOverall",
  "graphicsWorstBand",
];

export interface Measurement {
  readonly runs: number;
  readonly source: string;
  readonly confirmed: boolean;
}

export interface LimitBasis {
  readonly goodMax: number;
  readonly noiseFloor: number;
  readonly nearestMutant: { readonly case: string; readonly value: number };
}

export interface Limit {
  readonly value: number;
  readonly basis: LimitBasis;
}

export interface BandBasis {
  readonly goodMin: number;
  readonly goodMax: number;
  readonly goodWords: number;
}

export interface CalibrationRecord {
  readonly measurement: Measurement;
  readonly wordYBand: {
    readonly min: number;
    readonly max: number;
    readonly basis: BandBasis;
  };
  readonly limits: Readonly<Record<LimitName, Limit>>;
}

export const GEOMETRY_NOISE_FLOOR_PX = 0.25;
export const PIXEL_SHARE_NOISE_FLOOR = 0.001;
export const HEADROOM = 4;

const roundToTwoSignificantDigits = (n: number) => Number(n.toPrecision(2));

export const placeLimit = ({ goodMax, noiseFloor }: LimitBasis) =>
  roundToTwoSignificantDigits(HEADROOM * Math.max(goodMax, noiseFloor));

export const leavesMutantHeadroom = (limit: Limit) =>
  limit.basis.nearestMutant.value >= HEADROOM * limit.value;

const geometry = (
  value: number,
  goodMax: number,
  nearestMutant: LimitBasis["nearestMutant"]
) => {
  const limit: Limit = {
    value,
    basis: { goodMax, noiseFloor: GEOMETRY_NOISE_FLOOR_PX, nearestMutant },
  };

  return limit;
};

const pixelShare = (
  value: number,
  goodMax: number,
  nearestMutant: LimitBasis["nearestMutant"]
) => {
  const limit: Limit = {
    value,
    basis: { goodMax, noiseFloor: PIXEL_SHARE_NOISE_FLOOR, nearestMutant },
  };

  return limit;
};

export const CALIBRATION: Readonly<Record<OsFamily, CalibrationRecord>> = {
  darwin: {
    measurement: {
      runs: 4,
      source:
        "phase-1 macos-latest CI run (3 repetitions) and one local macOS 26 run, judged by this oracle",
      confirmed: true,
    },
    wordYBand: {
      min: -0.239,
      max: -0.213,
      basis: { goodMin: -0.2387, goodMax: -0.2133, goodWords: 1572 },
    },
    limits: {
      wordXPx: geometry(1, 0.0156, {
        case: "shadow/narrow-letters",
        value: 23.2,
      }),
      wordYExcessPx: geometry(1, 0, {
        case: "responsive/offset",
        value: 15.81,
      }),
      pageSizePx: geometry(1, 0.005, {
        case: "dark/white-margin",
        value: 8,
      }),
      graphicsOverall: pixelShare(0.004, 0.000053, {
        case: "fixed-header/fixed-bleed",
        value: 0.0575,
      }),
      graphicsWorstBand: pixelShare(0.004, 0.00025, {
        case: "fixed-sticky/no-backgrounds",
        value: 0.545,
      }),
    },
  },
  linux: {
    measurement: {
      runs: 3,
      source:
        "phase-1 ubuntu-latest CI run (3 repetitions), judged by this oracle on macOS; confirmed by CI run 46134426249 on commit 9abd9c1, judged on ubuntu-latest",
      confirmed: true,
    },
    wordYBand: {
      min: -0.062,
      max: 0.099,
      basis: { goodMin: -0.0616, goodMax: 0.0986, goodWords: 1602 },
    },
    limits: {
      wordXPx: geometry(1.8, 0.4375, {
        case: "video/narrow-letters",
        value: 23.81,
      }),
      wordYExcessPx: geometry(1, 0, { case: "canvas/offset", value: 13.49 }),
      pageSizePx: geometry(1, 0.19, { case: "dark/white-margin", value: 8 }),
      graphicsOverall: pixelShare(0.004, 0.000014, {
        case: "fixed-header/fixed-bleed",
        value: 0.0624,
      }),
      graphicsWorstBand: pixelShare(0.004, 0.000059, {
        case: "fixed-header/fixed-bleed",
        value: 0.8457,
      }),
    },
  },
};

export const OVERRIDE_BASIS = {
  canvas: {
    graphicsOverall: pixelShare(0.023, 0.0058, {
      case: "canvas/blank-canvas",
      value: 0.8004,
    }),
    graphicsWorstBand: pixelShare(0.063, 0.0157, {
      case: "canvas/blank-canvas",
      value: 0.9469,
    }),
  },
} as const satisfies Readonly<
  Record<string, Readonly<Partial<Record<LimitName, Limit>>>>
>;

export const calibrationFor = (
  os: OsFamily,
  override: CalibrationOverride = {}
) => {
  const record = CALIBRATION[os];

  const limit = (name: LimitName) =>
    override[name] ?? record.limits[name].value;

  const calibration: Calibration = {
    wordXPx: limit("wordXPx"),
    wordYBand: { min: record.wordYBand.min, max: record.wordYBand.max },
    wordYExcessPx: limit("wordYExcessPx"),
    pageSizePx: limit("pageSizePx"),
    graphicsOverall: limit("graphicsOverall"),
    graphicsWorstBand: limit("graphicsWorstBand"),
  };

  return calibration;
};

const OVERRIDE_PAIR = /^(?<key>[A-Za-z]+)=(?<value>[^=]+)$/u;

const isLimitName = (key: string): key is LimitName =>
  LIMIT_NAMES.some((name) => name === key);

export const parseCalibrationOverride = (content: string, file = "fixture") => {
  const override: Partial<Record<LimitName, number>> = {};

  for (const pair of content
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean)) {
    const groups = OVERRIDE_PAIR.exec(pair)?.groups;
    const key = groups?.key ?? "";
    const value = Number(groups?.value);

    if (!isLimitName(key)) {
      throw new Error(`${file}: unexpected entry ${JSON.stringify(pair)}`);
    }

    if (!Number.isFinite(value) || value < 0) {
      throw new Error(
        `${file}: ${key} must be a non-negative number, got ${groups?.value}`
      );
    }

    override[key] = value;
  }

  const result: CalibrationOverride = override;

  return result;
};
