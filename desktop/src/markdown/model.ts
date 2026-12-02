import type { ChangeDesc, Text } from "@codemirror/state";

export const exampleMarkdown = [
  "# Expected value",
  "",
  "A field note on comparing decisions under uncertainty.",
  "",
  "## Definition",
  "",
  "Expected value is the average payoff of a decision.",
  "",
  "## Worked example",
  "",
  "A trial pays 8 points half the time and loses 2 points the other half.",
  "The expected payoff is `0.5 × 8 + 0.5 × (−2) = 3` points.",
  "",
  "## Calibration",
  "",
  "Check the assumptions before using the estimate.",
  "",
  "## Next question",
  "",
  "How sensitive is the result to our estimate of the chance of success?",
].join("\n");

const sections = [
  {
    name: "Definition",
    initial: "Expected value is the probability-weighted average of all possible payoffs.",
    refined: "Expected value is the sum of possible payoffs weighted by their probabilities (`E[X] = Σ p(x) × x`).",
  },
  {
    name: "Calibration",
    initial: "Estimate probabilities from evidence and test how plausible changes to them affect the expected value.",
    refined: "Vary the probability estimates across a plausible range and report when the preferred decision changes.",
  },
];

export interface TaskEdit {
  section: string;
  from: number;
  to: number;
  original: string;
  replacement: string;
  stale: boolean;
}

function paragraphFor(doc: Text, section: string) {
  let heading = 1;
  while (heading <= doc.lines && doc.line(heading).text.trim() !== `## ${section}`) heading++;
  let first = heading + 1;
  while (first <= doc.lines && !doc.line(first).text.trim()) first++;
  if (first > doc.lines || /^\s*#/.test(doc.line(first).text)) {
    throw new Error(`The mock response needs a paragraph under ${section}. Restore that section and send the request again.`);
  }
  let last = first;
  while (last < doc.lines && !/^\s*(#|$)/.test(doc.line(last + 1).text)) last++;
  return { from: doc.line(first).from, to: doc.line(last).to };
}

function waitForResponse(signal: AbortSignal, delay: number) {
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, delay);
    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}

export async function requestEdits(
  doc: Text,
  prompt: string,
  refine: boolean,
  signal: AbortSignal,
  delay = 1400,
): Promise<TaskEdit[]> {
  await waitForResponse(signal, delay);
  signal.throwIfAborted();
  if (prompt.trim().toLowerCase() === "/fail") {
    throw new Error("The mock request failed. Edit the request and send it again.");
  }
  return sections.flatMap((section) => {
    const { from, to } = paragraphFor(doc, section.name);
    const original = doc.sliceString(from, to);
    const replacement = refine ? section.refined : section.initial;
    return original === replacement ? [] : [
      { section: section.name, from, to, original, replacement, stale: false },
    ];
  });
}

export function mapTaskEdits(edits: TaskEdit[], changes: ChangeDesc, doc: Text): TaskEdit[] {
  return edits.map((edit) => {
    const from = changes.mapPos(edit.from, 1);
    const to = changes.mapPos(edit.to, -1);
    if (!edit.stale && from <= to && doc.sliceString(from, to) === edit.original) {
      return { ...edit, from, to };
    }
    return {
      ...edit,
      from: changes.mapPos(edit.from, -1),
      to: changes.mapPos(edit.to, 1),
      stale: true,
    };
  });
}
