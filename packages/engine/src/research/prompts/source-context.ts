import type { ChatProviderRequest, ProviderMessage } from "../../shared/provider-contracts";

export function sourceContextText(request: ChatProviderRequest, unavailable = request.contextStatus) {
  const sourceContext = request.evidence.flatMap(source => source.kind === "text" ? [{
    sourceId: source.id, kind: source.location?.kind ?? "text", location: source.location, text: source.text, focus: source.focus,
  }] : []);
  const parentMarkdown = request.research?.parentMarkdown;
  if (sourceContext.length || parentMarkdown || unavailable?.length) {
    return JSON.stringify({ sourceContext, parentMarkdown, unavailable });
  }
}

export function messageText({ text, messageRef, focus }: ProviderMessage) {
  return messageRef || focus ? JSON.stringify({ messageRef, text, focus }) : text;
}
