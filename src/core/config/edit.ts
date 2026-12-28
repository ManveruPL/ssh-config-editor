import {
  type Block,
  type ConfigDocument,
  createDocument,
  createLine,
  type Eol,
  GLOBAL_BLOCK_ID,
  indentation,
  isCatchAll,
  type Line,
  parseConfig,
} from "./document";
import { parseLine, quoteArgument, sameKeyword } from "./syntax";

/** The requested edit would produce a line that OpenSSH reads differently or rejects. */
export class ConfigEditError extends Error {
  override name = "ConfigEditError";
}

export type NewOption = { keyword: string; value: string };

/**
 * Replaces the value of one line and keeps its indentation, spacing and trailing comment.
 * `value` is config syntax: pass free text such as a path through `quoteArgument` first.
 */
export function setOption(document: ConfigDocument, lineId: string, value: string): ConfigDocument {
  const line = document.lines.find((candidate) => candidate.id === lineId);
  if (!line?.keyword || !line.value) throw new ConfigEditError("This line has no option to set");
  return replaceLine(document, line, withValue(line, value));
}

/** Adds an option after the last one with the same keyword, or else at the end of the block. */
export function addOption(
  document: ConfigDocument,
  blockId: string,
  option: NewOption,
): ConfigDocument {
  const block = findBlock(document, blockId);
  const settings = block.body.filter(isSetting);
  const previous =
    settings.findLast((line) => sameKeyword(line.keyword, option.keyword)) ?? settings.at(-1);

  if (!previous && !block.header) {
    const line = optionLine(option, "", mainEol(document));
    const index = locate(document, block).end;
    return withLines(document, insertBlock(document, document.lines, index, [line]));
  }
  const indent = previous ? indentation(previous) : optionIndent(document);
  const anchor = previous ?? block.header;
  const index = document.lines.findIndex((line) => line === anchor) + 1;
  const line = optionLine(option, indent, mainEol(document));
  return withLines(document, document.lines.toSpliced(index, 0, line));
}

export function removeOption(document: ConfigDocument, lineId: string): ConfigDocument {
  const index = document.lines.findIndex((line) => line.id === lineId);
  const line = document.lines[index];
  if (!line || !isSetting(line)) throw new ConfigEditError("This line is not an option");
  if (document.blocks.some((block) => block.header === line)) {
    throw new ConfigEditError("Delete the block instead of its header");
  }
  return withLines(document, document.lines.toSpliced(index, 1));
}

/** Adds a host above the first catch-all block, because OpenSSH uses the first value it finds. */
export function addBlock(
  document: ConfigDocument,
  patterns: string[],
  options: NewOption[] = [],
): { document: ConfigDocument; blockId: string } {
  return addSection(document, `Host ${formatPatterns(patterns)}`, options);
}

/** Like `addBlock`, for a condition in config syntax, such as `user git host *.example.com`. */
export function addMatch(
  document: ConfigDocument,
  condition: string,
): { document: ConfigDocument; blockId: string } {
  return addSection(document, `Match ${condition}`, []);
}

function addSection(document: ConfigDocument, headerText: string, options: NewOption[]) {
  const eol = mainEol(document);
  const header = createLine(headerText, eol);
  const indent = optionIndent(document);
  const added = [header, ...options.map((option) => optionLine(option, indent, eol))];
  const catchAll = document.blocks.find(isCatchAll);
  const index = catchAll ? locate(document, catchAll).start : document.lines.length;
  const lines = insertBlock(document, document.lines, index, added);
  return { document: withLines(document, lines), blockId: header.id };
}

/** Copies a block, with its comments, to just below the original. */
export function duplicateBlock(
  document: ConfigDocument,
  blockId: string,
  patterns?: string[],
): { document: ConfigDocument; blockId: string } {
  const block = findMovableBlock(document, blockId);
  const { start, contentEnd } = locate(document, block);
  const eol = mainEol(document);
  const copy = document.lines
    .slice(start, contentEnd)
    .map((line) => createLine(line.raw, line.eol || eol));
  const header = copy[block.leading.length];
  if (!header) throw new ConfigEditError("Unknown block");

  const lines = insertBlock(document, document.lines, contentEnd, copy);
  const duplicated = withLines(document, lines);
  return {
    document: patterns ? renameHost(duplicated, header.id, patterns) : duplicated,
    blockId: header.id,
  };
}

