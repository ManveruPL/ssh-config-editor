import { type ReactNode, useEffect, useId, useRef } from "react";

type Props = {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Buttons, with the main action last. */
  actions: ReactNode;
  wide?: boolean;
};

/** The browser's own modal dialog, which traps focus and closes on Escape. */
export function Dialog({ title, onClose, children, actions, wide = false }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => ref.current?.showModal(), []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      className={`m-auto max-h-[85vh] w-full flex-col overflow-hidden rounded-xl bg-white text-neutral-900 shadow-xl backdrop:bg-black/40 open:flex dark:bg-neutral-900 dark:text-neutral-100 ${wide ? "max-w-3xl" : "max-w-md"}`}
    >
      <h2 id={titleId} className="px-5 pt-4 pb-2 text-lg font-semibold">
        {title}
      </h2>
      <div className="min-h-0 overflow-y-auto px-5 py-2 text-sm">{children}</div>
      <div className="flex justify-end gap-2 px-5 py-4">{actions}</div>
    </dialog>
  );
}
