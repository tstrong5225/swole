/** Scroll a set row into view and highlight it. Never focuses an input (no soft keyboard). Browser only. */
export function focusSet(setId: string): void {
  if (typeof document === "undefined") return;
  requestAnimationFrame(() => {
    const row = document.querySelector<HTMLElement>(`[data-set-id="${CSS.escape(setId)}"]`);
    if (!row) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    row.scrollIntoView({ block: "center", behavior: reduce ? "auto" : "smooth" });
    row.setAttribute("data-next", "true");
    window.setTimeout(() => row.removeAttribute("data-next"), 1600);
  });
}
