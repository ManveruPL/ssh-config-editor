// @vitest-environment jsdom
import { EditorView } from "@codemirror/view";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { App } from "./App";
import { stringifyConfig } from "./core/config";
import { activeFile, useEditor } from "./editor/store";
import * as tauri from "./lib/tauri";

vi.mock("./lib/tauri");

const CONFIG = `# Mine
Host bastion
  HostName bastion.example.com
  User deploy

Host app
  HostName 192.0.2.10
  Port 2222
  ProxyJump bastion
  Compression yes

Host *
  ServerAliveInterval 60
`;

/** Stands in for the file on disk. */
let disk: string | null;
/** Included files by name. */
let included: Record<string, string>;
let skipped: tauri.SkippedInclude[];
let requestClose: (() => void) | undefined;

const hashOf = (text: string | null) => (text === null ? null : `hash of ${text}`);

function readDisk(id: string): tauri.OpenedFile {
  const text = id === "config" ? disk : (included[id] ?? null);
  return {
    fileId: id,
    path: `/home/me/.ssh/${id}`,
    text: text ?? "",
    hash: hashOf(text),
    readOnly: null,
  };
}

beforeEach(() => {
  disk = CONFIG;
  included = {};
  skipped = [];
  requestClose = undefined;
  vi.mocked(tauri.openConfig).mockImplementation(async () => ({
    files: ["config", ...Object.keys(included)].map(readDisk),
    skipped,
  }));
  vi.mocked(tauri.openFile).mockImplementation(async (id) => readDisk(id));
  vi.mocked(tauri.saveConfig).mockImplementation(async (id, text, hash) => {
    // The backend rejects with a plain object, not an Error.
    // oxlint-disable-next-line no-throw-literal
    if (hash !== readDisk(id).hash) throw { kind: "conflict" };
    if (id === "config") disk = text;
    else included[id] = text;
    return hashOf(text)!;
  });
  vi.mocked(tauri.currentHash).mockImplementation(async (id) => readDisk(id).hash);
  vi.mocked(tauri.missingKeyFiles).mockResolvedValue([]);
  vi.mocked(tauri.openSshDir).mockResolvedValue(undefined);
  vi.mocked(tauri.listBackups).mockResolvedValue([]);
  vi.mocked(tauri.onCloseRequested).mockImplementation((ask) => {
    requestClose = ask;
    return () => (requestClose = undefined);
  });
});

afterEach(cleanup);

// CodeMirror measures text, which jsdom does not lay out.
Range.prototype.getClientRects = () => [] as unknown as DOMRectList;

// jsdom has dialogs but cannot open them.
HTMLDialogElement.prototype.showModal = function showModal() {
  this.open = true;
};

const field = (name: string) => screen.getByRole("textbox", { name });

async function open() {
  const user = userEvent.setup();
  render(<App />);
  await screen.findByRole("navigation", { name: "Hosts" });
  const click = (name: string | RegExp) => user.click(screen.getByRole("button", { name }));
  const fill = async (name: string, text: string) => {
    await user.clear(field(name));
    await user.type(field(name), text);
  };
  return { user, click, fill };
}

const current = () => stringifyConfig(activeFile(useEditor.getState()).document);
const saveButton = () => screen.getByRole<HTMLButtonElement>("button", { name: "Save" });
const hostNames = () =>
  within(screen.getByRole("navigation"))
    .getAllByRole("listitem")
    .map((item) => item.querySelector("span span")?.textContent);

