import { type Block, type Line, lineArguments } from "./document";
import { ConfigEditError } from "./edit";
import { quoteArgument, sameKeyword } from "./syntax";

export const FORWARD_KEYWORDS = ["LocalForward", "RemoteForward", "DynamicForward"] as const;
export type ForwardKeyword = (typeof FORWARD_KEYWORDS)[number];

export type Forward = {
  line: Line;
  keyword: ForwardKeyword;
  /** Where connections are accepted: `8080`, `address:8080` or a socket path. */
  listen: string;
  /** Where they go: `host:80` or a socket path. Empty for a SOCKS proxy. */
  target: string;
};

/** The port forwardings of a block that a form can show. Leaves out those ssh would reject. */
export function findForwards(block: Block): Forward[] {
  return block.body.flatMap((line) => {
    const keyword = FORWARD_KEYWORDS.find((name) => sameKeyword(line.keyword, name));
    const [listen, target = "", ...rest] = lineArguments(line);
    if (line.kind !== "directive" || !keyword || !listen || rest.length > 0) return [];
    if (keyword === "DynamicForward" && target) return [];
    return [{ line, keyword, listen, target }];
  });
}

/** The value for the config, or a `ConfigEditError` that says what is wrong. */
export function formatForward(keyword: ForwardKeyword, listen: string, target: string): string {
  const [from, to] = [listen.trim(), target.trim()];
  // The server picks a port when it is asked for port 0.
  if (!isEndpoint(from, { needsHost: false, allowZero: keyword === "RemoteForward" })) {
    throw new ConfigEditError("Listen on a port, such as 8080 or 127.0.0.1:8080");
  }
  if (keyword === "DynamicForward") return quoteArgument(from);
  if (!to && keyword === "RemoteForward") return quoteArgument(from);
  if (!isEndpoint(to, { needsHost: true, allowZero: false })) {
    throw new ConfigEditError("Forward to an address with a port, such as localhost:80");
  }
  return `${quoteArgument(from)} ${quoteArgument(to)}`;
}

function isEndpoint(text: string, rules: { needsHost: boolean; allowZero: boolean }): boolean {
  // Socket paths and variables can be nearly anything.
  if (/^[/~$%]/.test(text)) return true;
  const [, host, port = ""] = /^(?:(\[[^\]]+\]|[^\s:[\]]+):)?(\d{1,5})$/.exec(text) ?? [];
  if (!port || (rules.needsHost && !host)) return false;
  return Number(port) <= 65_535 && (rules.allowZero || Number(port) > 0);
}
