import { expect, test } from "bun:test";
import { parseHostedResearchResponse } from "./research-reply";

const block = '<drawbridge>\n{"localCitations":[],"toolCalls":[]}\n</drawbridge>';

test("hosted replies preserve literal metadata examples before the terminal block", () => {
  const markdown = "Literal example\n" + block + "\n\n```xml\n" + block + "\n```";
  expect(parseHostedResearchResponse(markdown + "\r\n" + block, new Set()).answerMarkdown).toBe(markdown);
});

test("hosted replies reject missing, malformed or fenced terminal metadata", () => {
  for (const suffix of ["", block + "\nAfter", block + "\n<drawbridge>{}</drawbridge>",
    block + "\n<drawbridge>invalid</drawbridge>", "```xml\n" + block + "\n```", "~~~\n" + block]) {
    expect(() => parseHostedResearchResponse("Example\n" + suffix, new Set())).toThrow();
  }
});