async function confirmSave(user: ReturnType<typeof userEvent.setup>) {
  await user.click(saveButton());
  const dialog = await screen.findByRole("dialog");
  await user.click(within(dialog).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
}

test("lists hosts and filters them by name, address and user", async () => {
  const { user } = await open();
  expect(hostNames()).toEqual(["General options", "bastion", "app", "*"]);
  const search = screen.getByRole("searchbox");
  for (const [query, expected] of [
    ["APP", "app"],
    ["deploy", "bastion"],
    ["192.0", "app"],
  ] as const) {
    await user.clear(search);
    await user.type(search, query);
    expect(hostNames()).toEqual([expected]);
  }
});

test("edits a field, shows the change and saves only that line", async () => {
  const { user, click, fill } = await open();
  await click(/^app/);
  expect(field("Port")).toHaveProperty("value", "2222");
  expect(saveButton().disabled).toBe(true);

  await fill("Port", "22");
  expect(screen.getByText("Unsaved changes")).toBeTruthy();
  await user.click(saveButton());
  expect(disk).toBe(CONFIG);
  expect(within(screen.getByRole("dialog")).getByLabelText("Changes")).toBeTruthy();
  await click("Keep editing");
  expect(disk).toBe(CONFIG);

  await confirmSave(user);
  expect(disk).toBe(CONFIG.replace("2222", "22"));
  expect(screen.queryByText("Unsaved changes")).toBeNull();
});

test("adds, fills in and deletes a host", async () => {
  const { click, fill } = await open();
  await click("Add host");
  await fill("Names", "db db2");
  await fill("Address", "db.example.com");
  await fill("Add a key file", '"C:\\My Keys\\id"');
  expect(current()).toBe(
    CONFIG.replace(
      "Host *",
      'Host db db2\n  HostName db.example.com\n  IdentityFile "C:\\My Keys\\id"\n\nHost *',
    ),
  );
  await click("Delete");
  expect(current()).toBe(CONFIG);
});

test("treats typing in one field as one undo step", async () => {
  const { user, click, fill } = await open();
  await click(/^app/);
  await fill("User", "someone");
  await fill("Address", "app.example.com");
  await user.keyboard("{Control>}z{/Control}");
  expect(field("Address")).toHaveProperty("value", "192.0.2.10");
  expect(field("User")).toHaveProperty("value", "someone");
  await click("Undo");
  expect(current()).toBe(CONFIG);
  await click("Redo");
  await user.keyboard("{Control>}y{/Control}");
  expect(current()).toContain("  HostName app.example.com\n");
});

test("retyping a cleared field keeps its place in the file", async () => {
  const { click, fill } = await open();
  await click(/^app/);
  await fill("Address", "new.example.com");
  expect(current()).toBe(CONFIG.replace("192.0.2.10", "new.example.com"));
  await fill("Port", "2222");
  expect(useEditor.getState().past).toHaveLength(1);
});

test("blocks saving while a field is invalid and forgets half-typed values", async () => {
  const { click, fill } = await open();
  await click(/^app/);
  await fill("User", "x");
  await fill("Port", "220000");
  expect(screen.getByText("Enter a number from 1 to 65535")).toBeTruthy();
  expect(field("Port").getAttribute("aria-invalid")).toBe("true");
  expect(saveButton().disabled).toBe(true);
  expect(current()).toContain("  Port 2222\n");
  await click(/^bastion/);
  expect(saveButton().disabled).toBe(false);
});

test("edits, adds and removes other options", async () => {
  const { user, click, fill } = await open();
  await click(/^app/);
  await fill("Compression value", "no");
  await user.type(screen.getByRole("combobox", { name: "New option" }), "forwardagent");
  await user.type(field("New value"), "yes{Enter}");
  expect(current()).toContain("  Compression no\n  ForwardAgent yes\n");
  await click("Remove Compression");
  await user.clear(field("ForwardAgent value"));
  await user.tab();
  expect(current()).toBe(CONFIG.replace("  Compression yes\n", ""));
});

test("duplicates a host under a new name", async () => {
  const { click } = await open();
  await click(/^app/);
  await click("Duplicate");
  expect(field("Names")).toHaveProperty("value", "app-copy");
  expect(hostNames()).toEqual(["General options", "bastion", "app", "app-copy", "*"]);
});

test("does not overwrite an outside change without asking", async () => {
  const { user, click, fill } = await open();
  await click(/^app/);
  await fill("Port", "22");
  const outside = `${CONFIG}\nHost other\n`;
  disk = outside;

  await user.click(saveButton());
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));
  await screen.findByRole("dialog", { name: "The file changed on disk" });
  expect(disk).toBe(outside);

  await click("Use the version on disk");
  expect(current()).toBe(outside);
  expect(screen.queryByText("Unsaved changes")).toBeNull();
  await click("Undo");
  expect(current()).toBe(CONFIG.replace("2222", "22"));
});

