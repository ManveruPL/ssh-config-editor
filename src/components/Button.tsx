import type { ButtonHTMLAttributes, Ref } from "react";

const STYLES = {
  primary:
    "border-transparent bg-teal-700 text-white enabled:hover:bg-teal-800 dark:bg-teal-600 dark:enabled:hover:bg-teal-500",
  secondary:
    "border-neutral-300 bg-white enabled:hover:bg-neutral-100 dark:border-neutral-600 dark:bg-neutral-800 dark:enabled:hover:bg-neutral-700",
  danger:
    "border-neutral-300 bg-white text-red-700 enabled:hover:bg-red-50 dark:border-neutral-600 dark:bg-neutral-800 dark:text-red-400 dark:enabled:hover:bg-red-950",
};

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  look?: keyof typeof STYLES;
  ref?: Ref<HTMLButtonElement>;
};

export function Button({ look = "secondary", className = "", ...props }: Props) {
  return (
    <button
      type="button"
      className={`rounded-md border px-3 py-1.5 text-sm font-medium whitespace-nowrap disabled:opacity-45 ${STYLES[look]} ${className}`}
      {...props}
    />
  );
}
