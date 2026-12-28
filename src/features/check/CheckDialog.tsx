import { useId, useState } from "react";

import { Button } from "../../components/Button";
import { Dialog } from "../../components/Dialog";
import { Notice } from "../../components/Notice";
import { stringifyConfig } from "../../core/config";
import { describeError, fileName, isDirty, useEditor } from "../../editor/store";
import { checkHost, type HostCheck } from "../../lib/tauri";

/** What people usually want to know. The full list is one click away. */
const MAIN_SETTINGS = ["hostname", "user", "port", "proxyjump", "proxycommand", "identityfile"];

/** Shows how the installed ssh reads the config, including changes that are not saved yet. */
export function CheckDialog({
  initialHost,
  onClose,
}: {
  initialHost: string;
  onClose: () => void;
}) {
  const inputId = useId();
  const [main, ...included] = useEditor((state) => state.files);
  const unsaved = included.filter(isDirty).map(fileName);
  const [host, setHost] = useState(initialHost);
  const [result, setResult] = useState<HostCheck | null>(null);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);

  async function run(allowCommands: boolean) {
    setRunning(true);
    setError("");
    setResult(null);
    try {
      const text = main ? stringifyConfig(main.document) : "";
      setResult(await checkHost(text, host.trim(), allowCommands));
    } catch (thrown) {
      setError(describeError(thrown));
    }
    setRunning(false);
  }

  return (
    <Dialog
      wide
      title="Check with ssh"
      onClose={onClose}
      actions={<Button onClick={onClose}>Close</Button>}
    >
      <div className="flex flex-col gap-3">
        <p className="text-neutral-600 dark:text-neutral-400">
          Shows the settings ssh would use for a host, including your unsaved changes. It does not
          connect. The system-wide ssh config is left out.
        </p>
        {unsaved.length > 0 && (
          <Notice look="info">
            ssh reads included files from disk, so unsaved changes in {unsaved.join(", ")} are not
            part of this check. Save them first.
          </Notice>
        )}
        <form
          className="flex items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(false);
          }}
        >
          <div className="flex flex-1 flex-col gap-1">
            <label htmlFor={inputId} className="font-medium">
              Host name
            </label>
            <input
              id={inputId}
              value={host}
              placeholder="The name you would type after ssh"
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => {
                setHost(event.target.value);
                setResult(null);
              }}
              className="rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 font-mono placeholder:font-sans placeholder:text-neutral-500 dark:border-neutral-600 dark:bg-neutral-800 dark:placeholder:text-neutral-400"
            />
          </div>
          <Button type="submit" look="primary" disabled={running || !host.trim()}>
            {running ? "Checking…" : "Check"}
          </Button>
        </form>
        {error && <Notice look="error">{error}</Notice>}
        {result?.kind === "runsCommands" && (
          <Notice look="warning">
            <p>
              To evaluate these lines, ssh runs a command or reads files that could not be checked
              for commands:
            </p>
            <ul className="my-2 font-mono break-all">
              {[...new Set(result.lines)].map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
            <Button onClick={() => run(true)}>Run and check</Button>
          </Notice>
        )}
        {result?.kind === "rejected" && (
          <Notice look="error">
            <p>ssh does not accept this config:</p>
            <pre className="mt-1 whitespace-pre-wrap">{result.message}</pre>
          </Notice>
        )}
        {result?.kind === "accepted" && <Settings settings={result.settings} />}
        {result && result.kind !== "runsCommands" && (
          <p className="break-all text-neutral-600 dark:text-neutral-400">
            Checked by {result.ssh}
          </p>
        )}
      </div>
    </Dialog>
  );
}

function Settings({ settings }: { settings: [string, string][] }) {
  return (
    <>
      <SettingList settings={settings.filter(([name]) => MAIN_SETTINGS.includes(name))} />
      <details>
        <summary className="cursor-pointer font-medium">All {settings.length} settings</summary>
        <SettingList settings={settings} />
      </details>
    </>
  );
}

function SettingList({ settings }: { settings: [string, string][] }) {
  return (
    <table className="w-full font-mono">
      <tbody>
        {settings.map(([name, value]) => (
          // Some settings, such as identityfile, appear more than once.
          <tr key={`${name} ${value}`}>
            <th scope="row" className="w-56 py-0.5 text-left align-top font-normal">
              {name}
            </th>
            <td className="py-0.5 break-all">{value}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
