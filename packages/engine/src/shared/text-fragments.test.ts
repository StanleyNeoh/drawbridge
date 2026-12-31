import { expect, test } from "bun:test";
import { jsonFragments } from "./text-fragments";

test("extracts outer JSON values and preserves their exact source ranges", () => {
  const object = { label: 'quoted "[}]"', nested: [{ literal: "{}" }, [true, null, -120.03]] };
  const array = [0, { message: "\nwith a line break" }];
  const text = "Before\n```json\n" + JSON.stringify(object, null, 2) + "\n```\nBetween\t" + JSON.stringify(array) + " after.";
  const fragments = jsonFragments(text);
  expect(fragments.map(fragment => fragment.value)).toEqual([object, array]);
  expect(fragments.map(({ from, to }) => text.slice(from, to))).toEqual([JSON.stringify(object, null, 2), JSON.stringify(array)]);
  expect(text.slice(fragments[0].to, fragments[1].from)).toBe("\n```\nBetween\t");
});

test("retains valid fragments surrounded by malformed brackets and Markdown links", () => {
  const text = `Text [reference](link) {broken [0x, {"working": true}] then [2, {"closing": "}"}]`;
  expect(jsonFragments(text).map(fragment => fragment.value)).toEqual([{ working: true }, [2, { closing: "}" }]]);
  expect(jsonFragments("Plain text with [metadata] and {labels}.")).toEqual([]);
});
