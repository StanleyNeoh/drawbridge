type JsonContainer = Record<string, unknown> | unknown[];
type Fragment = { from: number; to: number; value: JsonContainer };
type Frame = { from: number; close: "}" | "]"; expect: "first" | "key" | "colon" | "value" | "separator" };

const opening = /[[{]/g;
const whiteSpace = /[ \t\n\r]*/y;
const token = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[[\]{},:]/y;
const push = (stack: Frame[], at: number, open: string) => stack.push({ from: at, close: open === "{" ? "}" : "]", expect: "first" });

export function jsonFragments(text: string): Fragment[] {
  const stack: Frame[] = [];
  const spans: Array<Omit<Fragment, "value">> = [];
  let index = 0;
  while (index < text.length) {
    const frame = stack.at(-1);
    if (!frame) {
      opening.lastIndex = index;
      const match = opening.exec(text);
      if (!match) break;
      push(stack, match.index, match[0]);
      index = opening.lastIndex;
      continue;
    }
    whiteSpace.lastIndex = index;
    whiteSpace.exec(text);
    index = whiteSpace.lastIndex;
    token.lastIndex = index;
    const item = token.exec(text)?.[0];
    if (!item) { stack.length = 0; continue; }
    const next = token.lastIndex;
    if (item === frame.close && (frame.expect === "first" || frame.expect === "separator")) {
      spans.push({ from: frame.from, to: next });
      stack.pop();
      index = next;
      continue;
    }
    if (frame.expect === "first") frame.expect = frame.close === "}" ? "key" : "value";
    if (frame.expect === "key" && item.startsWith('"')) frame.expect = "colon";
    else if (frame.expect === "colon" && item === ":") frame.expect = "value";
    else if (frame.expect === "separator" && item === ",") frame.expect = frame.close === "}" ? "key" : "value";
    else if (frame.expect === "value" && !"}],:".includes(item)) {
      frame.expect = "separator";
      if (item === "{" || item === "[") push(stack, index, item);
    } else {
      // A malformed wrapper can contain valid JSON. Start again at the next
      // opening delimiter and keep any complete fragments already collected.
      stack.length = 0;
      if (item === "{" || item === "[") continue;
    }
    index = next;
  }

  const fragments: Fragment[] = [];
  for (const span of spans.sort((left, right) => left.from - right.from)) {
    if (span.from < (fragments.at(-1)?.to ?? 0)) continue;
    const value: JsonContainer = JSON.parse(text.slice(span.from, span.to));
    fragments.push({ ...span, value });
  }
  return fragments;
}
