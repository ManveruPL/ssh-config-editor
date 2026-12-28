import {
  type Block,
  type ConfigDocument,
  GLOBAL_BLOCK_ID,
  type Line,
  lineArguments,
  lineValue,
} from "./document";
import { isKnownKeyword } from "./keywords";
import { findIgnored } from "./order";
import { matchesPattern } from "./pattern";
import { sameKeyword } from "./syntax";

export type Warning = { blockId: string; lineId?: string; message: string };

/** What is known about the other files that belong to the same config. */
export type Surroundings = {
  others: readonly ConfigDocument[];
  /** False when there may be more files than these, so that nothing is reported as missing. */
  complete: boolean;
};

/** Things that are probably mistakes. None of them stop the user from saving. */
export function findWarnings(
  document: ConfigDocument,
  { others, complete }: Surroundings = { others: [], complete: !hasInclude(document) },
): Warning[] {
  const warnings: Warning[] = [];
  if (document.bom) {
    warnings.push({
      blockId: GLOBAL_BLOCK_ID,
      message: "The file starts with a byte order mark, which ssh rejects.",
    });
  }

  const hosts = [document, ...others]
    .flatMap((file) => file.blocks)
    .filter((block) => block.kind === "host");
  const elsewhere = new Set(others.flatMap((file) => file.blocks.flatMap(plainAliases)));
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
        } else if (elsewhere.has(alias)) {
          warn(
            block.header,
            `“${alias}” is also set in another file. ssh uses the first value it finds.`,
          );
        }
        seen.add(alias);
      }
    }
    for (const line of block.header ? [block.header, ...block.body] : block.body) {
      const problem = lineProblem(line);
      if (problem) warn(line, problem);
      if (line.kind !== "directive" || !sameKeyword(line.keyword, "proxyjump")) continue;
      const missing = !complete
        ? []
        : jumpAliases(line).filter((alias) => !isDefined(hosts, alias));
      for (const alias of missing) {
        warn(line, `No host here is named “${alias}”, which ProxyJump refers to.`);
      }
    }
  }
  return [...warnings, ...findIgnored(document)];
}

function hasInclude(document: ConfigDocument): boolean {
  return document.lines.some((line) => sameKeyword(line.keyword, "include"));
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
  if (sameKeyword(line.keyword, "match")) return matchProblem(lineArguments(line));
  if (sameKeyword(line.keyword, "port") && !isValidPort(lineArguments(line)[0] ?? "")) {
    return "Port must be a number from 1 to 65535.";
  }
  return undefined;
}

/** The names of a host that are not patterns. */
export function plainAliases(block: Block): string[] {
  const patterns = block.kind === "host" && block.header ? lineArguments(block.header) : [];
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
    return patterns.some((pattern) => /[^*]/.test(pattern) && matchesPattern(pattern, alias));
  });
}

const PLAIN_CONDITIONS = new Set(["all", "canonical", "final"]);
const VALUE_CONDITIONS = new Set([
  "command",
  "exec",
  "host",
  "localnetwork",
  "localuser",
  "originalhost",
  "sessiontype",
  "tagged",
  "user",
  "version",
]);

function matchProblem(args: string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const [name = "", ...value] = (args[i] ?? "").replace(/^!/, "").split("=");
    const condition = name.toLowerCase();
    if (PLAIN_CONDITIONS.has(condition)) {
      if (condition === "all" && i < args.length - 1) return "“all” must be the last condition.";
      continue;
    }
    if (!VALUE_CONDITIONS.has(condition)) return `“${name}” is not a known Match condition.`;
    if (!(value.length > 0 ? value.join("=") : args[++i])) {
      return `The Match condition “${name}” has no value.`;
    }
  }
  return undefined;
}
