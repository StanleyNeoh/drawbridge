import katex from "katex";

// Keep research text inert. Only the math renderer creates markup.
export function researchPreview(text: string) {
  const article = document.createElement("article");
  article.className = "md-preview";
  function inline(block: HTMLElement, source: string) {
    const tokens = /\$\$([\s\S]+?)\$\$|\$([^$\n]+)\$|`([^`\n]+)`|\*\*([^*\n]+)\*\*/g;
    let end = 0;
    for (const match of source.matchAll(tokens)) {
      block.append(source.slice(end, match.index));
      const node = document.createElement(match[3] ? "code" : match[4] ? "strong" : "span");
      if (match[1] || match[2]) katex.render(match[1] || match[2], node, {
        displayMode: Boolean(match[1]), output: "mathml", throwOnError: false, trust: false, maxExpand: 200,
      });
      else node.textContent = match[3] || match[4];
      block.append(node);
      end = match.index + match[0].length;
    }
    block.append(source.slice(end));
  }
  for (const paragraph of text.split(/\n\s*\n/)) {
    const heading = /^(#{1,6})\s+([^\n]+)$/.exec(paragraph);
    const block = document.createElement(heading ? "h" + heading[1].length : "p");
    inline(block, heading?.[2] ?? paragraph);
    article.append(block);
  }
  return article;
}
