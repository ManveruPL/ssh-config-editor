import { expect, test } from "vitest";

import { parseConfig } from "./document";
import { findIgnored } from "./order";

const messages = (text: string) => findIgnored(parseConfig(text)).map((found) => found.message);

test.each([
  ["Host *\n User a\nHost app\n User b\n", "“Host *” further up"],
  ["User a\nHost app-*\n User b\n", "General options further up"],
  ["Match all\n User a\nMatch host x\n user b\n", "user has no effect"],
  ["Host app-*\n Port 1\nHost db\n Port 2\nHost app-1 db\n Port 3\n", "“Host app-*” further up"],
  ["Host a\n Port 1\n Port 2\n", "Port is set twice here"],
])("%j has an ignored option", (text, expected) => {
  expect(messages(text)).toEqual([expect.stringContaining(expected)]);
});

test.each([
  "Host app\n User a\nHost *\n User b\n",
  "Host * !app\n User a\nHost app\n User b\n",
  "Host app-*\n User a\nHost app-1 db\n User b\nHost *-1\n User c\n",
  "Match host app\n User a\nHost app\n User b\n",
  "Match all host app\n User a\nHost app\n User b\n",
  "Host *\n IdentityFile a\n LocalForward 1 a:1\nHost app\n IdentityFile b\n LocalForward 2 a:2\n",
])("%j has no ignored options", (text) => expect(messages(text)).toEqual([]));
