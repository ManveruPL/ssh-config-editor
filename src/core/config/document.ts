import { type LineSyntax, parseLine, sameKeyword, splitArguments } from "./syntax";

export type Eol = "\n" | "\r\n";

export type Line = LineSyntax & {
  /** Stays the same when the line is edited. */
  id: string;
  /** Exact text without the line ending. */
  raw: string;
  /** Empty only on a last line without a final newline. */
  eol: Eol | "";
};

export type Block = {
  /** The header line's id, or "global" for the lines before the first header. */
  id: string;
  kind: "global" | "host" | "match";
  /** Comments directly above the header, at the same indentation. They belong to this block. */
  leading: Line[];
  header?: Line;
  body: Line[];
};

/** Never mutated: every edit returns a new document, so old ones can serve as undo history. */
export type ConfigDocument = {
  bom: "" | "\ufeff";
  lines: readonly Line[];
  /** Derived from `lines`. The first block is always the global one. */
  blocks: readonly Block[];
};

export const GLOBAL_BLOCK_ID = "global";

export function parseConfig(text: string): ConfigDocument {
  const bom = text.startsWith("\ufeff") ? "\ufeff" : "";
  const lines: Line[] = [];
  let start = bom.length;
  while (start < text.length) {
    const newline = text.indexOf("\n", start);
    if (newline === -1) {
      lines.push(createLine(text.slice(start), ""));
      break;
    }
    const crlf = newline > start && text[newline - 1] === "\r";
    lines.push(createLine(text.slice(start, crlf ? newline - 1 : newline), crlf ? "\r\n" : "\n"));
    start = newline + 1;
  }
  return createDocument(bom, lines);
}

export function stringifyConfig(document: ConfigDocument): string {
  return document.bom + document.lines.map((line) => line.raw + line.eol).join("");
}

export function createDocument(bom: ConfigDocument["bom"], lines: readonly Line[]): ConfigDocument {
  return { bom, lines, blocks: groupLines(lines) };
}

let lastId = 0;

export function createLine(raw: string, eol: Line["eol"]): Line {
  lastId++;
  return { id: `line-${lastId}`, raw, eol, ...parseLine(raw) };
}

/** The value as written, including quotes but without a trailing comment. */
export function lineValue(line: Line): string {
  return line.value ? line.raw.slice(line.value.start, line.value.end) : "";
}

/** The value split into arguments, with quotes and escapes resolved. */
export function lineArguments(line: Line): string[] {
  return splitArguments(lineValue(line)).args;
}

export function indentation(line: Line): string {
  return /^[ \t]*/.exec(line.raw)?.[0] ?? "";
}

/** True for blocks that apply to every host, such as `Host *` and `Match all`. */
export function isCatchAll(block: Block): boolean {
  if (!block.header) return false;
  const args = lineArguments(block.header);
  if (block.kind === "host") return args.includes("*");
  return args.some((arg) => arg.toLowerCase() === "all");
}

function groupLines(lines: readonly Line[]): Block[] {
  let current: Block = { id: GLOBAL_BLOCK_ID, kind: "global", leading: [], body: [] };
  const blocks = [current];
  for (const line of lines) {
    const kind = headerKind(line);
    if (!kind) {
      current.body.push(line);
      continue;
    }
    const leading = takeLeadingComments(current.body, indentation(line));
    current = { id: line.id, kind, leading, header: line, body: [] };
    blocks.push(current);
  }
  return blocks;
}

/** A malformed header still starts a block, so its options are not shown under the previous host. */
function headerKind(line: Line): "host" | "match" | undefined {
  if (sameKeyword(line.keyword, "host")) return "host";
  if (sameKeyword(line.keyword, "match")) return "match";
  return undefined;
}

function takeLeadingComments(body: Line[], indent: string): Line[] {
  let start = body.length;
  while (start > 0) {
    const line = body[start - 1];
    if (line?.kind !== "comment" || indentation(line) !== indent) break;
    start--;
  }
  return body.splice(start);
}
