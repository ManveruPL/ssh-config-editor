import {
  type Block,
  type ConfigDocument,
  GLOBAL_BLOCK_ID,
  type Line,
  lineArguments,
  lineValue,
} from "./document";
import { isKnownKeyword } from "./keywords";
import { sameKeyword } from "./syntax";

export type Warning = { blockId: string; lineId?: string; message: string };

/** Things that are probably mistakes. None of them stop the user from saving. */
export function findWarnings(document: ConfigDocument): Warning[] {
  const warnings: Warning[] = [];
  if (document.bom) {
    warnings.push({
      blockId: GLOBAL_BLOCK_ID,
      message: "The file starts with a byte order mark, which ssh rejects.",
    });
  }

  const hosts = document.blocks.filter((block) => block.kind === "host");
  const hasInclude = document.lines.some((line) => sameKeyword(line.keyword, "include"));
  const seen = new Set<string>();
  for (const block of document.blocks) {
    const warn = (line: Line, message: string) =>
      warnings.push({ blockId: block.id, lineId: line.id, message });

    if (block.header && block.kind === "host") {
      for (const alias of plainAliases(block)) {
        if (seen.has(alias)) {
          warn(
            block.header,
            `“${alias}” is also set further up. ssh uses the first value it finds.`,
          );
        }
        seen.add(alias);
      }
    }
    for (const line of block.header ? [block.header, ...block.body] : block.body) {
      const problem = lineProblem(line);
      if (problem) warn(line, problem);
      if (line.kind !== "directive" || !sameKeyword(line.keyword, "proxyjump")) continue;
      // An included file may define the jump host, so only judge complete configs.
      const missing = hasInclude
        ? []
        : jumpAliases(line).filter((alias) => !isDefined(hosts, alias));
      for (const alias of missing) {
        warn(line, `No host here is named “${alias}”, which ProxyJump refers to.`);
      }
    }
  }
  return warnings;
}

export function isValidPort(text: string): boolean {
  return /^\d{1,5}$/.test(text) && Number(text) >= 1 && Number(text) <= 65_535;
}

function lineProblem(line: Line): string | undefined {
  if (line.problem === "missing-keyword") return `ssh cannot read this line: ${line.raw.trim()}`;
  if (line.problem === "missing-value") return `${line.keyword} has no value.`;
  if (line.problem === "unbalanced-quotes")
    return `${line.keyword} has a quote that is not closed.`;
  if (!line.keyword) return undefined;
  if (!isKnownKeyword(line.keyword)) return `${line.keyword} is not a known option.`;
  if (sameKeyword(line.keyword, "port") && !isValidPort(lineArguments(line)[0] ?? "")) {
    return "Port must be a number from 1 to 65535.";
  }
  return undefined;
}

function plainAliases(block: Block): string[] {
  const patterns = block.header ? lineArguments(block.header) : [];
  return [...new Set(patterns)].filter((pattern) => !/[*?!]/.test(pattern));
}

/** The jump hosts that look like an alias, as opposed to an address or `none`. */
function jumpAliases(line: Line): string[] {
  return lineValue(line)
    .split(",")
    .map((jump) =>
      jump
        .trim()
        .replace(/^ssh:\/\//, "")
        .replace(/^.*@/, "")
        .replace(/:\d+$/, ""),
    )
    .filter((host) => /^[\w-]+$/.test(host) && !["none", "localhost"].includes(host.toLowerCase()));
}

function isDefined(hosts: Block[], alias: string): boolean {
  return hosts.some((block) => {
    const patterns = block.header ? lineArguments(block.header) : [];
    // `Host *` matches everything, so it says nothing about whether the alias exists.
    return patterns.some((pattern) => /[^*]/.test(pattern) && matches(pattern, alias));
  });
}

function matches(pattern: string, alias: string): boolean {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`^${escaped.replaceAll("*", ".*").replaceAll("?", ".")}$`, "i").test(alias);
}
