import { ConversationResearchNode } from "./conversation/research";
import { ImageResearchNode } from "./image/research";
import { MarkdownResearchNode } from "./markdown/research";
import { PdfResearchNode } from "./pdf/research";
import type { ResearchNode } from "./research-types";
import type { NodeKind } from "./types";

export { pdfPageCount, pdfPageText } from "./pdf/research";

export const researchNodes = {
  chat: new ConversationResearchNode(),
  markdown: new MarkdownResearchNode(),
  pdf: new PdfResearchNode(),
  image: new ImageResearchNode(),
} satisfies Record<NodeKind, ResearchNode>;
