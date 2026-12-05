/** A small read-out in the corner of the canvas. Plain DOM, so it costs nothing when hidden. */
export interface Overlay {
  set(lines: readonly string[]): void;
  dispose(): void;
}

export function createOverlay(host: HTMLElement): Overlay {
  const box = document.createElement("pre");
  box.setAttribute("aria-hidden", "true");
  box.dataset.simOverlay = "";
  Object.assign(box.style, {
    position: "absolute",
    top: "8px",
    left: "8px",
    margin: "0",
    padding: "6px 8px",
    font: "11px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    color: "#e8eef2",
    background: "rgba(8, 12, 16, 0.62)",
    borderRadius: "4px",
    pointerEvents: "none",
    whiteSpace: "pre",
    zIndex: "2",
  } satisfies Partial<CSSStyleDeclaration>);
  host.appendChild(box);

  let last = "";
  return {
    set(lines) {
      const text = lines.join("\n");
      if (text !== last) {
        box.textContent = text;
        last = text;
      }
    },
    dispose() {
      box.remove();
    },
  };
}