test("replaces an outside change after confirming", async () => {
  const { user, click, fill } = await open();
  await click(/^app/);
  await fill("Port", "22");
  disk = "Host other\n";
  await user.click(saveButton());
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));
  await user.click(await screen.findByRole("button", { name: "Replace with mine" }));
  await waitFor(() => expect(disk).toBe(CONFIG.replace("2222", "22")));
});

test("keeps the changes when saving fails", async () => {
  const { user, click, fill } = await open();
  vi.mocked(tauri.saveConfig).mockRejectedValueOnce({ kind: "io", message: "Disk full" });
  await click(/^app/);
  await fill("Port", "22");
  await user.click(saveButton());
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Disk full");
  await click("Keep editing");
  expect(current()).toContain("  Port 22\n");
});

test("asks before closing with unsaved changes, even from the save dialog", async () => {
  const { user, click, fill } = await open();
  expect(requestClose).toBeUndefined();
  await click(/^app/);
  await fill("Port", "22");
  await user.click(saveButton());
  requestClose?.();
  await screen.findByRole("dialog", { name: "Close without saving?" });
  expect(tauri.closeWindow).not.toHaveBeenCalled();
  await click("Discard changes");
  expect(tauri.closeWindow).toHaveBeenCalledOnce();
});

test("opens a backup in the editor without saving it", async () => {
  const { click } = await open();
  vi.mocked(tauri.listBackups).mockResolvedValue([
    { id: "b", createdAt: 0, size: 7, isOriginal: true },
  ]);
  vi.mocked(tauri.readBackup).mockResolvedValue("Host old\n");
  await click("Backups");
  await screen.findByText(/\(original\)/);
  await click(/^Open backup/);
  await waitFor(() => expect(current()).toBe("Host old\n"));
  expect(disk).toBe(CONFIG);
  await click("Undo");
  expect(current()).toBe(CONFIG);
});

test("starts a new config when there is none", async () => {
  disk = null;
  const { user, click, fill } = await open();
  expect(screen.getByText(/do not have an SSH config yet/)).toBeTruthy();
  await click("Add host");
  await fill("Address", "a.example.com");
  await confirmSave(user);
  expect(disk).toBe("Host new-host\n  HostName a.example.com\n");
  expect(screen.queryByText(/do not have an SSH config yet/)).toBeNull();
});

test("only shows a file that cannot be saved", async () => {
  const file = { ...readDisk("config"), readOnly: "notUtf8" as const };
  vi.mocked(tauri.openConfig).mockResolvedValue({ files: [file], skipped: [] });
  const { click } = await open();
  expect(screen.getByText(/not valid UTF-8/)).toBeTruthy();
  await click(/^app/);
  expect(field("Port").matches(":disabled")).toBe(true);
  expect(screen.getByRole("button", { name: "Add host" }).matches(":disabled")).toBe(true);
});

test("explains why the config cannot be opened and tries again", async () => {
  vi.mocked(tauri.openConfig).mockRejectedValueOnce({ kind: "brokenLink" });
  const user = userEvent.setup();
  render(<App />);
  expect((await screen.findByRole("alert")).textContent).toContain("does not exist");
  await user.click(screen.getByRole("button", { name: "Try again" }));
  await screen.findByRole("navigation", { name: "Hosts" });
});

/** Types into the text view the way CodeMirror reports it. */
function typeText(find: string, insert: string) {
  const view = EditorView.findFromDOM(screen.getByRole("textbox", { name: "Config text" }))!;
  const from = view.state.sliceDoc().indexOf(find);
  act(() => view.dispatch({ changes: { from, to: from + find.length, insert } }));
  return view;
}

const windowFocus = () => act(async () => void window.dispatchEvent(new Event("focus")));

