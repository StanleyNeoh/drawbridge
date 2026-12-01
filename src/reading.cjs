const { randomUUID } = require("node:crypto");
const { isPdfPath, isSelection, isSource, samePath } = require("./project.cjs");
const { checkOcrSelection } = require("./ocr.cjs");

function sameDocument(source, document) {
  return source?.revision === document.revision && samePath(source.relativePath, document.relativePath);
}

function validReadingItem(item) {
  if (!item || typeof item.id !== "string" || !item.id) return false;
  if (item.kind === "note") return isSource(item.source) && typeof item.text === "string" && Boolean(item.text.trim());
  const source = item.source;
  return item.kind === "bookmark" && source && isPdfPath(source.relativePath)
    && /^[a-f0-9]{64}$/.test(source.revision) && Number.isSafeInteger(source.pageIndex) && source.pageIndex >= 0;
}

function savedSources(snapshot) {
  return [...snapshot.conversations.map(chat => chat.source), ...(snapshot.reading ?? []).map(item => item.source)].filter(Boolean);
}

async function rebindSources(store, previous, current) {
  if (!store.writable || previous.relativePath === current.relativePath || previous.revision !== current.revision) return;
  await store.change(snapshot => {
    const sources = savedSources(snapshot).filter(source => sameDocument(source, previous));
    if (!sources.length) return;
    for (const source of sources) source.relativePath = current.relativePath;
    return true;
  });
}

function pageSource(document, pageIndex) {
  return { relativePath: document.relativePath, revision: document.revision, pageIndex };
}

async function setBookmark(store, document, pageIndex, enabled) {
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0 || typeof enabled !== "boolean") throw new Error("Choose a PDF page.");
  await store.change(snapshot => {
    const items = snapshot.reading ??= [];
    const index = items.findIndex(item => item.kind === "bookmark" && sameDocument(item.source, document) && item.source.pageIndex === pageIndex);
    if (enabled && index < 0) items.push({ id: randomUUID(), kind: "bookmark", source: pageSource(document, pageIndex) });
    else if (!enabled && index >= 0) items.splice(index, 1);
    else return;
    return true;
  });
}

async function saveNote(store, document, { id, selection, text }) {
  if (typeof text !== "string" || !text.trim()) throw new Error("Enter a note for this passage.");
  await store.change(snapshot => {
    const items = snapshot.reading ??= [];
    if (id) {
      const previous = items.find(item => item.id === id && item.kind === "note" && sameDocument(item.source, document));
      if (!previous) throw new Error("This note is no longer available.");
      previous.text = text.trim();
    } else {
      if (!isSelection(selection)) throw new Error("Select a PDF passage for the note.");
      checkOcrSelection(snapshot, document, selection);
      const { pageIndex, start, end, quote, prefix, suffix } = selection;
      items.push({ id: randomUUID(), kind: "note", text: text.trim(),
        source: { ...pageSource(document, pageIndex), start, end, quote, prefix, suffix,
          ...(selection.ocrId ? { ocrId: selection.ocrId } : {}) } });
    }
    return true;
  });
}

async function deleteNote(store, document, id) {
  await store.change(snapshot => {
    const items = snapshot.reading ?? [];
    const index = items.findIndex(item => item.id === id && item.kind === "note" && sameDocument(item.source, document));
    if (index < 0) return;
    items.splice(index, 1);
    return true;
  });
}

module.exports = { validReadingItem, savedSources, sameDocument, rebindSources, setBookmark, saveNote, deleteNote };
