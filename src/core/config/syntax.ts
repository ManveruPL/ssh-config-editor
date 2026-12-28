/**
 * Splits one config line the way OpenSSH does (`readconf.c` and `argv_split` in `misc.c`).
 * The behaviour is checked against the real `ssh` in tests/core/openssh.test.ts.
 */

export type LineKind = "blank" | "comment" | "directive" | "invalid";

export type LineProblem = "missing-keyword" | "missing-value" | "unbalanced-quotes";

export type LineSyntax = {
  kind: LineKind;
  /** The keyword as written, without quotes. Compare it with `sameKeyword`. */
  keyword?: string;
  /** Position of the value inside the line. Empty when the value is missing. */
  value?: { start: number; end: number };
  problem?: LineProblem;
};

/** These options take the rest of the line as it is, including any `#`. */
const COMMAND_KEYWORDS = new Set([
  "proxycommand",
  "localcommand",
  "remotecommand",
  "knownhostscommand",
]);

export function sameKeyword(a: string | undefined, b: string): boolean {
  return a?.toLowerCase() === b.toLowerCase();
}

export function parseLine(raw: string): LineSyntax {
  const end = trimmedEnd(raw);
  const start = skip(raw, 0, end, " \t\r");
  if (start >= end) return { kind: "blank" };
  if (raw[start] === "#") return { kind: "comment" };

  const word = readKeyword(raw, start, end);
  if (!word) return { kind: "invalid", problem: "missing-keyword" };
  const { keyword } = word;
  const isCommand = COMMAND_KEYWORDS.has(keyword.toLowerCase());

  let valueStart = skip(raw, word.end, end, " \t\r");
  if (isCommand) {
    valueStart = skip(raw, valueStart, end, " \t\r=");
  } else if (raw[valueStart] === "=" && !word.quoted) {
    valueStart = skip(raw, valueStart + 1, end, " \t\r");
  }

  const text = raw.slice(valueStart, end);
  const split = splitArguments(text);
  if (split.unbalanced) {
    const value = { start: valueStart, end };
    return { kind: "invalid", keyword, value, problem: "unbalanced-quotes" };
  }
  const valueEnd = isCommand ? end : valueStart + split.end;
  const value = { start: valueStart, end: valueEnd };
  if (valueEnd === valueStart) {
    return { kind: "invalid", keyword, value, problem: "missing-value" };
  }
  return { kind: "directive", keyword, value };
}

export type SplitResult = {
  args: string[];
  /** Offset just after the last argument; a trailing comment starts later. */
  end: number;
  unbalanced: boolean;
};

export function splitArguments(text: string): SplitResult {
  const args: string[] = [];
  let end = 0;
  let i = 0;
  while (i < text.length) {
    if (isBlank(text[i])) {
      i++;
      continue;
    }
    if (text[i] === "#") break;

    let arg = "";
    let quote = "";
    for (; i < text.length; i++) {
      const char = text.charAt(i);
      const next = text.charAt(i + 1);
      if (char === "\\" && isEscapable(next, quote !== "")) {
        arg += next;
        i++;
      } else if (quote) {
        if (char === quote) quote = "";
        else arg += char;
      } else if (isBlank(char)) {
        break;
      } else if (char === '"' || char === "'") {
        quote = char;
      } else {
        arg += char;
      }
    }
    if (quote) return { args, end, unbalanced: true };
    args.push(arg);
    end = i;
  }
  return { args, end, unbalanced: false };
}

/** Writes one argument so that `splitArguments` reads it back, quoting only when needed. */
export function quoteArgument(arg: string): string {
  const plain = splitArguments(arg);
  const readsBack = !plain.unbalanced && plain.args.length === 1 && plain.args[0] === arg;
  if (readsBack && plain.end === arg.length && !arg.startsWith("=")) return arg;

  let quoted = "";
  for (let i = 0; i < arg.length; i++) {
    const char = arg.charAt(i);
    const next = arg.charAt(i + 1);
    const escape = char === '"' || (char === "\\" && (next === "" || isEscapable(next, true)));
    quoted += escape ? `\\${char}` : char;
  }
  return `"${quoted}"`;
}

function isBlank(char: string | undefined): boolean {
  return char === " " || char === "\t";
}

function isEscapable(char: string, insideQuotes: boolean): boolean {
  return char === '"' || char === "'" || char === "\\" || (char === " " && !insideQuotes);
}

/** Quotes may cover all or part of a keyword: `"User"` and `Us"er"` both mean `User`. */
function readKeyword(raw: string, start: number, end: number) {
  let i = start;
  while (i < end && !' \t\r="'.includes(raw.charAt(i))) i++;
  let keyword = raw.slice(start, i);
  const quoted = raw[i] === '"';
  if (quoted) {
    const close = raw.indexOf('"', i + 1);
    if (close === -1) return undefined;
    keyword += raw.slice(i + 1, close);
    i = close + 1;
  }
  return keyword ? { keyword, end: i, quoted } : undefined;
}

function skip(text: string, from: number, end: number, chars: string): number {
  let i = from;
  while (i < end && chars.includes(text.charAt(i))) i++;
  return i;
}

function trimmedEnd(raw: string): number {
  let end = raw.length;
  while (end > 0 && " \t\r\f".includes(raw.charAt(end - 1))) end--;
  return end;
}
