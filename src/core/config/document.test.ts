import { describe, expect, test } from "vitest";

import { isCatchAll, lineArguments, lineValue, parseConfig } from "./document";

describe("lines", () => {
  test("keeps malformed lines and says what is wrong", () => {
    const { lines } = parseConfig('Port\nUser "open\n= x\n');
    expect(lines.map((line) => line.problem)).toEqual([
      "missing-value",
      "unbalanced-quotes",
      "missing-keyword",
    ]);
  });

  test("separates a value from its trailing comment", () => {
    const line = parseConfig('IdentityFile "my key"  # why\n').lines[0]!;
    expect(lineValue(line)).toBe('"my key"');
    expect(lineArguments(line)).toEqual(["my key"]);
  });

  test("treats a # in a command as part of the command", () => {
    const line = parseConfig("ProxyCommand nc %h # x\n").lines[0]!;
    expect(lineValue(line)).toBe("nc %h # x");
  });
});

describe("blocks", () => {
  test("splits global options, hosts and matches", () => {
    const { blocks } = parseConfig("User u\nhost a\n  Port 1\nMATCH all\n  Port 2\n");
    expect(blocks.map((block) => [block.kind, block.body.length])).toEqual([
      ["global", 1],
      ["host", 1],
      ["match", 1],
    ]);
  });

  test("gives a host the comments directly above it, but not separate or indented ones", () => {
    const [, a, b] = parseConfig(
      "Host a\n  User u\n  # User old\n\n# Work\n\n# About b\nHost b\n",
    ).blocks;
    expect(b?.leading.map((line) => line.raw)).toEqual(["# About b"]);
    expect(a?.body.map((line) => line.raw)).toEqual(["  User u", "  # User old", "", "# Work", ""]);

    const [, , indented] = parseConfig("Host a\n  # User old\nHost b\n").blocks;
    expect(indented?.leading).toEqual([]);
  });

  test("starts a block even when its header is malformed", () => {
    const { blocks } = parseConfig("Host a\nHost\n  Port 1\n");
    expect(blocks[1]?.body).toEqual([]);
    expect(blocks[2]?.body).toHaveLength(1);
  });

  test.each([
    ["Host *", true],
    ["Host a *", true],
    ["Host *.example.com", false],
    ["Match all", true],
    ["Match final all", true],
    ["Match host all.example.com", false],
  ])("%s applies to every host: %s", (header, expected) => {
    expect(isCatchAll(parseConfig(header).blocks[1]!)).toBe(expected);
  });
});
