import { parseUuid } from "../../shared/forest-contracts";

export function markdownChatLinks(text: string) {
  const links = new Set<string>();
  for (const match of text.matchAll(/\[[^\]\n]*\]\(drawbridge:chat\/([a-f0-9-]+)\)/g)) {
    try { links.add(parseUuid(match[1])); } catch { /* Ignore unrelated Markdown destinations. */ }
  }
  return [...links];
}
