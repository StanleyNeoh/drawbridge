// Native textarea navigation works independently of PDF or Markdown layout.
export function chooseExcerpt(entries, title) {
  const get = id => document.getElementById("excerpt-" + id);
  const dialog = get("dialog");
  if (!entries.length || dialog.open) return;
  get("title").textContent = title;
  const source = get("source"), query = get("find"), findNext = get("next");
  const content = get("text"), use = get("use"), message = get("message");
  const listeners = new AbortController();
  const options = { signal: listeners.signal };
  let resolve, lastMatch = -1;
  const result = new Promise(done => { resolve = done; });
  function close(picked) {
    listeners.abort();
    dialog.close();
    resolve(picked);
  }
  source.replaceChildren(...entries.map((entry, index) => new Option(entry.label, String(index))));
  source.parentElement.hidden = entries.length < 2;

  function reset() {
    content.value = entries[source.selectedIndex].text;
    content.setSelectionRange(0, 0);
    query.value = message.textContent = "";
    lastMatch = -1;
    use.disabled = findNext.disabled = true;
  }
  function update() { use.disabled = !content.value.slice(content.selectionStart, content.selectionEnd).trim(); }
  function search() {
    const term = query.value;
    if (!term.trim()) return;
    const hits = [];
    for (let i = content.value.indexOf(term); i >= 0; i = content.value.indexOf(term, i + 1)) hits.push(i);
    if (!hits.length) {
      content.setSelectionRange(0, 0);
      message.textContent = "No matching text. Try other words.";
      update();
      return;
    }
    lastMatch = (lastMatch + 1) % hits.length;
    content.focus();
    content.setSelectionRange(hits[lastMatch], hits[lastMatch] + term.length);
    message.textContent = "Occurrence " + (lastMatch + 1) + " of " + hits.length + ".";
    update();
  }
  reset();
  source.addEventListener("change", reset, options);
  query.addEventListener("input", () => { lastMatch = -1; findNext.disabled = !query.value.trim(); }, options);
  query.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); search(); } }, options);
  findNext.addEventListener("click", search, options);
  for (const event of ["select", "keyup", "pointerup"]) content.addEventListener(event, update, options);
  use.addEventListener("click", () => {
    const entry = entries[source.selectedIndex];
    // Textareas normalize CRLF. Restore offsets in older saved answers.
    function originalOffset(offset) {
      let i = 0;
      for (let n = 0; n < offset; n++, i++) if (entry.text[i] === "\r" && entry.text[i + 1] === "\n") i++;
      return i;
    }
    const start = originalOffset(content.selectionStart), end = originalOffset(content.selectionEnd);
    const quote = entry.text.slice(start, end);
    if (!quote.trim()) return;
    close({ entry, start, end, quote, prefix: entry.text.slice(Math.max(0, start - 48), start), suffix: entry.text.slice(end, end + 48) });
  }, options);
  get("cancel").addEventListener("click", () => close(), options);
  dialog.addEventListener("cancel", event => { event.preventDefault(); close(); }, options);
  dialog.showModal();
  (entries.length > 1 ? source : query).focus();
  return result;
}
