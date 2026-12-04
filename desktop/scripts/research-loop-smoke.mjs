import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, realpathSync, rmSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";
import { annotate, selectScannedChart } from "./selected-passage.mjs";

const temp = realpathSync(tmpdir());
const profile = mkdtempSync(path.join(temp, "drawbridge-reader-"));
const folder = path.join(profile, "Selected papers");
const desktop = path.resolve(import.meta.dirname, "..");
const candidate = process.argv.slice(2).find(arg=>!arg.startsWith("--"));
const packaged = candidate ? realpathSync(candidate) : undefined;
cpSync(path.join(desktop, "fixtures/windows/forest"), folder, { recursive: true });
const mdPath=path.join(folder,"notes","z-links.md");
const markdownQuote="Return to the saved passage.";
const targetLine="Second experiment with a different source. "+markdownQuote+" Afterward, inspect the reading record.";
const mdContents=["# Navigation fixture","", "A different lead. "+markdownQuote+" The first experimental condition.", "", targetLine,
  "", "[Open source PDF](../papers/two-columns.pdf)"].join("\n");
writeFileSync(mdPath,mdContents);
// This font explicitly maps byte 01 to U+FB01, the fi ligature.
const textStream="BT /F1 24 Tf 42 140 Td (of\\001ce) Tj ET";
const cmap="/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Ligature def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange 1 beginbfchar <01> <FB01> endbfchar 2 beginbfrange <20> <7E> <0020> <A0> <FF> <00A0> endbfrange endcmap CMapName currentdict /CMap defineresource pop end end";
const objects=["<< /Type /Catalog /Pages 2 0 R >>","<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
  "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
  "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [1 /fi] >> /ToUnicode 6 0 R >>",
  ...[textStream,cmap].map(value=>"<< /Length "+value.length+" >>\nstream\n"+value+"\nendstream")];
