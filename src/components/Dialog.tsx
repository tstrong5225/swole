"use client";

import { useEffect, useRef } from "react";

export interface DialogAction {
  label: string;
  onClick: () => void;
  tone?: "default" | "danger" | "primary";
}

const tones = {
  default: "border border-border bg-surface-2",
  danger: "border border-border bg-surface-2 text-red-400",
  primary: "bg-accent text-accent-fg",
};

function useEscape(onClose: () => void) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", h);
    return () => document.removeEventListener("keydown", h);
  }, [onClose]);
}

/** Modal confirm dialog (replaces window.confirm). The first action gets focus. */
export function ConfirmDialog({
  title,
  message,
  actions,
  onClose,
}: {
  title: string;
  message?: string;
  actions: DialogAction[];
  onClose: () => void;
}) {
  const first = useRef<HTMLButtonElement>(null);
  useEscape(onClose);
  useEffect(() => first.current?.focus(), []);
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 p-4 sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl border border-border bg-surface p-4"
      >
        <h2 className="text-lg font-semibold">{title}</h2>
        {message && <p className="mt-1 text-sm text-muted">{message}</p>}
        <div className="mt-4 flex flex-col gap-2">
          {actions.map((a, i) => (
            <button
              key={a.label}
              ref={i === 0 ? first : undefined}
              type="button"
              onClick={a.onClick}
              className={`h-12 rounded-xl font-medium ${tones[a.tone ?? "default"]}`}
            >
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Bottom sheet with a list of options. */
export function ActionSheet({
  title,
  options,
  onClose,
}: {
  title: string;
  options: (DialogAction & { active?: boolean })[];
  onClose: () => void;
}) {
  useEscape(onClose);
  return (
    <div className="fixed inset-0 z-[80] flex items-end bg-black/70" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="mx-auto w-full max-w-2xl rounded-t-2xl border border-border bg-surface p-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]"
      >
        <h2 className="px-2 pb-2 text-sm font-semibold text-muted">{title}</h2>
        {options.map((o) => (
          <button
            key={o.label}
            type="button"
            onClick={() => {
              onClose();
              o.onClick();
            }}
            className={`flex h-12 w-full items-center justify-between rounded-xl px-3 text-left active:bg-surface-2 ${
              o.tone === "danger" ? "text-red-400" : ""
            }`}
          >
            {o.label}
            {o.active && <span className="text-accent">✓</span>}
          </button>
        ))}
        <button type="button" onClick={onClose} className="mt-1 h-12 w-full rounded-xl border border-border text-muted">
          Cancel
        </button>
      </div>
    </div>
  );
}
