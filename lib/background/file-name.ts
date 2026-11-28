const MAX_TITLE_LENGTH = 100;
const FALLBACK_TITLE = "e2p";

const UNSAFE_CHARACTERS = /[\\/:*?"<>|~\p{Cc}]+/gu;
const WHITESPACE_RUN = /\s+/gu;
const EDGE_DOTS_AND_SPACES = /^[.\s]+|[.\s]+$/gu;

const pad = (value: number) => String(value).padStart(2, "0");

const timestamp = (date: Date) =>
  `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;

export const fileNameFor = (title: string | undefined, date: Date) => {
  const safe = (title ?? "")
    .replaceAll(UNSAFE_CHARACTERS, " ")
    .replaceAll(WHITESPACE_RUN, " ")
    .slice(0, MAX_TITLE_LENGTH)
    .replaceAll(EDGE_DOTS_AND_SPACES, "");

  return `${safe || FALLBACK_TITLE} ${timestamp(date)}.pdf`;
};