let ligaturePdf="%PDF-1.4\n";
const offsets=["0000000000 65535 f "];
for(const [i,obj] of objects.entries()) {
  offsets.push(String(ligaturePdf.length).padStart(10,"0")+" 00000 n ");
  ligaturePdf+=(i+1)+" 0 obj\n"+obj+"\nendobj\n";
}
const xref=ligaturePdf.length;
ligaturePdf+="xref\n0 7\n"+offsets.join("\n")+"\ntrailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n"+xref+"\n%%EOF\n";
writeFileSync(path.join(folder,"papers","ligature.pdf"),ligaturePdf,"ascii");
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
let app;
const errors = [];
async function launch() {
  const args = ["--drawbridge-hidden", "--user-data-dir=" + profile];
  if (!packaged) args.unshift(desktop);
  app = await _electron.launch({ executablePath: packaged ?? process.execPath, args, env });
  const page = await app.firstWindow();
  page.setDefaultTimeout(7000);
  page.on("pageerror", error => errors.push(String(error)));
  await page.waitForFunction(() => document.querySelector("#active-model")?.textContent.trim());
  return page;
}
function button(page, name) { return page.getByRole("button", { name, exact:true }); }
async function verifyIconTooltips(page) {
  const tooltip = page.locator(".db-icon-tooltip:popover-open");
  const bookmark = button(page, "Bookmark page");
  await bookmark.hover();
  await tooltip.filter({ hasText: /^Bookmark page$/ }).waitFor();
  await bookmark.click();
  await tooltip.filter({ hasText: /^Remove page bookmark$/ }).waitFor();
  assert.equal(await bookmark.getAttribute("aria-pressed"), "true");
  await bookmark.click();
  assert.equal(await bookmark.getAttribute("aria-pressed"), "false");
  await page.mouse.move(1, 1);
  await page.getByLabel("Zoom", { exact: true }).focus();
  await page.keyboard.press("Tab");
  await tooltip.filter({ hasText: /^Bookmark page$/ }).waitFor();
  await page.keyboard.press("Escape");
  await tooltip.waitFor({ state: "hidden" });
  assert.ok(await bookmark.evaluate(node => node === document.activeElement));

  const tabClose = page.getByRole("tab", { name: "two-columns.pdf", exact: true }).locator(".dv-default-tab-action");
  await tabClose.hover();
  assert.equal(await tooltip.textContent(), await tabClose.getAttribute("aria-label"));

  await button(page, "Appearance settings").click();
  await page.getByLabel("Color theme").selectOption("dark");
  await button(page, "Save model").hover();
  await tooltip.filter({ hasText: /^Save model$/ }).waitFor();
  await page.keyboard.press("Escape");

  await button(page, "Search").click();
  const search = page.getByRole("dialog", { name: "Search", exact: true });
  const close = button(search, "Close Search");
  await close.hover();
  await search.locator(".db-icon-tooltip:popover-open").filter({ hasText: /^Close Search$/ }).waitFor();
  await close.click();
  await search.waitFor({ state: "hidden" });
}
async function verifyRegionContext(page, scan) {
  await page.keyboard.press("Shift+F10");
  const menu = page.getByRole("menu", { name: "Selected passage" });
  assert.equal(await menu.getByRole("menuitem", { name: "Add note" }).evaluate(node => node === document.activeElement), true);
  await page.keyboard.press("ArrowDown");
  assert.equal(await menu.getByRole("menuitem", { name: "Explain this" }).evaluate(node => node === document.activeElement), true);
  await page.keyboard.press("Escape");
  assert.equal(await scan.locator(".wb-reader-page").evaluate(node => node === document.activeElement), true);
}
async function send(page, question) {
  await page.getByRole("textbox", {name:"Question",exact:true}).fill(question);
  await button(page,"Send question").click();
  await page.locator(".wb-history:visible").getByText("Mock response to “"+question+"”.",{exact:false}).waitFor();
}
async function selectText(locator, start, length) {
  return locator.evaluate((node, bounds) => {
    const text = document.createTreeWalker(node, NodeFilter.SHOW_TEXT).nextNode();
    const range = document.createRange();
    range.setStart(text,bounds.start); range.setEnd(text,Math.min(text.length,bounds.start + bounds.length));
    const selection = window.getSelection(); selection.removeAllRanges(); selection.addRange(range);
    return range.toString();
  }, {start,length});
}
async function selectPhrase(layer, phrase) {
  return layer.evaluate((node, phrase) => {
    const from = node.textContent.indexOf(phrase);
    if (from < 0) throw new Error("Could not find " + phrase);
    const range = document.createRange(), walk=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);
    let position=0, started=false;
    for(let text=walk.nextNode();text;text=walk.nextNode()) {
      const end=position+text.length;
      if(!started && from<end) {range.setStart(text,from-position);started=true;}
      if(started && from+phrase.length<=end) {range.setEnd(text,from+phrase.length-position);break;}
      position=end;
    }
    const selection=getSelection(); selection.removeAllRanges(); selection.addRange(range);
    return selection.toString();
  },phrase);
}
async function size(page, key, dimension) {
  const workspace = page.getByRole("region",{name:"Forest workbench",exact:true});
  const measure = () => page.locator(".dv-groupview.dv-active-group").boundingBox();
  const before = (await measure())[dimension];
  await workspace.getByRole("button",{name:"Explorer",exact:true}).focus(); await page.keyboard.press("Alt+Shift+" + key);
  await page.waitForFunction(({before,dimension}) => Math.abs(document.querySelector(".dv-groupview.dv-active-group").getBoundingClientRect()[dimension] - before) > 3, {before,dimension});
  return (await measure())[dimension];
}
async function verifyBackground(page) {
  await button(page,"New chat").click();
  const draft=page.getByRole("tabpanel",{name:"New chat",exact:true});
  const background="Continue reading during this answer";
  await draft.getByRole("textbox",{name:"Question"}).fill(background);
  await button(draft,"Send question").evaluate(send=>{
    send.click();
    // Switch before the asynchronous job receipt can arrive, even on fast hosts.
    document.querySelector('.wb-tree-item[aria-label="two-columns.pdf"]').click();
    if (!document.activeElement.closest(".wb-paper-panel")) throw new Error("The requested reader did not receive focus on opening.");
    document.activeElement.setAttribute("data-background-focus-probe","true");
  });
  const unread=page.locator(".wb-tree-item[data-unread]").filter({hasText:background});
  await unread.waitFor();
  assert.equal(await page.locator(".dv-active-group .wb-paper-panel").getAttribute("aria-label"),"papers/two-columns.pdf");
  assert.equal(await page.evaluate(()=>document.activeElement.getAttribute("data-background-focus-probe")),"true");
  await unread.click();
  await page.locator(".wb-history:visible").getByText(/Mock response to “Continue reading/).waitFor();
  assert.equal(await unread.count(),0);

}
function seedPdfDeletion() {
  const portable = path.join(desktop, "fixtures/portable-forest");
  for (const dir of [".meta", ".chats"]) cpSync(path.join(portable, dir), path.join(folder, dir), { recursive: true });
  const relativePath = "papers/two-columns.pdf";
  const pdfPath = path.join(folder, relativePath);
  const revision = "sha256:" + createHash("sha256").update(readFileSync(pdfPath)).digest("hex");
  const source = { kind: "pdf", resourceId: "10000000-0000-4000-8000-000000000004", relativePath, revision };
  const manifestPath = path.join(folder, ".meta", "forest.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  manifest.resources.push(source);
  writeFileSync(manifestPath, JSON.stringify(manifest));
  const chatFolder = path.join(folder, ".chats");
  const affected = readdirSync(chatFolder).sort().slice(0, 4).map((name, index) => {
    const file = path.join(chatFolder, name);
    const record = JSON.parse(readFileSync(file, "utf8"));
    if (index === 0 || index === 3) {
      const from = index * 4;
      record.parent = { kind: "source", anchor: { version: 1, kind: "pdf-text", source, revision,
        pageIndex: 0, extractionVersion: "test-v1", text: { from, to: from + 4, quote: "Keep", prefix: "", suffix: "" } } };
    }
    record.label = `PDF deletion fixture ${index + 1}`;
    writeFileSync(file, JSON.stringify(record));
    return { file, title: record.label };
  });
  return { pdfPath, affected, chatFolder };
}
try {
  const pdfDeletion = process.argv.includes("--pdf-deletion") ? seedPdfDeletion() : undefined;
  let page = await launch();
  await app.evaluate(({dialog}, root) => { dialog.showOpenDialog = async () => ({canceled:false,filePaths:[root]}); }, folder);
  await button(page,"Open forest").click();
  await button(page,"two-columns.pdf").click();
  if (pdfDeletion) {
    const { pdfPath, affected, chatFolder } = pdfDeletion;
    const navigation = page.getByRole("navigation", { name: "Research forest" });
    const pdfItem = button(navigation, "two-columns.pdf");
    const deleteDialog = page.getByRole("dialog", { name: "Delete file" });
    async function preview() {
      await pdfItem.click({ button: "right" });
      await page.getByRole("menuitem", { name: "Delete file", exact: true }).click();
      for (const chat of affected) await deleteDialog.getByText("Conversation · " + chat.title, { exact: true }).waitFor();
    }
    await preview();
    await button(deleteDialog, "Cancel").click();
    assert.ok(existsSync(pdfPath) && affected.every(chat => existsSync(chat.file)));
    await preview();
    await button(deleteDialog, "Delete file").click();
    await pdfItem.waitFor({ state: "detached" });
    assert.ok(!existsSync(pdfPath) && affected.every(chat => !existsSync(chat.file)));
    await app.close(); app = undefined;
    page = await launch();
    await page.locator("#resume-forest").click();
    const reopened = page.getByRole("navigation", { name: "Research forest" });
    await reopened.waitFor();
    for (const title of ["two-columns.pdf", ...affected.map(chat => chat.title)]) assert.equal(await button(reopened, title).count(), 0);
    assert.equal(readdirSync(chatFolder).length, 1);
    assert.deepEqual(errors, []);
    console.log("PDF deletion preview, cancellation, anchored conversations, and reopening passed.",
      await page.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio })));
  } else if (process.argv.includes("--icon-tooltips")) {
    await button(page, "Ask about source").waitFor();
    await verifyIconTooltips(page);
    console.log("Icon tooltip hover, keyboard focus, toggle labels, and modal controls passed.");
  } else if (process.argv.includes("--region-menu")) {
    await button(page, "mixed-scan.pdf").click();
    const scan = page.getByRole("region", { name: "papers/mixed-scan.pdf", exact: true });
    const chart = await selectScannedChart(page, scan);
    await verifyRegionContext(page, scan);
    await annotate(page, "Add note", "Chart region", chart);
    await button(page, "Note · Chart region").waitFor();
    console.log("PDF image region: keyboard menu, vertical navigation, focus restoration, and retained region passed.");
  } else if(process.argv.includes("--focus")) {
    await page.getByRole("region",{name:"papers/two-columns.pdf"}).waitFor(); await verifyBackground(page);
    console.log("Background focus and unread passed.");
  } else {
  const layer = page.locator(".wb-text-layer:visible");
  const firstRun = layer.locator("span").filter({hasText:/\S/}).first();
  await firstRun.waitFor();
  await button(page, "Ask about source").click({ trial: true });
  const repeated = layer.locator("span").filter({hasText:"Keep the source passage in view."});
  assert.equal(await repeated.count(),2);
  const quote = await selectText(repeated.last(), 0, 32);
  await annotate(page,"Add note","Return to this exact passage.");
  const noteMarker = page.locator("button.wb-reader-mark:visible").first();
  await noteMarker.hover();
  await page.getByRole("tooltip").filter({hasText:"Return to this exact passage."}).waitFor();
  await firstRun.click();
  await page.getByRole("tooltip").waitFor({state:"hidden"});
  await button(page,"Highlight").waitFor({state:"hidden"});
  assert.ok(await noteMarker.isVisible());
  await selectText(repeated.last(), 0, 32);
  await annotate(page,"Explain this","Explain this PDF passage");
  const chat = page.locator(".wb-chat-panel:visible");
  const answer = chat.locator("article[data-passage-message]").first();
  const answerQuote = await selectText(answer,0,11);
  await annotate(page,"Explain this","Explain the branch");
  const branchPane=page.getByRole("tabpanel",{name:"Explain the branch",exact:true});
  await branchPane.locator("summary").filter({hasText:"Ancestor path"}).click();
  await button(branchPane,"Explain this PDF passage").waitFor();
  await button(branchPane,"Chat details").click();
  const details=page.getByRole("dialog",{name:"Chat details"});
  await details.getByLabel("Conversation label").fill("Follow-up branch");
  await details.getByLabel("Bookmark conversation").check();
  await button(details,"Save").click();
  await page.getByRole("navigation",{name:"Research forest"}).getByRole("button",{name:"Follow-up branch"}).waitFor();
  await button(page,"Parent conversation").click();
  assert.equal(await page.evaluate(() => getSelection().toString()),answerQuote);
  await button(page,"papers/two-columns.pdf").click();
  await page.locator(".wb-reader-mark.wb-active-mark:visible").first().waitFor();
  await button(page,"Bookmark page").click();
  await page.getByLabel("Zoom", { exact:true }).selectOption("2");
  await layer.locator("span").filter({hasText:/\S/}).first().waitFor();
  await page.locator(".wb-reader-mark.wb-active-mark:visible").first().waitFor();
  const horizontal = await size(page,"ArrowLeft","width");
  await page.keyboard.press("Control+Alt+ArrowDown");
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setContentSize(656,650));
  await page.waitForFunction(() => document.querySelector(".wb-dock").clientWidth < 570 && Math.abs(document.querySelector(".wb-dock").clientHeight - Math.max(...Array.from(document.querySelectorAll(".dv-groupview"),group => group.offsetHeight))) < 3);
  const vertical = await size(page,"ArrowUp","height");
  assert.equal(await page.locator(".wb-dock").evaluate(el => el.clientWidth),496);
  assert.ok(await page.locator(".wb-reader-scroll:visible").evaluate(el => {el.scrollLeft = 9999; return el.scrollLeft > 0;}));
  await page.waitForTimeout(250);
  await app.close(); app = undefined;
  page = await launch();
  await page.locator('#resume-forest').click();
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setContentSize(656,650));
  await page.getByRole("heading",{name:"Selected papers"}).waitFor();
  await page.locator(".wb-reader-mark:visible").first().waitFor();
  assert.ok(await page.locator(".wb-reader-mark:visible").first().evaluate(el => parseFloat(el.style.left)>el.closest(".wb-reader-page").offsetWidth/2),"Saved duplicate must resolve to the right-hand column");
  assert.equal(await page.getByLabel("Zoom",{exact:true}).inputValue(),"2");
  assert.equal(await button(page,"Bookmark page").getAttribute("aria-pressed"),"true");
  const height = (await page.locator(".dv-groupview.dv-active-group").boundingBox()).height;
  assert.ok(Math.abs(height-vertical)<8, "Restored group height " + height + ", expected " + vertical);
  const relative = readdirSync(folder,{recursive:true}).filter(p => p.endsWith(".json"));
  assert.ok(relative.some(file => readFileSync(path.join(folder,file),"utf8").includes(quote)));
  await app.evaluate(({BrowserWindow}) => BrowserWindow.getAllWindows()[0].setContentSize(1280,1000));
  await button(page,"mixed-scan.pdf").click();
  const scan=page.getByRole("region",{name:"papers/mixed-scan.pdf",exact:true});
  const chart = await selectScannedChart(page, scan);
  await verifyRegionContext(page, scan);
  await annotate(page,"Add note","Chart and median equation.", chart);
  await button(scan,"Ask about source").click();
  await page.getByRole("tabpanel",{name:"Source chat",exact:true}).waitFor();
  await send(page,"Describe this scanned detail");
  await page.getByText(/mock model cannot interpret the selected page image/i).waitFor();
  assert.ok(readdirSync(folder,{recursive:true}).some(file => file.endsWith(".png")));
  const explorer = page.getByRole("navigation",{name:"Research forest"});
  await button(explorer,"Note · Return to this exact passage.").click();
  await page.getByLabel("Note title").fill("Follow-up anchor");
  await button(page,"Save note").click();
  await button(explorer,"Explain this PDF passage").click({button:"right"});
  await page.getByRole("menuitem",{name:"Delete conversation"}).click();
  const confirm=page.getByRole("dialog",{name:"Confirm deletion"});
  await confirm.getByText("Conversation · Follow-up branch").waitFor();
  await button(confirm,"Cancel").click();
  await app.close(); app=undefined;
  page = await launch();
  await page.locator('#resume-forest').click();
  await page.getByRole("heading",{name:"Selected papers"}).waitFor();
  await button(page,"Describe this scanned detail").click();
  await button(page,"papers/mixed-scan.pdf").click();
  const restoredScan=page.getByRole("region",{name:"papers/mixed-scan.pdf",exact:true});
  await restoredScan.locator(".wb-active-mark").first().waitFor();
  assert.equal(await restoredScan.getByLabel("Page number").inputValue(),"2");
  assert.equal(await restoredScan.getByLabel("Zoom").inputValue(),"0.5");
  await button(page,"Note · Follow-up anchor").waitFor();
  await button(page,"Note · Chart and median equation.").waitFor();
  const researchFile="attention-is-all-you-need-v7.pdf";
  if (existsSync(path.join(folder,"papers",researchFile))) {
    await button(page,researchFile).click();
    const paper=page.getByRole("region",{name:"papers/"+researchFile,exact:true});
    await paper.locator("input[max]").waitFor();
    await button(paper,"Ask about source").and(paper.locator("button:enabled")).waitFor();
    const abstract="based solely on attention mechanisms";
    assert.equal(await selectPhrase(paper.locator(".wb-text-layer"),abstract),abstract);
    await annotate(page,"Explain this");
    await page.locator(".wb-history:visible").getByText(/Mock response to “Explain this”/).waitFor();
    await button(page,"papers/"+researchFile).click();
    await paper.locator(".wb-active-mark").first().waitFor();
    const phrase=await paper.locator(".wb-text-layer").evaluate(layer=>layer.textContent.match(/\b\w*(?:ffi|fi|fl|ﬁ|ﬂ)\w*\b/i)?.[0]);
    assert.ok(phrase,"Expected an fi/fl word in the research paper");
    assert.equal(await selectPhrase(paper.locator(".wb-text-layer"),phrase),phrase);
    await annotate(page,"Add note");
    console.log("Verified published-paper abstract, immediate explanation and selection in",phrase);
  } else console.log("Published-paper check skipped; see fixtures/windows/README.md for the pinned PDF.");
  await button(page,"ligature.pdf").click();
  const ligature=page.getByRole("region",{name:"papers/ligature.pdf",exact:true});
  const word=ligature.locator(".wb-text-layer span").filter({hasText:/of(fi|ﬁ)ce/}).first();
  await word.waitFor();
  await button(ligature,"Ask about source").and(ligature.locator("button:enabled")).waitFor();
  assert.equal((await selectText(word,0,8)).normalize("NFKC"),"office");
  await ligature.locator(".wb-active-mark").first().waitFor();
  await annotate(page,"Add note");
  await verifyBackground(page);
  const navigation=page.getByRole("navigation",{name:"Research forest"});
  await button(navigation,"Follow-up branch").click();
  await button(page.getByRole("tabpanel",{name:"Follow-up branch",exact:true}),"Chat details").click();
  assert.equal(await page.getByLabel("Conversation label").inputValue(),"Follow-up branch");
  assert.equal(await page.getByLabel("Bookmark conversation").isChecked(),true);
  await button(page.getByRole("dialog",{name:"Chat details"}),"Cancel").click();
  await button(navigation,"z-links.md").click();
  const md=page.getByRole("tabpanel",{name:"z-links.md",exact:true});
  const editor=md.getByRole("textbox",{name:"Markdown editor",exact:true});
  await editor.evaluate((node,quote)=>{
    const view=node.cmTile.root.view;
    const from=view.state.doc.toString().lastIndexOf(quote);
    view.dispatch({selection:{anchor:from,head:from+quote.length},scrollIntoView:true});view.focus();
  },markdownQuote);
  await editor.press("Shift+F10");
  await page.getByRole("menuitem", { name: "Explain this", exact: true }).click();
  const passage = page.getByRole("dialog",{name:"Selected passage"});
  await passage.getByLabel("Note or question").fill("Which experiment is this?");
  await button(passage,"Explain this").click();
  const savedChat=page.getByRole("tabpanel",{name:"Which experiment is this?",exact:true});
  await savedChat.locator("article[data-passage-message]").first().waitFor();
  const changed="# Added preface\n\n"+mdContents;
  writeFileSync(mdPath,changed);
  await button(savedChat,"notes/z-links.md").click();
  await page.waitForFunction(({from,quote})=>Array.from(document.querySelectorAll(".cm-content")).some(node=>{
    const state=node.cmTile?.root.view.state;
    return state && state.selection.main.from===from && state.sliceDoc(state.selection.main.from,state.selection.main.to)===quote;
  }),{from:changed.lastIndexOf(markdownQuote),quote:markdownQuote});
  await md.locator(".md-saved-passage").first().hover();
  await page.getByRole("tooltip").filter({hasText:"Which experiment is this?"}).waitFor();
  await page.mouse.move(0,0);
  await page.getByRole("tooltip").waitFor({state:"hidden"});
  writeFileSync(mdPath,changed+"\n\n"+targetLine);
  await button(savedChat,"notes/z-links.md").click();
  await md.getByText("Original location unavailable. Saved excerpt: "+markdownQuote).waitFor();
  await editor.evaluate(node=>{
    const view=node.cmTile.root.view, at=view.state.doc.toString().indexOf("Open source PDF")+1;
    view.dispatch({selection:{anchor:at},scrollIntoView:true});view.focus();
  });
  await editor.press("Alt+Enter");
  await page.waitForFunction(()=>document.querySelector(".dv-active-group .wb-paper-panel")?.getAttribute("aria-label")==="papers/two-columns.pdf");
  assert.deepEqual(errors,[]);
  console.log("Passed PDF text and region anchors, repeated quotes, ligature, linked notes, exact branch jumps, unread focus, saved labels and bookmarks, Markdown relocation and keyboard file links.", {horizontal,vertical,height});
  }
} catch (reason) {
  console.log("Renderer errors",errors);
  if(app) console.log("Shell status",await (await app.firstWindow()).locator("body").innerText());
  throw reason;
} finally {
  await app?.close();
  const target = realpathSync(profile);
  if (path.dirname(target) === temp && path.basename(target).startsWith("drawbridge-reader-")) rmSync(target,{recursive:true,force:true,maxRetries:3});
}
