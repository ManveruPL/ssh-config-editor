import {
  addOption,
  type Block,
  type ConfigDocument,
  ConfigEditError,
  findForwards,
  isValidPort,
  type Line,
  lineArguments,
  lineValue,
  quoteArgument,
  removeOption,
  renameHost,
  sameKeyword,
  setOption,
  splitArguments,
} from "../../core/config";

/** Options with their own field. All others are listed as rows below them. */
export const MAIN_KEYWORDS = ["HostName", "User", "Port", "ProxyJump", "IdentityFile"] as const;
export type MainKeyword = (typeof MAIN_KEYWORDS)[number];

/** These add up when repeated. For the others, ssh uses only the first line. */
const REPEATABLE: readonly MainKeyword[] = ["IdentityFile"];

export function findBlock(document: ConfigDocument, blockId: string): Block | undefined {
  return document.blocks.find((block) => block.id === blockId);
}

export function optionLines(block: Block | undefined, keyword: MainKeyword): Line[] {
  return (block?.body ?? []).filter(
    (line) => line.kind === "directive" && sameKeyword(line.keyword, keyword),
  );
}

/** Options without a field of their own, including repeats that ssh ignores. */
export function otherLines(block: Block): Line[] {
  const shown = new Set([
    ...findForwards(block).map((forward) => forward.line),
    ...MAIN_KEYWORDS.flatMap((keyword) => {
      const lines = optionLines(block, keyword);
      return REPEATABLE.includes(keyword) ? lines : lines.slice(0, 1);
    }),
  ]);
  return block.body.filter((line) => line.kind === "directive" && !shown.has(line));
}

/** The text to show in a field, without config quoting. Empty when the option is not set. */
export function readOption(
  document: ConfigDocument,
  blockId: string,
  keyword: MainKeyword,
  index = 0,
): string {
  const line = optionLines(findBlock(document, blockId), keyword)[index];
  if (!line) return "";
  return keyword === "ProxyJump" ? lineValue(line) : lineArguments(line).join(" ");
}

/** Sets an option from the text in a field. Empty text removes it. */
export function writeOption(
  document: ConfigDocument,
  blockId: string,
  keyword: MainKeyword,
  input: string,
  index = 0,
): ConfigDocument {
  const text = input.trim();
  const line = optionLines(findBlock(document, blockId), keyword)[index];
  if (!text) return line ? removeOption(document, line.id) : document;
  if (keyword === "Port" && !isValidPort(text)) {
    throw new ConfigEditError("Enter a number from 1 to 65535");
  }
  const value = formatValue(keyword, text);
  return line
    ? setOption(document, line.id, value)
    : addOption(document, blockId, { keyword, value });
}

function formatValue(keyword: MainKeyword, text: string): string {
  if (keyword === "ProxyJump") return text;
  // Windows puts quotes around a path that is copied from Explorer.
  const pasted = keyword === "IdentityFile" ? /^"([^"]+)"$/.exec(text)?.[1] : undefined;
  return quoteArgument(pasted ?? text);
}

export function readPatterns(document: ConfigDocument, blockId: string): string {
  const header = findBlock(document, blockId)?.header;
  return header ? lineValue(header) : "";
}

export function writePatterns(
  document: ConfigDocument,
  blockId: string,
  text: string,
): ConfigDocument {
  const { args, unbalanced } = splitArguments(text);
  if (unbalanced) throw new ConfigEditError("Close the quote");
  if (args.length === 0) throw new ConfigEditError("Enter at least one name");
  return renameHost(document, blockId, args);
}

/** `base`, or `base-2` and so on when a host already has that name. */
export function unusedAlias(document: ConfigDocument, base: string): string {
  const used = new Set(
    document.blocks.flatMap((block) => (block.header ? lineArguments(block.header) : [])),
  );
  let alias = base;
  for (let number = 2; used.has(alias); number++) alias = `${base}-${number}`;
  return alias;
}

/** What to call a copy of a block, or undefined for a Match block, which has no name. */
export function copyPatterns(document: ConfigDocument, block: Block): string[] | undefined {
  if (block.kind !== "host" || !block.header) return undefined;
  const alias = lineArguments(block.header).find((pattern) => !/[*?!]/.test(pattern));
  return [unusedAlias(document, alias ? `${alias}-copy` : "new-host")];
}
