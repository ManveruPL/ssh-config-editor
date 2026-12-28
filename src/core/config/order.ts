import { type Block, type ConfigDocument, type Line, lineArguments } from "./document";
import { matchesPattern } from "./pattern";
import type { Warning } from "./validate";

/** ssh uses every line of these. For all other options, only the first one counts. */
const ADD_UP = new Set([
  "certificatefile",
  "dynamicforward",
  "identityfile",
  "include",
  "localforward",
  "remoteforward",
  "sendenv",
]);

/**
 * Options that never take effect, because an earlier line sets the same one for every host they
 * apply to. Leaves out cases that depend on more than the host name.
 */
export function findIgnored(document: ConfigDocument): Warning[] {
  const warnings: Warning[] = [];
  const earlier = new Map<string, Block[]>();
  for (const block of document.blocks) {
    for (const line of block.body) {
      const keyword = line.keyword?.toLowerCase();
      if (line.kind !== "directive" || !keyword || ADD_UP.has(keyword)) continue;
      const setters = earlier.get(keyword) ?? [];
      const winner = findWinner(setters, block);
      if (winner)
        warnings.push({
          blockId: block.id,
          lineId: line.id,
          message: explain(line, winner, block),
        });
      earlier.set(keyword, [...setters, block]);
    }
  }
  return warnings;
}

function findWinner(setters: Block[], block: Block): Block | undefined {
  if (setters.includes(block)) return block;
  const everywhere = setters.find(appliesToAll);
  if (everywhere || block.kind !== "host" || !block.header) return everywhere;
  // Every name needs an earlier block that applies to it, but not necessarily the same one.
  const names = lineArguments(block.header).filter((pattern) => !pattern.startsWith("!"));
  if (names.some((name) => /[*?]/.test(name))) return undefined;
  const winners = names.map((name) => setters.find((setter) => appliesTo(setter, name)));
  return winners.includes(undefined) ? undefined : winners[0];
}

function explain(line: Line, winner: Block, block: Block): string {
  if (winner === block) return `${line.keyword} is set twice here. ssh only uses the first one.`;
  const place = winner.header ? `“${winner.header.raw.trim()}”` : "General options";
  return `${line.keyword} has no effect here, because ${place} further up already sets it.`;
}

function appliesToAll(block: Block): boolean {
  if (!block.header) return true;
  const args = lineArguments(block.header);
  if (block.kind === "match") return args.length === 1 && args[0]?.toLowerCase() === "all";
  return args.includes("*") && !args.some((pattern) => pattern.startsWith("!"));
}

function appliesTo(block: Block, name: string): boolean {
  if (block.kind !== "host" || !block.header) return false;
  const patterns = lineArguments(block.header);
  const excluded = patterns.some(
    (pattern) => pattern.startsWith("!") && matchesPattern(pattern.slice(1), name),
  );
  return !excluded && patterns.some((pattern) => matchesPattern(pattern, name));
}
