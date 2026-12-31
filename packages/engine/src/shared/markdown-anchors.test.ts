import { expect, test } from "bun:test";
import { formatMarkdownTag, locateMarkdownCitation } from "./markdown-anchors";

const conversation = formatMarkdownTag(".meta/redirects/550e8400-e29b-41d4-a716-446655440000.json");
const file = formatMarkdownTag("Notes.md", "file:550e8400-e29b-41d4-a716-446655440001");

test("Markdown citations follow the original words across moved and adjacent tags", () => {
  const before = "## Hi\n" + conversation + file;
  const quote = "test" + file + " chat";
  const source = before + quote + conversation;
  expect(locateMarkdownCitation(source, "test " + conversation + "chat")).toEqual({
    from: before.length, to: before.length + quote.length, quote,
  });
});

test("stale Markdown citations never guess between occurrences or match empty tags", () => {
  expect(locateMarkdownCitation("abc" + file + "abc", "abc")).toBeUndefined();
  expect(locateMarkdownCitation("changed", "original")).toBeUndefined();
  expect(locateMarkdownCitation("other", conversation)).toBeUndefined();
});