/** Deletes a block with its own comments. Separate comments further down stay in the file. */
export function deleteBlock(document: ConfigDocument, blockId: string): ConfigDocument {
  return withLines(document, cutBlock(document, findMovableBlock(document, blockId)).remaining);
}

/** Swaps a block with the one above or below it. Does nothing at the start or end of the file. */
export function shiftBlock(
  document: ConfigDocument,
  blockId: string,
  direction: "up" | "down",
): ConfigDocument {
  const { blocks } = document;
  const index = blocks.indexOf(findMovableBlock(document, blockId));
  // The global section always stays first.
  if (index === (direction === "up" ? 1 : blocks.length - 1)) return document;
  const before = blocks[direction === "up" ? index - 1 : index + 2];
  return moveBlock(document, blockId, before?.id ?? null);
}

/** Moves a block to just above another one, or to the end of the file. */
export function moveBlock(
  document: ConfigDocument,
  blockId: string,
  beforeId: string | null,
): ConfigDocument {
  const block = findMovableBlock(document, blockId);
  const target = beforeId === null ? undefined : findMovableBlock(document, beforeId);
  const following = document.blocks[document.blocks.indexOf(block) + 1];
  if (target === block || target === following) return document;

  const { cut, remaining } = cutBlock(document, block);
  const first = target && (target.leading[0] ?? target.header);
  const index = first ? remaining.indexOf(first) : remaining.length;
  return withLines(document, insertBlock(document, remaining, index, cut));
}

export function renameHost(
  document: ConfigDocument,
  blockId: string,
  patterns: string[],
): ConfigDocument {
  const block = findMovableBlock(document, blockId);
  if (block.kind !== "host") throw new ConfigEditError("Only Host blocks have patterns");
  return setOption(document, blockId, formatPatterns(patterns));
}

/** Takes over a whole new text, such as a backup. Lines that did not change keep their ids. */
export function replaceText(document: ConfigDocument, text: string): ConfigDocument {
  const parsed = parseConfig(text);
  return createDocument(parsed.bom, matchLines(document.lines, parsed.lines, isSameLine));
}

/** The text for an editor that only knows "\n". Undo that with `replaceEditorText`. */
export function toEditorText(document: ConfigDocument): string {
  return document.lines.map((line) => line.raw + (line.eol && "\n")).join("");
}

/** Takes over an edited `toEditorText`, keeping the line endings and byte order mark. */
export function replaceEditorText(document: ConfigDocument, text: string): ConfigDocument {
  const eol = mainEol(document);
  const texts = text.split("\n");
  const hasFinalNewline = texts.at(-1) === "";
  if (hasFinalNewline) texts.pop();
  const edited = texts.map((raw) => createLine(raw, eol));

  const old = new Map(document.lines.map((line) => [line.id, line]));
  const lines = matchLines(document.lines, edited, isSameText).map((line, index) => {
    const before = old.get(line.id);
    const isLast = index === edited.length - 1;
    const lineEol = isLast && !hasFinalNewline ? "" : before?.eol || eol;
    // Text pasted from Windows programs brings carriage returns along.
    const raw = line === before ? line.raw : line.raw.replace(/\r+$/, "");
    if (raw === line.raw && lineEol === line.eol) return line;
    return { ...createLine(raw, lineEol), id: line.id };
  });
  return createDocument(document.bom, lines);
}

function isSameText(a: Line, b: Line): boolean {
  return a.raw === b.raw;
}

function isSameLine(a: Line, b: Line): boolean {
  return a.raw === b.raw && a.eol === b.eol;
}

/**
 * Gives new lines the identity of the old ones they match: those in the unchanged start and end,
 * and in between those whose text occurs only once. Other lines are matched by position, if none
 * were added or removed.
 */
