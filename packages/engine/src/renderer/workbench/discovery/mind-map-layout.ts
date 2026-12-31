import type { ForestNodeRef } from "../../../shared/forest-contracts";
import { resourcePathLabel } from "../resource-path";

type Node = { id: string; kind: ForestNodeRef["kind"]; label: string };
type Edge = { source: string; target: string };
type Branch = {
  id: string;
  neighbors: Set<Branch>;
  children: Branch[];
  incoming: number;
  angle: number;
  depth: number;
  tone: number;
  x: number;
  y: number;
};

const kinds = ["chat", "markdown", "pdf", "image"];

// The menu and keyboard list keep the ancestry. Only shorten unique file names on the canvas.
function captions(nodes: readonly Node[]) {
  const names = new Map<string, string>();
  const counts = new Map<string, number>();
  for (const node of nodes) {
    const short = node.kind === "chat" ? node.label : node.label.split("/").pop()!.replace(/\.(?:pdf|md|markdown|png|jpe?g|webp|gif)$/i, "");
    const title = short || node.label;
    names.set(node.id, title);
    counts.set(title, (counts.get(title) ?? 0) + 1);
  }
  for (const node of nodes) if (counts.get(names.get(node.id)!)! > 1) names.set(node.id, node.kind === "chat" ? node.label : resourcePathLabel(node.label));
  return names;
}

// Walk each component once, preferring the original source over a heavily cited leaf.
// Extra links and cycles remain real, clickable edges but cannot place a node twice.
export function layoutMindMap(nodes: readonly Node[], edges: readonly Edge[]) {
  const titles = captions(nodes);
  const branches = new Map<string, Branch>();
  for (const { id } of nodes) branches.set(id, {
    id, neighbors: new Set(), children: [], incoming: 0, x: 0, y: 0, tone: 0, angle: 0, depth: 0,
  });
  for (const { source, target } of edges) {
    const a = branches.get(source);
    const b = branches.get(target);
    if (!a || !b || a === b) continue;
    a.neighbors.add(b);
    b.neighbors.add(a);
    b.incoming++;
  }
  const compare = (a: Branch, b: Branch) => a.incoming - b.incoming || b.neighbors.size - a.neighbors.size;
  const visited = new Set<Branch>();
  const components = [];
  const kindsById = new Map(nodes.map(node => [node.id, kinds.indexOf(node.kind)]));
  for (const root of [...branches.values()].sort(compare)) {
    if (visited.has(root)) continue;
    visited.add(root);
    const members = [root];
    let left = 0, right = 0, top = 0, bottom = 0;
    // Branches can grow back into a neighboring subtree. Reserve one cell per
    // point and look for space nearby, keeping a little of the radial offset.
    const occupied = new Set(["0,0"]);
    function position(child: Branch, x: number, y: number) {
      const spacing = 20;
      for (let step = 0; ; step++) {
        const radius = spacing * Math.sqrt(step);
        const px = x + Math.cos(step * 2.4) * radius;
        const py = y + Math.sin(step * 2.4) * radius;
        const col = Math.round(px / spacing), row = Math.round(py / spacing);
        const key = col + "," + row;
        if (occupied.has(key)) continue;
        occupied.add(key);
        child.x = col * spacing * 0.8 + px * 0.2;
        child.y = row * spacing * 0.8 + py * 0.2;
        return;
      }
    }
    for (const node of members) {
      for (const child of node.neighbors) {
        if (visited.has(child)) continue;
        visited.add(child);
        node.children.push(child);
        members.push(child);
      }
      node.children.sort((a, b) => kindsById.get(a.id)! - kindsById.get(b.id)! || b.neighbors.size - a.neighbors.size);
      const count = node.children.length;
      const arc = node === root ? 2 * Math.PI : 3.8;
      const length = Math.max(node === root ? 124 : node.depth === 1 ? 65 : 38, count * 32 / arc);
      node.children.forEach((child, index) => {
        const turn = ((index + 0.5) / count - 0.5) * arc;
        const hub = node !== root && child.neighbors.size > 2;
        const bend = count === 1 && node.depth > 1 && child.neighbors.size === 1 ? (node.tone % 2 ? -0.42 : 0.42) : 0;
        child.angle = node.angle + turn * (hub ? 1.07 : 1) + (node === root ? -0.19 : bend);
        child.depth = node.depth + 1;
        child.tone = node === root ? 1 + index % 5 : child.neighbors.size > 2 && child.depth === 2 ? 5 : node.tone;
        // Stagger adjacent tips and reserve more space for branches with their own leaves.
        const stagger = count >= 4 && node !== root ? 0.8 + ((index * 7 + node.tone) % 5) / 10 : index % 2 ? 1.08 : 0.96;
        const distance = length * (hub ? 2.05 : stagger);
        position(child, node.x + Math.cos(child.angle) * distance, node.y + Math.sin(child.angle) * distance);
        left = Math.min(left, child.x);
        right = Math.max(right, child.x);
        top = Math.min(top, child.y);
        bottom = Math.max(bottom, child.y);
      });
    }
    components.push({ members, left, top, width: right - left + 132, height: bottom - top + 72 });
  }
  // Pack independent networks and loose documents without suggesting links between them.
  const rowWidth = Math.sqrt(components.reduce((area, c) => area + c.width * c.height, 0) * 1.6);
  let x = 0, y = 0, rowHeight = 0;
  const points = new Map<string, { x: number; y: number; size: number; tone: number; caption: string }>();
  for (const group of components.sort((a, b) => b.members.length - a.members.length)) {
    if (x && x + group.width > rowWidth) {
      y += rowHeight;
      x = rowHeight = 0;
    }
    for (const node of group.members) {
      const size = !node.neighbors.size ? 10 : !node.depth ? 18 :
        node.depth === 1 ? 12 : node.children.length > 1 ? 10 : node.children.length ? 7 : node.depth === 2 ? 5 : 4;
      points.set(node.id, { x: x + node.x - group.left, y: y + node.y - group.top, size, tone: node.tone, caption: titles.get(node.id)! });
    }
    rowHeight = Math.max(rowHeight, group.height);
    x += group.width;
  }
  return points;
}
