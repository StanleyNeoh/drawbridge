import { expect, test } from "bun:test";
import { markdownAnchorLinks } from "../../shared/markdown-anchors";
import { writingContext } from "./inline";
import { suggestionContext } from "../../shared/markdown-suggestions";

test("suggestions count from the cursor, including Markdown syntax and line breaks", () => {
  const left = "a".repeat(1050) + "# Title\n";
  const right = "**text**" + "b".repeat(1050);
  const { prefix, suffix } = writingContext(left + right, left.length);
  expect(suggestionContext(prefix, suffix)).toEqual({ mode: "window", prefix: left.slice(-800), suffix: right.slice(0, 800) });
  expect(suggestionContext(prefix, suffix, { mode: "window", before: 5, after: 3 }))
    .toEqual({ mode: "window", prefix: "itle\n", suffix: "**t" });
  expect(suggestionContext(prefix, suffix, { mode: "full", before: 5, after: 3 }))
    .toEqual({ mode: "full", prefix: left, suffix: right });
});

test("one-sided windows respect zero, document edges and surrogate pairs", () => {
  expect(suggestionContext("left", "right", { mode: "window", before: 0, after: 100 }))
    .toEqual({ mode: "window", prefix: "", suffix: "right" });
  expect(suggestionContext("left", "right", { mode: "window", before: 100, after: 0 }))
    .toEqual({ mode: "window", prefix: "left", suffix: "" });
  expect(suggestionContext("🌲a", "b🌲", { mode: "window", before: 2, after: 2 }))
    .toEqual({ mode: "window", prefix: "a", suffix: "b" });
});

test("writing suggestions skip only standard Anchor Tags", () => {
  const path = ".meta/redirects/386a3349-54b7-4400-8e30-aa6f5141ac8e.json";
  const current = "[\u2693](../../" + path + ")";
  const wikiLink = "[[" + path + "|a passage]]";
  const ordinary = "[\u2693](notes.md)";
  const text = "A" + current + wikiLink + ordinary + "B";
  expect(markdownAnchorLinks(text).map(link => link.path)).toEqual([path]);
  expect(writingContext(text, text.length).prefix).toBe("A" + wikiLink + ordinary + "B");
});
