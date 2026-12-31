import type { ChatTextAnchorV1, DocumentRevision, ImageRegionAnchorV1, MarkdownAnchorV1, PassageAnchorV1,
  PdfRegionAnchorV1, PdfTextAnchorV1, WholeAnswerAnchorV1 } from "../../shared/forest-contracts";

export type AnchorJumpOptions = { pulse?: boolean; reportFailure?: boolean };

interface AnchorNavigator<Anchor extends PassageAnchorV1> {
  jump(anchor: Anchor, options?: AnchorJumpOptions): Promise<boolean>;
}

type PdfAnchor = PdfTextAnchorV1 | PdfRegionAnchorV1;

export function createPdfNavigator(openReader: (id: string) => AnchorNavigator<PdfAnchor> | undefined): AnchorNavigator<PdfAnchor> {
  return {
    async jump(anchor, options) {
      return await openReader(anchor.source.resourceId)?.jump(anchor, options) ?? false;
    },
  };
}

interface OpenMarkdownDocument {
  editor: AnchorNavigator<MarkdownAnchorV1>;
}

export function createMarkdownNavigator(
  openDocument: (id: string) => Promise<OpenMarkdownDocument | undefined> | undefined,
  report: (message: string) => void,
) {
  return {
    async jump(anchor: MarkdownAnchorV1, options?: AnchorJumpOptions) {
      const loading = openDocument(anchor.source.resourceId);
      if (!loading) return false;
      try {
        const document = await loading;
        if (!document) return false;
        return await document.editor.jump(anchor, options);
      } catch (error) {
        if (!options?.pulse && options?.reportFailure !== false) report(String(error));
        return false;
      }
    },
  };
}

interface OpenImage {
  revision: DocumentRevision | undefined;
  panel: { jump(region: ImageRegionAnchorV1["region"], options?: AnchorJumpOptions): Promise<boolean> } | undefined;
}

export function createImageNavigator(openImage: (id: string) => OpenImage): AnchorNavigator<ImageRegionAnchorV1> {
  return {
    async jump(anchor, options) {
      const image = openImage(anchor.source.resourceId);
      if (image.revision !== anchor.revision) return false;
      return await image.panel?.jump(anchor.region, options) ?? false;
    },
  };
}

type ConversationAnchor = ChatTextAnchorV1 | WholeAnswerAnchorV1;

export function createConversationNavigator(
  openConversation: (id: string) => void,
  loadConversation: (id: string) => Promise<unknown>,
  getConversation: (id: string) => AnchorNavigator<ConversationAnchor> | undefined,
): AnchorNavigator<ConversationAnchor> {
  return {
    async jump(anchor, options) {
      openConversation(anchor.chatId);
      const conversation = getConversation(anchor.chatId);
      await loadConversation(anchor.chatId);
      if (!conversation || getConversation(anchor.chatId) !== conversation) return false;
      return await conversation.jump(anchor, options);
    },
  };
}
