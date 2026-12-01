// OCR always sees the same upright page raster, independent of display scale or DPI.
export async function pageImage(page) {
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(2.5, 2400 / Math.max(base.width, base.height));
  const viewport = page.getViewport({ scale });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, viewport }).promise;
  return canvas.toDataURL("image/png").split(",")[1];
}

export function drawOcr(layer, page, viewport) {
  const xScale = viewport.width / page.width;
  const yScale = viewport.height / page.height;
  const context = document.createElement("canvas").getContext("2d");
  layer.replaceChildren();
  layer.hidden = false;
  layer.style.transform = "rotate(" + page.angle + "deg)";
  for (const [lineIndex, line] of page.lines.entries()) {
    if (lineIndex) layer.append(document.createElement("br"));
    for (const [i, word] of line.words.entries()) {
      const span = document.createElement("span");
      const font = word.h * yScale + "px sans-serif";
      context.font = font;
      Object.assign(span.style, {
        left: word.x * xScale + "px", top: word.y * yScale + "px", font,
        transform: "scaleX(" + (word.w * xScale / Math.max(1, context.measureText(word.text).width)) + ")"
      });
      span.textContent = word.text + (i + 1 === line.words.length ? "" : " ");
      layer.append(span);
    }
  }
}
