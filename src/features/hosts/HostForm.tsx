import { Button } from "../../components/Button";
import { Notice } from "../../components/Notice";
import {
  type Block,
  type ConfigDocument,
  deleteBlock,
  duplicateBlock,
  lineValue,
  removeOption,
  setOption,
  shiftBlock,
  type Warning,
} from "../../core/config";
import { activeFile, useEditor } from "../../editor/store";
import { AddOption } from "./AddOption";
import { ChooseKeyFile } from "./ChooseKeyFile";
import { Forwards } from "./Forwards";
import { blockTitle } from "./HostList";
import {
  copyPatterns,
  type MainKeyword,
  optionLines,
  otherLines,
  readOption,
  readPatterns,
  writeOption,
  writePatterns,
} from "./options";
import { TextField } from "./TextField";

type Props = { block: Block; warnings: Warning[]; canEdit: boolean; isNew: boolean };

export function HostForm({ block, warnings, canEdit, isNew }: Props) {
  const edit = useEditor((state) => state.edit);
  const fileId = useEditor((state) => state.selected.fileId);
  const { blocks } = useEditor((state) => activeFile(state).document);
  const index = blocks.findIndex((candidate) => candidate.id === block.id);
  const select = (blockId: string) => useEditor.getState().select(fileId, blockId);
  const move = (direction: "up" | "down") =>
    edit((document) => shiftBlock(document, block.id, direction));

  function duplicate() {
    let copyId = "";
    edit((document) => {
      const copy = duplicateBlock(document, block.id, copyPatterns(document, block));
      copyId = copy.blockId;
      return copy.document;
    });
    select(copyId);
  }

  function remove() {
    const neighbour = blocks[index + 1] ?? blocks[index - 1];
    edit((document) => deleteBlock(document, block.id));
    if (neighbour) select(neighbour.id);
  }

  return (
    <fieldset disabled={!canEdit} className="flex max-w-2xl min-w-0 flex-col gap-5">
      <div className="flex items-center gap-2">
        <h2 className="mr-auto truncate text-xl font-semibold">{blockTitle(block)}</h2>
        {block.header && (
          <>
            <Button onClick={() => move("up")} disabled={index <= 1}>
              Move up
            </Button>
            <Button onClick={() => move("down")} disabled={index === blocks.length - 1}>
              Move down
            </Button>
            <Button onClick={duplicate}>Duplicate</Button>
            <Button look="danger" onClick={remove}>
              Delete
            </Button>
          </>
        )}
      </div>

      {block.kind === "global" && (
        <p className="text-sm text-neutral-600 dark:text-neutral-400">
          Options above the first host. They apply to every host and win over the same option
          further down.
        </p>
      )}
      {warnings.length > 0 && (
        <Notice look="warning">
          <ul className="flex flex-col gap-1">
            {warnings.map((warning) => (
              <li key={`${warning.lineId} ${warning.message}`}>{warning.message}</li>
            ))}
          </ul>
        </Notice>
      )}
      <MalformedLines block={block} />

      {block.kind === "host" && (
        <TextField
          label="Names"
          fieldKey={`${block.id} names`}
          autoSelect={isNew}
          placeholder="Names to use with ssh, separated by spaces"
          read={(document) => readPatterns(document, block.id)}
          write={(document, text) => writePatterns(document, block.id, text)}
        />
      )}
      {block.kind === "match" && (
        <div className="flex flex-col gap-1">
          <TextField
            label="Condition"
            fieldKey={`${block.id} condition`}
            autoSelect={isNew}
            read={(document) => readPatterns(document, block.id)}
            write={(document, text) => setOption(document, block.id, text)}
          />
          <p className="text-sm text-neutral-600 dark:text-neutral-400">
            These options apply when every part is true. For example{" "}
            <code>host *.example.com user git</code> or <code>!localnetwork 10.0.0.0/8</code>.
            <code> exec</code> runs a command each time you use ssh.
          </p>
        </div>
      )}

      <MainField block={block} keyword="HostName" label="Address" hint="Same as the name" />
      <div className="flex gap-4">
        <MainField block={block} keyword="User" label="User" hint="Your user name here" />
        <MainField block={block} keyword="Port" label="Port" hint="22" />
      </div>
      <MainField block={block} keyword="ProxyJump" label="Jump host" hint="Connect directly" />
      <IdentityFiles block={block} />
      <Forwards block={block} />
      <OtherOptions block={block} />
    </fieldset>
  );
}

