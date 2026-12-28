// @vitest-environment node
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import * as fc from "fast-check";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import {
  lineArguments,
  lineValue,
  parseConfig,
  quoteArgument,
  sameKeyword,
} from "../../src/core/config";

const hasSsh = spawnSync("ssh", ["-V"]).status === 0;

/** Compares our reading of a line with `ssh -G`, which only prints settings and never connects. */
describe.skipIf(!hasSsh)("matches the installed ssh", () => {
  let folder = "";
  beforeAll(() => {
    folder = mkdtempSync(path.join(tmpdir(), "ssh-config-editor-"));
  });
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  function ssh(config: string): { accepted: boolean; settings: string[] } {
    const file = path.join(folder, "config");
    writeFileSync(file, config);
    const result = spawnSync("ssh", ["-G", "-F", file, "--", "a"], {
      encoding: "utf8",
      timeout: 5000,
    });
    return { accepted: result.status === 0, settings: result.stdout.split(/\r?\n/) };
  }

  test.each([
    ["User u # comment", true],
    ["User u#x", true],
    ["User=u", true],
    ["User = u", true],
    ["User==u", true],
    ['"User" u', true],
    ['Us"er" u', true],
    ['"User"=u', true],
    ['"User"u', true],
    ["User u \t\f", true],
    ["User", false],
    ["User # comment", false],
    ['IdentityFile "open', false],
    ["IdentityFile 'my key'", true],
    ["IdentityFile my\\ key", true],
    ['IdentityFile "C:\\\\My Keys\\id"', true],
    ["IdentityFile \\\\server\\key", true],
    ["ProxyCommand nc %h # comment", true],
    ["ProxyCommand # comment", true],
    ["ProxyCommand = = nc", true],
    ["ProxyCommand nc # it's", true],
    ["ProxyCommand nc 'open", false],
    ["RemoteCommand top # comment", true],
    ["KnownHostsCommand /bin/x # comment", true],
    ["ProxyJump jump # comment", true],
  ])("%s", (text, accepted) => {
    const line = parseConfig(text).lines[0]!;
    const result = ssh(`Host a\n${text}\n`);
    expect(result.accepted).toBe(accepted);
    expect(line.kind === "directive").toBe(accepted);
    if (!accepted) return;

    const keyword = line.keyword!.toLowerCase();
    const isRaw = keyword.endsWith("command");
    const value = isRaw ? lineValue(line) : lineArguments(line).join(" ");
    expect(result.settings).toContain(`${keyword} ${value}`);
  });

  test("reads quoted arguments back unchanged", async () => {
    const awkward = fc.string({
      unit: fc.constantFrom("a", " ", '"', "'", "\\", "#", "=", "\t", "é"),
      minLength: 1,
      maxLength: 12,
    });
    // ssh drops repeated files, so number them. One run covers many values.
    const samples = await fc.sample(awkward, { numRuns: 90, seed: 7 });
    const values = samples.map((value, i) => `${value}${i}`);
    const lines = values.map((value) => `IdentityFile ${quoteArgument(value)}\n`);
    const { accepted, settings } = ssh(`Host a\n${lines.join("")}`);
    expect(accepted).toBe(true);
    const files = settings.filter((setting) => sameKeyword(setting.split(" ")[0], "identityfile"));
    expect(files).toEqual(values.map((value) => `identityfile ${value}`));
  });
});