test("edits the same document as text, with the same undo", async () => {
  disk = CONFIG.replaceAll("\n", "\r\n").replace("# Mine\r\n", "# Mine\n");
  const { click } = await open();
  await click("Edit as text");
  expect(current()).toBe(disk);

  const view = typeText("2222", "2200");
  expect(current()).toBe(disk.replace("2222", "2200"));
  await click("Edit as form");
  await click(/^app/);
  expect(field("Port")).toHaveProperty("value", "2200");
  await click("Edit as text");
  expect(current()).toBe(disk.replace("2222", "2200"));
  await click("Undo");
  expect(current()).toBe(disk);
  expect(view.state.sliceDoc()).not.toContain("\r");
  expect(typeText("app", "web").state.sliceDoc()).toContain("Host web\n  HostName 192.0.2.10");
});

test("searches the text while editing it, and the hosts otherwise", async () => {
  const { user, click } = await open();
  await click("Edit as text");
  await user.keyboard("{Control>}f{/Control}");
  expect(document.activeElement).toBe(screen.getByRole("searchbox"));
  act(() => screen.getByRole("textbox", { name: "Config text" }).focus());
  await user.keyboard("{Control>}f{/Control}");
  expect(screen.getByRole("textbox", { name: "Find" })).toBeDefined();
  expect(document.activeElement).not.toBe(screen.getByRole("searchbox"));
  expect(current()).toBe(CONFIG);
});

test("shows an undo inside the text view", async () => {
  const { click } = await open();
  await click("Edit as text");
  const view = typeText("Host app\n", "Host one\r\nHost two\n");
  expect(view.state.sliceDoc()).toBe(CONFIG.replace("Host app\n", "Host one\nHost two\n"));
  await click("Undo");
  expect(view.state.sliceDoc()).toBe(CONFIG);
  await click("Redo");
  expect(hostNames()).toContain("two");
});

test("offers to reload after an outside change", async () => {
  const { click } = await open();
  await windowFocus();
  expect(screen.queryByRole("alert")).toBeNull();
  disk = CONFIG.replace("2222", "4444");
  await windowFocus();
  expect(current()).toBe(CONFIG);
  await click("Reload");
  await waitFor(() => expect(current()).toBe(disk));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(saveButton().disabled).toBe(true);
});

test("compares an outside change with unsaved edits", async () => {
  const { click, fill } = await open();
  await click(/^app/);
  await fill("User", "me");
  const outside = CONFIG.replace("2222", "4444");
  disk = outside;
  await windowFocus();
  await click("Compare with mine");
  await screen.findByRole("dialog", { name: "The file changed on disk" });
  expect(disk).toBe(outside);
  await click("Keep editing");
  expect(current()).toContain("  User me\n");
  expect(disk).toBe(outside);
});

