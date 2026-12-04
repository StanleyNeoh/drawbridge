import type { NodeDefinition } from "./types";

export const pdf: NodeDefinition = {
  label: "PDF",
  tools: ["web_search", "request_anchor_context", "create_cheatsheet"],
  sourceContext: {
    label: "Anchor Context",
    resolve(context) {
      if (context?.kind === "pdf" && "mode" in context) return context;
      return { kind: "pdf", mode: "page-window", before: 0, after: 0 };
    },
    instructions(context) {
      if (context.kind !== "pdf") throw new Error("Expected PDF source context");
      if (context.mode === "all-pages") return "The supplied PDF context covers the whole file. Use the page locations and any supplied focus marker.";
      if (context.mode === "requested-pages") return "Use the supplied PDF pages from your requested window and any supplied focus marker.";
      return `The initial PDF context covers the focus page, up to ${context.before} page(s) before and ${context.after} page(s) after. Use the page locations and supplied focus marker.`;
    },
  },
};
