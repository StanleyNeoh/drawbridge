type GraphPosition = { x: number; y: number };

type NodeDetails = {
  id: string;
  title: string;
  graphLabel: string;
  position: GraphPosition;
};

type SourceLink = {
  target: string;
  relation: "Anchored reference" | "Cheat sheet";
};

export type ForestNode = NodeDetails & (
  | { kind: "pdf" }
  | { kind: "markdown"; link: SourceLink }
  | { kind: "chat"; link: SourceLink; excerpt: string; question: string; answer: string }
);

export const paperId = "papers/two-columns.pdf";
export const openingChatId = "692bf370-0d0f-4b90-93d3-dca9d85ffeba";
const branchChatId = "eaf950a1-6903-4da9-a07e-64c348b41d92";

export const forestNodes: readonly ForestNode[] = [
  {
    id: paperId,
    kind: "pdf",
    title: "Measuring reading drift",
    graphLabel: "Reading drift study",
    position: { x: 0, y: 0 },
  },
  {
    id: openingChatId,
    kind: "chat",
    title: "Returning to a passage",
    graphLabel: "Return to a passage",
    position: { x: 0, y: 96 },
    link: { target: paperId, relation: "Anchored reference" },
    excerpt: "Keep the source passage in view.",
    question: "What should an anchor remember so I can come back to this exact line?",
    answer: "Keep the page, the selected text, and some surrounding context. The context helps distinguish identical quotes. Check the saved position against the document revision when you reopen the passage.",
  },
  {
    id: branchChatId,
    kind: "chat",
    title: "Distinguishing repeated quotes",
    graphLabel: "Repeated quotes",
    position: { x: -93, y: 200 },
    link: { target: openingChatId, relation: "Anchored reference" },
    excerpt: "The context helps distinguish identical quotes.",
    question: "What if the same sentence occurs in both columns?",
    answer: "Compare the words before and after the selection. If the saved position is stale and both matches have the same context, keep the excerpt and ask the reader to pick the location.",
  },
  {
    id: "notes/reading-drift.md",
    kind: "markdown",
    title: "Reading drift cheat sheet",
    graphLabel: "Reading drift cheat sheet",
    position: { x: 93, y: 200 },
    link: { target: openingChatId, relation: "Cheat sheet" },
  },
];

export const nodeById = new Map(forestNodes.map((node) => [node.id, node]));
