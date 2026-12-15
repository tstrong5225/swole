/** Scroll a set row into view and focus its first empty (else first) input. Browser only. */
export function focusSet(setId: string): void {
  if (typeof document === "undefined") return;
  requestAnimationFrame(() => {
    const row = document.querySelector<HTMLElement>(`[data-set-id="${CSS.escape(setId)}"]`);
    if (!row) return;
    const inputs = [...row.querySelectorAll<HTMLInputElement>("input[data-field]")];
    const target = inputs.find((i) => i.value === "") ?? inputs[0];
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    row.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
    target?.focus({ preventScroll: true });
  });
}
