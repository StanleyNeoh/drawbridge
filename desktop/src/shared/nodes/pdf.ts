import type { EffectiveSourceContext, NodeDefinition } from "./types";

export const pdf: NodeDefinition = {
  label: "PDF",
  tools: ["web_search", "expand_source_context", "create_cheatsheet"],
  sourceContext: {
    label: "Page range",
    expansionUnit: "page",
    resolve: (context, window) => context?.kind === "pdf" ? context
      : { kind: "pdf", mode: "page-window", before: window?.before ?? 0, after: window?.after ?? 0 },
    instructions(context) {
      if (context.kind !== "pdf") throw new Error("Expected PDF source context");
      if ("from" in context) return `The root PDF source is scoped to pages ${context.from} through ${context.to}, inclusive.`;
      return `The initial PDF context covers the focus page, up to ${context.before} page(s) before and ${context.after} page(s) after. Use the page locations and supplied focus marker.`;
    },
  },
};

export function allowsPdfPages(context: EffectiveSourceContext | undefined, from: number, to = from) {
  return context?.kind !== "pdf" || !("from" in context) || (from >= context.from && to <= context.to);
}