function matchLines(
  before: readonly Line[],
  after: readonly Line[],
  isSame: (before: Line, after: Line) => boolean,
): Line[] {
  const shortest = Math.min(before.length, after.length);
  const same = (index: number) => {
    const [a, b] = [before.at(index), after.at(index)];
    return a !== undefined && b !== undefined && isSame(a, b);
  };
  let head = 0;
  while (head < shortest && same(head)) head++;
  let tail = 0;
  while (tail < shortest - head && same(-1 - tail)) tail++;

  const oldLines = before.slice(head, before.length - tail);
  const newLines = after.slice(head, after.length - tail);
  const oldByText = uniqueByText(oldLines);
  const newByText = uniqueByText(newLines);
  const matches = newLines.map((line) =>
    newByText.has(line.raw) ? oldByText.get(line.raw) : undefined,
  );
  const taken = new Set(matches);
  const sameCount = before.length === after.length;
  const changed = newLines.map((line, index) => {
    const neighbour = sameCount ? oldLines[index] : undefined;
    const old = matches[index] ?? (taken.has(neighbour) ? undefined : neighbour);
    if (!old) return line;
    return isSame(old, line) ? old : { ...line, id: old.id };
  });
  return [...before.slice(0, head), ...changed, ...before.slice(before.length - tail)];
}

/** The lines whose text occurs only once. */
function uniqueByText(lines: readonly Line[]): Map<string, Line> {
  const unique = new Map<string, Line>();
  const seen = new Set<string>();
  for (const line of lines) {
    if (seen.has(line.raw)) unique.delete(line.raw);
    else unique.set(line.raw, line);
    seen.add(line.raw);
  }
  return unique;
}

function findBlock(document: ConfigDocument, id: string): Block {
  const block = document.blocks.find((candidate) => candidate.id === id);
  if (!block) throw new ConfigEditError("Unknown block");
  return block;
}

function findMovableBlock(document: ConfigDocument, id: string): Block {
  if (id === GLOBAL_BLOCK_ID) throw new ConfigEditError("The global section has no header");
  return findBlock(document, id);
}

/** Options, including malformed ones, as opposed to blank lines and comments. */
function isSetting(line: Line): boolean {
  return line.kind === "directive" || line.kind === "invalid";
}

function withValue(line: Line, input: string): Line {
  const value = input.replace(/^[ \t]+|[ \t]+$/g, "");
  if (!line.value || !value) throw new ConfigEditError("The value is empty");
  if (/[\r\n]/.test(value)) throw new ConfigEditError("The value contains a line break");

  let before = line.raw.slice(0, line.value.start);
  let after = line.raw.slice(line.value.end);
  // "Port" and "Port # comment" have no gap to put the value in.
  if (!/[ \t=]$/.test(before)) before += " ";
  if (/^[^ \t\r\f]/.test(after)) after = ` ${after}`;
  const raw = before + value + after;
  const syntax = parseLine(raw);
  const start = before.length;
  // Reading the line back catches stray quotes, a "#" that starts a comment, and a leading "=".
  const readsBack =
    syntax.kind === "directive" &&
    syntax.value?.start === start &&
    syntax.value.end === start + value.length;
  if (!readsBack) throw new ConfigEditError("The value needs quotes or has unbalanced ones");
  return { id: line.id, raw, eol: line.eol, ...syntax };
}

function optionLine({ keyword, value }: NewOption, indent: string, eol: Eol): Line {
  if (!/^[a-z][a-z0-9]*$/i.test(keyword)) throw new ConfigEditError("Invalid option name");
  if (sameKeyword(keyword, "host") || sameKeyword(keyword, "match")) {
    throw new ConfigEditError("Host and Match start a new block");
  }
  return withValue(createLine(`${indent}${keyword}`, eol), value);
}

function formatPatterns(patterns: string[]): string {
  if (patterns.length === 0 || patterns.some((pattern) => pattern.trim() === "")) {
    throw new ConfigEditError("A host pattern is empty");
  }
  if (patterns.some((pattern) => /[\r\n]/.test(pattern))) {
    throw new ConfigEditError("A host pattern contains a line break");
  }
  return patterns.map(quoteArgument).join(" ");
}