type MainFieldProps = {
  block: Block;
  keyword: MainKeyword;
  label: string;
  hint: string;
};

function MainField({ block, keyword, label, hint }: MainFieldProps) {
  return (
    <TextField
      label={label}
      fieldKey={`${block.id} ${keyword}`}
      placeholder={hint}
      read={(document) => readOption(document, block.id, keyword)}
      write={(document, text) => writeOption(document, block.id, keyword, text)}
    />
  );
}

/** One row per file, plus an empty one for adding the next. */
function IdentityFiles({ block }: { block: Block }) {
  const edit = useEditor((state) => state.edit);
  const lines = optionLines(block, "IdentityFile");
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-1 text-sm font-medium">Key files</legend>
      {[...lines, undefined].map((line, index) => {
        const name = line ? `Key file ${index + 1}` : "Add a key file";
        return (
          // Rows are numbered, not tied to a line, so that typing in the empty one keeps focus.
          // oxlint-disable-next-line react/no-array-index-key
          <div key={index} className="flex items-start gap-2">
            <TextField
              label={name}
              hideLabel
              removeOnBlur
              fieldKey={`${block.id} IdentityFile ${index}`}
              placeholder={index === 0 ? "Default keys in ~/.ssh" : "Another key file"}
              read={(document) => readOption(document, block.id, "IdentityFile", index)}
              write={(document, text) =>
                writeOption(document, block.id, "IdentityFile", text, index)
              }
            />
            {!line && <ChooseKeyFile blockId={block.id} index={index} />}
            {line && (
              <Button
                aria-label={`Remove key file ${index + 1}`}
                onClick={() => edit((document) => removeOption(document, line.id))}
              >
                Remove
              </Button>
            )}
          </div>
        );
      })}
    </fieldset>
  );
}

function OtherOptions({ block }: { block: Block }) {
  const edit = useEditor((state) => state.edit);
  return (
    <section aria-label="Other options" className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">Other options</h3>
      {otherLines(block).map((line) => (
        <div key={line.id} className="flex items-start gap-2">
          <span className="w-52 shrink-0 truncate py-1.5 font-mono text-sm" title={line.keyword}>
            {line.keyword}
          </span>
          <TextField
            label={`${line.keyword} value`}
            hideLabel
            removeOnBlur
            fieldKey={line.id}
            read={(document) => rawValue(document, line.id)}
            write={(document, text) =>
              text ? setOption(document, line.id, text) : removeOption(document, line.id)
            }
          />
          <Button
            aria-label={`Remove ${line.keyword}`}
            onClick={() => edit((document) => removeOption(document, line.id))}
          >
            Remove
          </Button>
        </div>
      ))}
      <AddOption key={block.id} blockId={block.id} />
    </section>
  );
}

/** Lines that ssh cannot read. They stay in the file until the user removes them. */
function MalformedLines({ block }: { block: Block }) {
  const edit = useEditor((state) => state.edit);
  const lines = block.body.filter((line) => line.kind === "invalid");
  if (lines.length === 0) return null;
  return (
    <section aria-label="Unreadable lines" className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">Unreadable lines</h3>
      {lines.map((line) => (
        <div key={line.id} className="flex items-center gap-2">
          <code className="min-w-0 flex-1 truncate text-sm">{line.raw.trim()}</code>
          <Button onClick={() => edit((document) => removeOption(document, line.id))}>
            Remove
          </Button>
        </div>
      ))}
    </section>
  );
}

function rawValue(document: ConfigDocument, lineId: string): string {
  const line = document.lines.find((candidate) => candidate.id === lineId);
  return line ? lineValue(line) : "";
}