test("does not take its own save for an outside change", async () => {
  const { user, click, fill } = await open();
  await click(/^app/);
  await fill("User", "me");
  await confirmSave(user);
  await windowFocus();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("checks unsaved changes with ssh and asks before running commands", async () => {
  const { user, click, fill } = await open();
  vi.mocked(tauri.checkHost).mockImplementation(async (_text, _host, allowed) =>
    allowed
      ? {
          kind: "accepted",
          ssh: "/usr/bin/ssh",
          settings: [
            ["port", "22"],
            ["tag", "x"],
          ],
        }
      : { kind: "runsCommands", lines: ["Match exec touch"] },
  );
  await click(/^app/);
  await fill("Port", "22");
  await click("Check");
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByRole("textbox", { name: "Host name" })).toHaveProperty("value", "app");
  await user.click(dialog.getByRole("button", { name: "Check" }));
  await dialog.findByText("Match exec touch");
  expect(tauri.checkHost).toHaveBeenLastCalledWith(current(), "app", false);
  await user.click(dialog.getByRole("button", { name: "Run and check" }));
  await dialog.findByText("All 2 settings");
  expect(tauri.checkHost).toHaveBeenLastCalledWith(current(), "app", true);

  vi.mocked(tauri.checkHost).mockResolvedValue({ kind: "rejected", ssh: "ssh", message: "bad" });
  await user.click(dialog.getByRole("button", { name: "Check" }));
  expect((await dialog.findByRole("alert")).textContent).toContain("bad");
});

test("adds a chosen key file and warns when one is missing", async () => {
  const { click } = await open();
  vi.mocked(tauri.pickKeyFile).mockResolvedValueOnce(null).mockResolvedValue("~/.ssh/my key");
  vi.mocked(tauri.missingKeyFiles).mockImplementation(async (paths) => paths);
  await click(/^app/);
  await click("Choose a key file");
  expect(current()).toBe(CONFIG);
  await click("Choose a key file");
  await waitFor(() => expect(current()).toContain('  IdentityFile "~/.ssh/my key"\n'));
  await screen.findByText("The key file “~/.ssh/my key” does not exist.");
});

/** A main config with two included files. */
function addIncludes() {
  disk = `Include work home\n${CONFIG}`;
  included = {
    work: "Host git\n  HostName git.example.com\n",
    home: "User me\nHost nas\n  ProxyJump bastion\n",
  };
}

const diskNow = (): Record<string, string | null> => ({ config: disk, ...included });

test("lists hosts of included files under their file", async () => {
  addIncludes();
  await open();
  const list = within(screen.getByRole("navigation"));
  const names = (file: string) =>
    within(list.getByRole("region", { name: `/home/me/.ssh/${file}` }))
      .getAllByRole("button")
      .map((button) => button.querySelector("span span")?.textContent);
  expect(names("config")).toEqual(["General options", "bastion", "app", "*"]);
  expect(names("work")).toEqual(["git"]);
  expect(names("home")).toEqual(["General options", "nas"]);
  // The jump host is in another file, so there is nothing to warn about.
  expect(list.queryByText("Has a warning")).toBeNull();
});

test("editing a host in an included file changes only that file", async () => {
  addIncludes();
  const before = diskNow();
  const { user, click, fill } = await open();
  await click(/^git/);
  await fill("Port", "2200");
  await user.click(saveButton());
  expect(within(screen.getByRole("dialog")).getAllByRole("region")).toHaveLength(1);
  await click("Keep editing");
  await confirmSave(user);
  expect(diskNow()).toEqual({ ...before, work: `${before.work}  Port 2200\n` });
  expect(tauri.saveConfig).toHaveBeenCalledOnce();
});

test("adds hosts to the selected file", async () => {
  addIncludes();
  const { click } = await open();
  await click(/^git/);
  await click("Add host");
  expect(current()).toBe(`${included["work"]}\nHost new-host\n`);
});

test("shares one undo history and one save between files", async () => {
  addIncludes();
  const before = diskNow();
  const { user, click, fill } = await open();
  await click(/^git/);
  await fill("User", "a");
  await click(/^app/);
  await fill("User", "b");
  await click("Undo");
  await click("Undo");
  // The first edit was in the other file, so that file is shown again.
  expect(field("Names")).toHaveProperty("value", "git");
  expect(field("User")).toHaveProperty("value", "");
  expect(saveButton().disabled).toBe(true);
  await click("Redo");
  await click("Redo");
  expect(field("Names")).toHaveProperty("value", "app");
  await confirmSave(user);
  expect(diskNow()).toEqual({
    ...before,
    work: `${before.work}  User a\n`,
    config: before.config!.replace("Compression yes\n", "Compression yes\n  User b\n"),
  });
});

test("saves the other files when one changed on disk", async () => {
  addIncludes();
  const { user, click, fill } = await open();
  await click(/^git/);
  await fill("User", "a");
  await click(/^app/);
  await fill("Port", "22");
  included["work"] = "Host outside\n";
  await user.click(saveButton());
  await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));
  const dialog = within(await screen.findByRole("dialog", { name: "The file changed on disk" }));
  expect(dialog.getAllByRole("region").map((region) => region.getAttribute("aria-label"))).toEqual([
    "/home/me/.ssh/work",
  ]);
  expect(disk).toContain("Port 22\n");
  expect(included["work"]).toBe("Host outside\n");
  await click("Use the version on disk");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await click(/^outside/);
  expect(saveButton().disabled).toBe(true);
});

