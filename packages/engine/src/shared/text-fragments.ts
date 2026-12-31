type JsonContainer = Record<string, unknown> | unknown[];
type Fragment = { from: number; to: number; value: JsonContainer };
type Span = Omit<Fragment, "value">;
type StringFragment = Span & { value: string; complete: boolean };
// Null marks a value of another kind. Undefined means the key has no parsed value.
type JsonFieldFragment = StringFragment | JsonObjectFragment | null;
export type JsonObjectFragment = { complete: boolean; fields: Map<string, JsonFieldFragment | undefined> };
type DiagnosticFragments = { objects: JsonObjectFragment[]; strings: StringFragment[] };
type Frame = {
  from: number;
  close: "}" | "]";
  expect: "first" | "key" | "colon" | "value" | "separator";
  object?: JsonObjectFragment;
  key?: string;
};

const opening = /[[{]/g;
const diagnosticOpening = /[[{"]/g;
const whiteSpace = /[ \t\n\r]*/y;
const stringContent = String.raw`(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*`;
const stringPrefix = new RegExp('"' + stringContent, "y");
const token = new RegExp('"' + stringContent + String.raw`"|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null|[[\]{},:]`, "y");
function jsonStringFragment(text: string, from: number): StringFragment | undefined {
  stringPrefix.lastIndex = from;
  const literal = stringPrefix.exec(text)?.[0];
  if (literal === undefined) return;
  const end = from + literal.length;
  const complete = text[end] === '"';
  const value: string = JSON.parse(literal + '"');
  return { from, to: complete ? end + 1 : end, value, complete };
}

// JSON escapes represent one UTF-16 code unit each. Keep offsets in the original text.
export function jsonStringContentOffset(text: string, at: number, length: number) {
  for (let i = 0; i < length; i++) {
    at += text[at] !== "\\" ? 1 : text[at + 1] === "u" ? 6 : 2;
  }
  return at;
}

function scanJsonContainers(text: string, diagnostics?: DiagnosticFragments) {
  const stack: Frame[] = [];
  const spans: Span[] = [];
  function push(at: number, open: string) {
    const object: JsonObjectFragment | undefined = diagnostics && open === "{" ? { complete: false, fields: new Map() } : undefined;
    if (object) diagnostics?.objects.push(object);
    stack.push({ from: at, close: open === "{" ? "}" : "]", expect: "first", object });
    return object;
  }

  let index = 0;
  while (index < text.length) {
    const frame = stack.at(-1);
    if (!frame) {
      const open = diagnostics ? diagnosticOpening : opening;
      open.lastIndex = index;
      const match = open.exec(text);
      if (!match) break;
      index = open.lastIndex;
      if (match[0] === '"') {
        const string = jsonStringFragment(text, match.index);
        // An unescaped quote in surrounding prose can precede a literal JSON
        // object. Don't consume its opener as part of the quoted string.
        if (string && /^\s*[[{"]/.test(string.value) && string.value.includes('"')) {
          diagnostics?.strings.push(string);
          index = string.to;
        }
        continue;
      }
      push(match.index, match[0]);
      continue;
    }
    whiteSpace.lastIndex = index;
    whiteSpace.exec(text);
    index = whiteSpace.lastIndex;
    token.lastIndex = index;
    const item = token.exec(text)?.[0];
    if (!item) {
      if (diagnostics && (frame.expect === "value" || (frame.expect === "first" && frame.close === "]"))) {
        const prefix = jsonStringFragment(text, index);
        if (prefix) {
          diagnostics.strings.push(prefix);
          if (frame.key !== undefined) frame.object?.fields.set(frame.key, prefix);
          index = prefix.to;
        }
      }
      stack.length = 0;
      continue;
    }
    const next = token.lastIndex;
    if (item === frame.close && (frame.expect === "first" || frame.expect === "separator")) {
      if (frame.object) frame.object.complete = true;
      spans.push({ from: frame.from, to: next });
      stack.pop();
      index = next;
      continue;
    }
    if (frame.expect === "first") frame.expect = frame.close === "}" ? "key" : "value";
    if (frame.expect === "key" && item.startsWith('"')) {
      if (frame.object) {
        const key: string = JSON.parse(item);
        frame.key = key;
        frame.object.fields.set(key, undefined);
      }
      frame.expect = "colon";
    }
    else if (frame.expect === "colon" && item === ":") frame.expect = "value";
    else if (frame.expect === "separator" && item === ",") frame.expect = frame.close === "}" ? "key" : "value";
    else if (frame.expect === "value" && !"}],:".includes(item)) {
      frame.expect = "separator";
      let field: JsonFieldFragment = null;
      if (item === "{" || item === "[") field = push(index, item) ?? null;
      else if (diagnostics && item.startsWith('"')) {
        field = { from: index, to: next, value: JSON.parse(item) as string, complete: true };
        diagnostics.strings.push(field);
      }
      if (frame.key !== undefined) frame.object?.fields.set(frame.key, field);
    } else {
      // A malformed wrapper can contain valid JSON. Start again at the next
      // opening delimiter and keep any complete fragments already collected.
      stack.length = 0;
      if (item === "{" || item === "[") continue;
    }
    index = next;
  }

  return spans;
}

export function jsonDiagnosticFragments(text: string) {
  const diagnostics: DiagnosticFragments = { objects: [], strings: [] };
  scanJsonContainers(text, diagnostics);
  return diagnostics;
}

export function jsonFragments(text: string): Fragment[] {
  const fragments: Fragment[] = [];
  for (const span of scanJsonContainers(text).sort((left, right) => left.from - right.from)) {
    if (span.from < (fragments.at(-1)?.to ?? 0)) continue;
    const value: JsonContainer = JSON.parse(text.slice(span.from, span.to));
    fragments.push({ ...span, value });
  }
  return fragments;
}
