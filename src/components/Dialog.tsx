"use client";

import { useEffect, useRef, type ReactNode } from "react";

export interface DialogAction {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: "default" | "danger" | "primary";
}

const tones = {
  default: "border border-border bg-surface-2",
  danger: "border border-border bg-surface-2 text-red-400",
  primary: "bg-accent text-accent-fg",
};

const FOCUSABLE =
  'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

/** Shared modal behaviour: Escape, Tab containment, focus restore, body scroll lock. */
export function Modal({
  onClose,
  className,
  overlayClassName,
  label,
  children,
  dismissOnBackdrop = true,
}: {
  onClose: () => void;
  className?: string;
  overlayClassName?: string;
  label: string;
  children: ReactNode;
  dismissOnBackdrop?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const el = box.current;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (el && !el.contains(document.activeElement)) {
      (el.querySelector<HTMLElement>("[autofocus],[data-autofocus]") ?? el.querySelector<HTMLElement>(FOCUSABLE) ?? el).focus();
    }
    const h = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab" || !el) return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)];
      if (items.length === 0) {
        e.preventDefault();
        el.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!el.contains(active)) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && (active === first || active === el)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", h, true);
    return () => {
      document.removeEventListener("keydown", h, true);
      document.body.style.overflow = overflow;
      if (prev && prev.isConnected) prev.focus();
    };
  }, []);
  return (
    <div className={overlayClassName} onClick={dismissOnBackdrop ? () => closeRef.current() : undefined}>
      <div
        ref={box}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={className}
      >
        {children}
      </div>
    </div>
  );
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
  return (
    <Modal
      label={title}
      onClose={onClose}
      overlayClassName="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 p-4 sm:items-center"
      className="w-full max-w-sm rounded-2xl border border-border bg-surface p-4"
    >
      <h2 className="text-lg font-semibold">{title}</h2>
      {message && <p className="mt-1 text-sm text-muted">{message}</p>}
      <div className="mt-4 flex flex-col gap-2">
        {actions.map((a) => (
          <button
            key={a.label}
            type="button"
            disabled={a.disabled}
            onClick={a.onClick}
            className={`h-12 rounded-xl font-medium disabled:opacity-50 ${tones[a.tone ?? "default"]}`}
          >
            {a.label}
          </button>
        ))}
      </div>
    </Modal>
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
  return (
    <Modal
      label={title}
      onClose={onClose}
      overlayClassName="fixed inset-0 z-[80] flex items-end bg-black/70"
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
    </Modal>
  );
}
