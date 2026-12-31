import { expect, test } from "bun:test";
import { layoutMindMap } from "./mind-map-layout";

const file = (id: string, label = id + ".md") => ({ id, label, kind: "markdown" as const });
const link = (source: string, target: string) => ({ source, target });

test("A network keeps the source central and gives its branches distinct colors", () => {
  const nodes = ["paper", "notes", "questions", "worksheet", "image", "observation"].map(id => file(id));
  const edges = nodes.slice(1, 5).map(node => link("paper", node.id)).concat(link("notes", "observation"));
  const points = layoutMindMap(nodes, edges);
  const paper = points.get("paper")!;
  expect(paper.size).toBeGreaterThan(points.get("notes")!.size);
  expect(points.get("notes")!.x).toBeLessThan(paper.x);
  expect(points.get("worksheet")!.x).toBeGreaterThan(paper.x);
  expect(new Set(nodes.slice(1, 5).map(({ id }) => points.get(id)!.tone)).size).toBe(4);
  expect(points.get("observation")!.tone).toBe(points.get("notes")!.tone);
  expect(layoutMindMap(nodes, edges)).toEqual(points);
});

test("Captions keep ambiguous paths and conversation titles intact", () => {
  const points = layoutMindMap([file("a", "Field/Report.md"), file("b", "Reading/Report.md"),
    file("c", "_paper.pdf_childrens/Field notes.md"), { id: "d", kind: "chat", label: "Why 1/2?" }], []);
  expect([...points.values()].map(p => p.caption)).toEqual(["Field/Report.md", "Reading/Report.md", "Field notes", "Why 1/2?"]);
});

test("Cycles, cross links, unavailable targets and independent items are safe to lay out", () => {
  const points = layoutMindMap(["a", "b", "c", "d", "e", "f"].map(id => file(id)), [
    link("a", "b"), link("b", "c"), link("c", "a"), link("a", "b"), link("e", "f"), link("f", "absent"),
  ]);
  expect(points.size).toBe(6);
  expect(new Set([...points.values()].map(({ x, y }) => [x, y].join(","))).size).toBe(6);
  expect(layoutMindMap([], []).size).toBe(0);
});

test("Crowded branches leave space for neighboring nodes", () => {
  const files = Array.from({ length: 257 }, (_, i) => file(String(i)));
  const links = files.slice(1).map(({ id }, i) => link(String(Math.floor(i / 4)), id));
  const points = [...layoutMindMap(files, links).values()];
  let minimum = Infinity;
  for (const [i, a] of points.entries()) {
    for (const b of points.slice(0, i)) minimum = Math.min(minimum, Math.hypot(a.x - b.x, a.y - b.y));
  }
  expect(minimum).toBeGreaterThanOrEqual(16);
});

test("A deep chain does not require recursion", () => {
  const files = Array.from({ length: 4000 }, (_, i) => file(String(i)));
  const points = layoutMindMap(files, files.slice(1).map(({ id }, i) => link(String(i), id)));
  expect(points.size).toBe(files.length);
  expect(Number.isFinite(points.get("3999")!.x)).toBe(true);
});
