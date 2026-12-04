import { chatLink, parseForestRelativePath, type UUID } from "../../shared/forest-contracts";
import { createMarkdownFile } from "../../shared/tools/create-markdown-file";

export function parseRasterise(command: string) {
  const match = /^\/rasterise\s+(.+?)\s+as\s+(?:"([^"]+)"|(.+))$/is.exec(command.trim());
  if (!match) throw new Error('Use /rasterise <topic> as <filename.md>.');
  const topic = match[1].trim();
  const filename = parseForestRelativePath((match[2] ?? match[3]).trim());
  if (!/\.md$/i.test(filename)) throw new Error("Choose a .md filename");
  if (!topic || topic.length > 1000) throw new Error("Enter a topic of up to 1,000 characters");
  return { topic, filename };
}

export function isRasterise(question: string) { return /^\/rasterise(?:\s|$)/i.test(question); }
export const cheatsheetRequestPrefix = "Create a Markdown cheatsheet about ";

export function cheatsheetRequest(topic: string) {
  return cheatsheetRequestPrefix + JSON.stringify(topic) +
    "\nUse the conversation and supplied sources. Return one " + createMarkdownFile.name + " call with its title and Markdown.";
}

export function cheatsheetContent(title: string, markdown: string, chatId: UUID) {
  const heading = "# " + title.replace(/\s+/g, " ").trim();
  const body = markdown.trimEnd();
  const prefix = body.startsWith(heading + "\n") || body === heading ? "" : heading + "\n\n";
  return prefix + body + "\n\n[Open conversation](" + chatLink(chatId) + ")\n";
}
