import type { Box, PdfWord, ScreenChar } from "./evidence.ts";

const WHITESPACE = /\s+/gu;

export const normalizeText = (s: string) =>
  s.normalize("NFKC").replaceAll(WHITESPACE, "");

export interface WordMatch {
  readonly word: PdfWord;
  readonly screenBox: Box;
}

export interface WordMatching {
  readonly matches: readonly WordMatch[];
  readonly unmatchedWords: readonly PdfWord[];
  readonly matchedChars: ReadonlySet<number>;
}

const unionBox = (boxes: readonly Box[]) => {
  const box: Box = [
    Math.min(...boxes.map((b) => b[0])),
    Math.min(...boxes.map((b) => b[1])),
    Math.max(...boxes.map((b) => b[2])),
    Math.max(...boxes.map((b) => b[3])),
  ];

  return box;
};

export const matchWords = (
  chars: readonly ScreenChar[],
  words: readonly PdfWord[]
) => {
  const claimed = new Uint8Array(chars.length);

  const fitsAt = (cs: readonly string[], at: number) =>
    at + cs.length <= chars.length &&
    cs.every((c, k) => claimed[at + k] === 0 && chars[at + k]?.char === c);

  const findFrom = (cs: readonly string[], from: number, to: number) => {
    let found: number | undefined;

    for (let i = from; i < to && found === undefined; i += 1) {
      if (fitsAt(cs, i)) {
        found = i;
      }
    }

    return found;
  };

  const matches: WordMatch[] = [];
  const unmatchedWords: PdfWord[] = [];
  let cursor = 0;

  const findInOrder = (cs: readonly string[]) =>
    findFrom(cs, cursor, chars.length);

  const findOutOfOrder = (cs: readonly string[]) => findFrom(cs, 0, cursor);

  for (const word of words) {
    // oxlint-disable-next-line typescript/no-misused-spread -- the screen side holds one entry per code point, so words split the same way
    const cs = [...normalizeText(word.text)];

    if (cs.length === 0) {
      continue;
    }

    const at = findInOrder(cs) ?? findOutOfOrder(cs);

    if (at === undefined) {
      unmatchedWords.push(word);
      continue;
    }

    claimed.fill(1, at, at + cs.length);
    matches.push({
      word,
      screenBox: unionBox(chars.slice(at, at + cs.length).map((c) => c.box)),
    });

    if (at >= cursor) {
      cursor = at + cs.length;
    }
  }

  const matchedChars = new Set<number>();

  for (const [i, c] of claimed.entries()) {
    if (c !== 0) {
      matchedChars.add(i);
    }
  }

  const matching: WordMatching = { matches, unmatchedWords, matchedChars };

  return matching;
};
