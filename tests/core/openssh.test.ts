import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import * as fc from "fast-check";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import {
  findWarnings,
  formatForward,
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

  test.each([
    ["User a\nHost a\n  User b\n", 1],
    ["Host *\n  User a\nHost a\n  User b\n", 1],
    ["Host * !a\n  User a\nHost a\n  User b\n", 0],
    ["Host A\n  User a\nHost a\n  User b\n", 0],
    ["Host a*\n  User a\nHost a\n  User b\n", 1],
    ["Match all\n  User a\nHost a\n  User b\n", 1],
  ])("agrees that %j has %i ignored options", (config, count) => {
    expect(findWarnings(parseConfig(config)).filter((found) => found.lineId)).toHaveLength(count);
    expect(ssh(config).settings).toContain(count === 0 ? "user b" : "user a");
  });

  test.each([
    "CertificateFile",
    "DynamicForward",
    "IdentityFile",
    "SendEnv",
    "GlobalKnownHostsFile",
    "PermitRemoteOpen",
    "UserKnownHostsFile",
    "CanonicalDomains",
  ])("agrees on whether repeated %s lines add up", (keyword) => {
    const values = keyword === "PermitRemoteOpen" ? ["h:1", "h:2"] : ["1", "2"];
    const config = values.map((value) => `${keyword} ${value}\n`).join("");
    const lines = ssh(config).settings.filter((line) =>
      line.startsWith(`${keyword.toLowerCase()} `),
    );
    expect(findWarnings(parseConfig(config))).toHaveLength(2 - lines.length);
  });

  test.each([
    "all",
    "host a all",
    "all host a",
    "!all",
    "canonical all",
    "final",
    "host",
    "host=a",
    "Host a",
    "bogus x",
    "originalhost a !user x",
    "tagged x",
    "localnetwork 10.0.0.0/8",
  ])("agrees on whether Match %s is valid", (condition) => {
    const config = `Match ${condition}\n`;
    expect(findWarnings(parseConfig(config)).length === 0).toBe(ssh(config).accepted);
  });

  test.each([
    ["LocalForward", "80", "h:81"],
    ["LocalForward", "*:80", "[::1]:81"],
    ["LocalForward", "/tmp/s", "/tmp/t"],
    ["LocalForward", "0", "h:81"],
    ["LocalForward", "80", "h"],
    ["LocalForward", "80", "h:0"],
    ["LocalForward", "80", ""],
    ["RemoteForward", "0", "h:81"],
    ["RemoteForward", "80", ""],
    ["DynamicForward", "b:80", ""],
  ] as const)("agrees on whether %s %s %s is valid", (keyword, listen, target) => {
    const isValid = () => {
      try {
        return Boolean(formatForward(keyword, listen, target));
      } catch {
        return false;
      }
    };
    expect(isValid()).toBe(ssh(`${keyword} ${listen} ${target}\n`).accepted);
  });
});