function replaceLine(document: ConfigDocument, line: Line, replacement: Line): ConfigDocument {
  const lines = document.lines.map((candidate) => (candidate === line ? replacement : candidate));
  return createDocument(document.bom, lines);
}

/** Only the last line may lack a line ending, so fix one that is no longer last. */
function withLines(document: ConfigDocument, lines: readonly Line[]): ConfigDocument {
  const eol = mainEol(document);
  const last = lines.length - 1;
  const complete = lines.map((line, index) =>
    line.eol === "" && index < last ? { ...line, eol } : line,
  );
  return createDocument(document.bom, complete);
}

function mainEol(document: ConfigDocument): Eol {
  const crlf = document.lines.filter((line) => line.eol === "\r\n").length;
  const lf = document.lines.filter((line) => line.eol === "\n").length;
  return crlf > lf ? "\r\n" : "\n";
}

function optionIndent(document: ConfigDocument): string {
  const options = document.blocks.filter((block) => block.header).flatMap((block) => block.body);
  const sample = options.find(isSetting);
  return sample ? indentation(sample) : "  ";
}

/** Line positions of a block. `contentEnd` leaves out blank lines and separate comments below. */
function locate(document: ConfigDocument, block: Block) {
  let start = 0;
  for (const other of document.blocks) {
    if (other === block) break;
    start += blockLength(other);
  }
  const bodyStart = start + blockLength(block) - block.body.length;
  return {
    start,
    contentEnd: bodyStart + contentLength(block),
    end: start + blockLength(block),
  };
}

function blockLength(block: Block): number {
  return block.leading.length + (block.header ? 1 : 0) + block.body.length;
}

/**
 * How much of the body belongs to the block: up to its last option or indented comment, plus any
 * comments attached to that. A comment after a blank line, such as "# Work servers", does not.
 */
function contentLength(block: Block): number {
  const headerIndent = block.header ? indentation(block.header).length : 0;
  let length =
    block.body.findLastIndex(
      (line) =>
        isSetting(line) || (line.kind === "comment" && indentation(line).length > headerIndent),
    ) + 1;
  while (block.body[length]?.kind === "comment") length++;
  return length;
}

/** Takes a block out together with the blank lines that separated it from its neighbour. */
function cutBlock(document: ConfigDocument, block: Block): { cut: Line[]; remaining: Line[] } {
  const { start, contentEnd } = locate(document, block);
  const { lines } = document;
  let from = start;
  let to = contentEnd;
  while (lines[to]?.kind === "blank") to++;
  if (to === lines.length) {
    while (lines[from - 1]?.kind === "blank") from--;
  }
  return {
    cut: lines.slice(start, contentEnd),
    remaining: [...lines.slice(0, from), ...lines.slice(to)],
  };
}

/** Inserts lines as their own paragraph, following how the document separates its blocks. */
function insertBlock(
  document: ConfigDocument,
  lines: readonly Line[],
  index: number,
  added: Line[],
): Line[] {
  const eol = mainEol(document);
  const spaced = separatesBlocks(document);
  const previous = lines[index - 1];
  const next = lines[index];
  const last = added.at(-1);
  // Without a blank line, a comment would attach itself to the header below it.
  const gapBefore =
    previous && previous.kind !== "blank" && (spaced || previous.kind === "comment");
  const gapAfter = next && next.kind !== "blank" && (spaced || last?.kind === "comment");
  return [
    ...lines.slice(0, index),
    ...(gapBefore ? [createLine("", eol)] : []),
    ...added,
    ...(gapAfter ? [createLine("", eol)] : []),
    ...lines.slice(index),
  ];
}

function separatesBlocks(document: ConfigDocument): boolean {
  const [, first, ...others] = document.blocks;
  if (!first || others.length === 0) return true;
  return others.some((block) => {
    const { start } = locate(document, block);
    return document.lines[start - 1]?.kind === "blank";
  });
}
