const vscode = require("vscode");

function renderView(webview, extensionUri, type) {
  const media = vscode.Uri.joinPath(extensionUri, "media");
  const library = vscode.Uri.joinPath(extensionUri, "node_modules", "pdfjs-dist");
  const reader = type === "reader";
  webview.options = { enableScripts: true, localResourceRoots: reader ? [media, library] : [media] };
  const url = (base, ...parts) => webview.asWebviewUri(vscode.Uri.joinPath(base, ...parts)).toString()
    .replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  const assets = reader ? [
    ["worker", "build/pdf.worker.mjs"], ["cmaps", "cmaps/"], ["fonts", "standard_fonts/"], ["wasm", "wasm/"], ["icc", "iccs/"]
  ].map(([key, name]) => 'data-' + key + '="' + url(library, ...name.split("/").filter(Boolean)) + (name.endsWith("/") ? "/" : "") + '"').join(" ") : "";
  const source = webview.cspSource;
  const policy = [
    "default-src 'none'",
    "script-src " + source + (reader ? " 'wasm-unsafe-eval'" : ""),
    "style-src " + source + (reader ? " 'unsafe-inline'" : ""),
    ...(reader ? ["worker-src blob:", "connect-src " + source, "img-src " + source + " blob: data:", "font-src " + source + " blob: data:"] : [])
  ].join("; ");
  const main = reader ? readerBody : chatBody;
  const pdfStyle = reader ? '<link rel="stylesheet" href="' + url(library, "web", "pdf_viewer.css") + '">' : "";
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="' + policy + '"><title>' + (reader ? "Drawbridge PDF" : "Drawbridge Conversation") +
    '</title>' + pdfStyle + '<link rel="stylesheet" href="' + url(media, "controls.css") + '"><link rel="stylesheet" href="' + url(media, type + ".css") +
    '"></head><body ' + assets + '>' + main + '<script type="module" src="' + url(media, type + ".mjs") + '"></script></body></html>';
}

const readerBody = [
  '<header aria-label="PDF controls"><button id="previous" disabled>Previous</button>',
  '<label>Page <input id="page-number" type="number" min="1" step="1" value="1" disabled></label>',
  '<span id="page-count"></span><button id="next" disabled>Next</button>',
  '<label>Zoom <select id="zoom" disabled>',
  '<option value=".75">75%</option><option value="1" selected>100%</option><option value="1.25">125%</option>',
  '<option value="1.5">150%</option><option value="2">200%</option></select></label>',
  '<button id="ask" disabled>Ask about selection</button></header>',
  '<p id="status" role="status">Opening PDF…</p>',
  '<main id="viewport" aria-label="PDF page" tabindex="0"><div id="surface"><canvas aria-hidden="true"></canvas>',
  '<div class="textLayer"></div><div id="highlights"></div></div></main>'
].join("");

const chatBody = [
  '<main><h1 id="title">New conversation</h1><section id="source" hidden>',
  '<h2 id="location"></h2><blockquote id="quote"></blockquote><button id="jump">Jump to passage</button></section>',
  '<div id="turns"></div><p id="status" role="status"></p>',
  '<form><label for="question">Question</label><textarea id="question" rows="3" required></textarea>',
  '<button type="submit" id="send" disabled>Send question</button></form></main>'
].join("");

module.exports = { renderView };
