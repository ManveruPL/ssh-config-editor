import type { ReactNode } from "react";

const STYLES = {
  info: "bg-neutral-100 dark:bg-neutral-800",
  warning: "bg-amber-50 text-amber-950 dark:bg-amber-950 dark:text-amber-100",
  error: "bg-red-50 text-red-900 dark:bg-red-950 dark:text-red-100",
};

export function Notice({ look, children }: { look: keyof typeof STYLES; children: ReactNode }) {
  return (
    <div
      role={look === "error" ? "alert" : undefined}
      className={`rounded-md px-3 py-2 text-sm ${STYLES[look]}`}
    >
      {children}
    </div>
  );
}