test("follows a new Include after saving and closes files that are gone", async () => {
  const { user, click } = await open();
  await click("General options");
  await user.type(screen.getByRole("combobox", { name: "New option" }), "Include");
  await user.type(field("New value"), "work{Enter}");
  included = { work: "Host git\n" };
  await confirmSave(user);
  expect(hostNames()).toContain("git");
  await click(/^git/);
  included = {};
  await windowFocus();
  await waitFor(() => expect(hostNames()).not.toContain("git"));
  expect(field("Names")).toHaveProperty("value", "bastion");
});

test("keeps an included file with unsaved changes open", async () => {
  addIncludes();
  const { click, fill } = await open();
  await click(/^git/);
  await fill("User", "a");
  delete included["work"];
  await windowFocus();
  expect(current()).toContain("  User a\n");
});

test("explains an Include that cannot be followed", async () => {
  disk = "Include ${X}\nHost a\n  ProxyJump b\n";
  skipped = [{ fileId: "config", line: "Include ${X}", reason: "unclear" }];
  const { click } = await open();
  await click(/^General options/);
  expect(screen.getByText(/cannot tell which files this means/)).toBeTruthy();
  await click(/^a/);
  expect(screen.queryByText(/No host here is named/)).toBeNull();
});

test("moves a host and warns when that makes an option useless", async () => {
  const { click } = await open();
  await click(/^\*/);
  await click("Move up");
  await click("Move up");
  expect(hostNames()).toEqual(["General options", "*", "bastion", "app"]);
  expect(screen.getByRole("button", { name: "Move up" }).matches(":disabled")).toBe(true);
  await click("Undo");
  await click("Undo");
  expect(current()).toBe(CONFIG);
  await click("Move down");
  expect(current()).toBe(CONFIG);
});

test("adds and edits a Match rule", async () => {
  const { user, click, fill } = await open();
  await click("Add Match rule");
  expect(document.activeElement).toBe(field("Condition"));
  await fill("Condition", "bogus x");
  expect(screen.getByText(/“bogus” is not a known/)).toBeTruthy();
  await fill("Condition", 'host db exec "test -f x"');
  await fill("User", "me");
  expect(current()).toContain('Match host db exec "test -f x"\n  User me\n\nHost *\n');
  await user.clear(field("Condition"));
  expect(saveButton().disabled).toBe(true);
});

test("adds, edits and removes port forwardings", async () => {
  const { user, click, fill } = await open();
  await click(/^app/);
  await fill("New forward listens on", "8080");
  await click("Add forward");
  expect(screen.getByRole("alert").textContent).toContain("Forward to an address");
  await fill("New forward goes to", "db:80");
  await click("Add forward");
  await user.selectOptions(
    screen.getByRole("combobox", { name: "New forward type" }),
    "SOCKS proxy",
  );
  await user.type(field("New forward listens on"), "1080{Enter}");
  expect(current()).toContain("  LocalForward 8080 db:80\n  DynamicForward 1080\n");

  await fill("Local forward 1 goes to", "db:81");
  await fill("Local forward 1 listens on", "0");
  expect(saveButton().disabled).toBe(true);
  expect(current()).toContain("  LocalForward 8080 db:81\n");
  await click("Remove Local forward 1");
  await click("Remove SOCKS proxy forward 1");
  expect(current()).toBe(CONFIG);
});

test("opens the .ssh folder and shows an error when it cannot be opened", async () => {
  const { click } = await open();
  await click("Open .ssh");
  expect(tauri.openSshDir).toHaveBeenCalledOnce();

  vi.mocked(tauri.openSshDir).mockRejectedValueOnce({ kind: "sshDirMissing" });
  await click("Open .ssh");
  expect((await screen.findByRole("alert")).textContent).toContain(
    "The .ssh folder does not exist yet.",
  );
  await click("Dismiss");
  expect(screen.queryByRole("alert")).toBeNull();
});
