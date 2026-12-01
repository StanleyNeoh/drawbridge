const vscode = require("vscode");

function renderView(webview, extensionUri, type, chatId, sidebar = false) {
  const media = vscode.Uri.joinPath(extensionUri, "media");
  const library = vscode.Uri.joinPath(extensionUri, "node_modules", "pdfjs-dist");
  const reader = type === "reader";
  webview.options = { enableScripts: true, localResourceRoots: reader ? [media, library] : [media] };
  const url = (base, ...parts) => webview.asWebviewUri(vscode.Uri.joinPath(base, ...parts)).toString()
    .replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  const assets = reader ? [
    ["worker", "build/pdf.worker.mjs"], ["cmaps", "cmaps/"], ["fonts", "standard_fonts/"], ["wasm", "wasm/"], ["icc", "iccs/"]
  ].map(([key, name]) => 'data-' + key + '="' + url(library, ...name.split("/").filter(Boolean)) + (name.endsWith("/") ? "/" : "") + '"').join(" ")
    : 'data-chat="' + encodeURIComponent(chatId) + '" data-surface="' + (sidebar ? "sidebar" : "editor") + '"';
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
    '"></head><body ' + assets + '>' + main + excerptDialog + '<script type="module" src="' + url(media, type + ".mjs") + '"></script></body></html>';
}

const excerptDialog = [
  '<dialog id="excerpt-dialog" aria-labelledby="excerpt-title"><h2 id="excerpt-title">Choose text</h2>',
  '<label>Source answer <select id="excerpt-source"></select></label>',
  '<label for="excerpt-find">Find exact words</label><input id="excerpt-find" type="text"> <button id="excerpt-next" type="button">Find next</button>',
  '<label for="excerpt-text">Selectable text</label><p id="excerpt-help">Use Shift and the arrow keys to select or extend an excerpt.</p>',
  '<textarea id="excerpt-text" rows="8" readonly aria-describedby="excerpt-help"></textarea><p role="status" id="excerpt-message"></p>',
  '<button id="excerpt-use" type="button" disabled>Use selection</button> <button id="excerpt-cancel" type="button">Cancel</button></dialog>'
].join("");

const readerBody = [
  '<header aria-label="PDF controls"><button id="previous" disabled>Previous</button>',
  '<label>Page <input id="page-number" type="number" min="1" step="1" value="1" disabled></label>',
  '<span id="page-count"></span><button id="next" disabled>Next</button>',
  '<label>Zoom <select id="zoom" disabled>',
  '<option value=".75">75%</option><option value="1" selected>100%</option><option value="1.25">125%</option>',
  '<option value="1.5">150%</option><option value="2">200%</option></select></label>',
  '<button id="choose-passage" disabled>Choose page text…</button><button id="ask" disabled>Ask about selection</button><button id="add-note" disabled>Add note</button>',
  '<button id="ocr" hidden>Recognize page on this PC</button>',
  '<button id="bookmark" disabled>Bookmark page</button></header>',
  '<details id="saved-reading"><summary>Bookmarks and notes</summary><ul id="reading-list"></ul></details>',
  '<form id="note-form" hidden><label for="note-text">Passage note</label><blockquote id="note-quote"></blockquote>',
  '<textarea id="note-text" required rows="2"></textarea><button>Save note</button>',
  '<button type="button" id="cancel-note">Cancel</button></form>',
  '<section id="mark-choices" aria-label="Conversations at this passage" hidden></section>',
  '<p id="status" role="status">Opening PDF…</p>',
  '<main id="viewport" aria-label="PDF page" tabindex="0"><div id="surface"><canvas aria-hidden="true"></canvas>',
  '<div class="textLayer"></div><div id="ocr-layer" hidden aria-label="Text recognized on this PC"></div><div id="highlights"></div></div></main>'
].join("");

const chatBody = [
  '<main><h1 id="title">New conversation</h1><section id="source" hidden>',
  '<h2 id="location"></h2><blockquote id="quote"></blockquote><button id="jump">Jump to passage</button></section>',
  '<section id="branch-source" hidden><h2>Selected answer text</h2><blockquote id="answer-quote"></blockquote>',
  '<button type="button" id="parent-answer">Jump to parent answer</button></section>',
  '<div id="turns"></div><button type="button" id="branch-answer" hidden disabled>Ask about selected answer text</button> ',
  '<button type="button" id="pick-branch" hidden>Choose answer excerpt…</button><p id="status" role="status"></p>',
  '<div class="screen-reader-only" id="attempt-announcement" role="status" aria-live="polite" aria-atomic="true"></div>',
  '<form><label for="question">Question</label><textarea id="question" rows="3" required></textarea>',
  '<div class="provider-controls"><label for="provider">Answer provider</label><select id="provider" disabled>',
  '<option value="simulator">Local simulator</option><option value="deepseek">DeepSeek</option></select>',
  '<button type="button" id="set-deepseek-key" hidden>Set DeepSeek API key</button></div>',
  '<p id="provider-disclosure" hidden>DeepSeek receives your question, any selected passage or answer text, authorized PDF excerpts, approved web evidence, and recent completed DeepSeek questions and answers from this thread and its ancestors.</p>',
  '<label for="scope">Maximum PDF context</label><select id="scope" disabled><option value="selection">Selected passage only</option>',
  '<option value="paragraph" selected>Passage and paragraph</option><option value="section">Allow section expansion</option>',
  '<option value="document">Allow source PDF expansion</option></select>',
  '<details id="search-options"><summary>Search options for this question</summary>',
  '<p><label><input type="checkbox" id="other-pdfs" aria-describedby="other-pdfs-disclosure"> Include other project PDFs</label> ',
  '<span id="other-pdfs-disclosure">Your selected answer provider receives matching excerpts.</span></p>',
  '<div id="web-search-option" hidden><label for="web-query">DeepSeek web search query (optional)</label>',
  '<input id="web-query" type="text" aria-describedby="search-disclosure">',
  '<p id="search-disclosure">DeepSeek Search receives this query and bills your account for successful searches. In Ask mode you can edit or decline before sending.</p></div>',
  '</details><button type="submit" id="send" disabled>Send question</button></form></main>'
].join("");

module.exports = { renderView };
