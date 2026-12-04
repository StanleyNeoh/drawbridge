import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { _electron } from "playwright-core";

// From desktop, run bun run build and then bun scripts/web-research-smoke.mjs.
const executablePath = createRequire(import.meta.url)("electron");
const desktop = path.resolve(import.meta.dirname, "..");
if (process.versions.bun) {
  const run = Bun.spawn([executablePath, process.argv[1]], {
    cwd: desktop, env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" }, stdout: "inherit", stderr: "inherit",
  });
  process.exit(await run.exited);
}

const scratch = await mkdtemp(path.join(await realpath(tmpdir()), "drawbridge-web-research-ui-"));
const forest = path.join(scratch, "forest");
const otherForest = path.join(scratch, "other-forest");
const documentFile = path.join(scratch, "source.pdf");
const audioFile = path.join(scratch, "source.wav");
const { ELECTRON_RUN_AS_NODE, ...env } = process.env;
const button = (scope, name) => scope.getByRole("button", { name, exact: true });
let app;
try {
  await mkdir(forest);
  await mkdir(otherForest);
  await writeFile(documentFile, "%PDF tool fixture");
  await writeFile(audioFile, "RIFF0000WAVEfmt 0000000000000000000000000000");
  app = await _electron.launch({ executablePath, args: [desktop, "--drawbridge-hidden",
    "--user-data-dir=" + path.join(scratch, "profile")], env, timeout: 15000 });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  await page.waitForURL("drawbridge://app/index.html", { waitUntil: "domcontentloaded" });
  await app.evaluate(({ dialog, shell }, { forest, documentFile, audioFile }) => {
    const paths = { "Open forest": forest, "Recognize text with DeepSeek": documentFile,
      "Transcribe audio with DeepSeek": audioFile };
    dialog.showOpenDialog = async (_window, options) => {
      if (!Object.hasOwn(paths, options.title)) throw new Error("Unexpected dialog");
      return { canceled: false, filePaths: [paths[options.title]] };
    };
    const state = globalThis.webFixture = { opened: [], calls: [], aborted: false, sockets: 0 };
    const url = "https://example.com/paper";
    shell.openExternal = async address => { state.opened.push(address); };
    globalThis.WebSocket = class extends EventTarget {
      constructor(endpoint, protocols) {
        super();
        if (endpoint.href !== "wss://api.deepseek.com/v1/tools/tts?voice_id=tide&format=pcm" ||
            protocols.join(",") !== "tts,bearer.research-fixture") throw new Error("Unexpected speech socket");
        queueMicrotask(() => this.dispatchEvent(new Event("open")));
      }
      send(frame) {
        if (JSON.parse(frame).event !== "finish_text") return;
        const number = ++state.sockets;
        queueMicrotask(() => {
          this.dispatchEvent(new MessageEvent("message", { data: '{"event":"start","request_id":"speech-fixture-' + number + '"}' }));
          this.dispatchEvent(new MessageEvent("message", { data: Uint8Array.of(1, 2, 3, 4).buffer }));
          if (number === 1) this.dispatchEvent(new MessageEvent("message", { data: '{"event":"finish","code":"success"}' }));
        });
      }
      close() {}
    };
    globalThis.fetch = async (address, init) => {
      if (init.headers.Authorization !== "Bearer research-fixture" ||
          !address.startsWith("https://api.deepseek.com/v1/tools/")) throw new Error("Unexpected network request");
      const endpoint = address.split("/").at(-1);
      if (endpoint === "ocr" && init.body.get("file").name === "source.pdf")
        return Response.json({ object: "ocr.result", pages: [{ index: 0, text: "Recognized source", finish_reason: "stop" }] });
      if (endpoint === "asr" && init.body.get("file").name === "source.wav")
        return Response.json({ text: "Transcribed source", request_id: "transcription-fixture" });
      const body = JSON.parse(init.body);
      if (endpoint === "tts" && body.text === "Read the source." && body.voice_id === "tide") {
        const wav = Buffer.alloc(48);
        wav.write("RIFF");
        wav.writeUInt32LE(40, 4);
        wav.write("WAVEfmt ", 8);
        wav.writeUInt32LE(16, 16);
        wav.writeUInt16LE(1, 20);
        wav.writeUInt16LE(1, 22);
        wav.writeUInt32LE(24000, 24);
        wav.writeUInt32LE(48000, 28);
        wav.writeUInt16LE(2, 32);
        wav.writeUInt16LE(16, 34);
        wav.write("data", 36);
        wav.writeUInt32LE(4, 40);
        return new Response(wav, { headers: { "Content-Type": "audio/wav" } });
      }
      state.calls.push({ endpoint, body });
      if (body.query === "Cancel this request") {
        await new Promise((_, reject) => {
          init.signal.addEventListener("abort", () => { state.aborted = true; reject(init.signal.reason); }, { once: true });
        });
      }
      if (endpoint === "search") return Response.json({
        results: [{ title: "Research paper", snippet: "An exact source", summary: "A search result", url }],
      });
      if (endpoint === "fetch" && body.url === url)
        return Response.json({ title: "Research paper", content: "# Evidence\n<img src=x onerror=alert(1)>" });
      throw new Error("Unexpected web tool");
    };
  }, { forest, documentFile, audioFile });
  await page.locator("#choose-folder").click();
  await page.getByRole("complementary", { name: "Explorer", exact: true }).waitFor();
  await page.evaluate(() => window.drawbridge.setModel("mock", "research-fixture"));
  async function openPanel(entry = "Web research") {
    await button(page, "Views").click();
    await page.getByRole("menuitem", { name: entry, exact: true }).click();
    return page.getByRole("tabpanel", { name: "Provider tools", exact: true });
  }
  const panel = await openPanel("Provider tools");
  const navigation = panel.getByRole("tablist", { name: "Provider tools" });
  const ocr = navigation.getByRole("tab", { name: "OCR", exact: true });
  const sash = page.locator(".dv-horizontal > .dv-sash-container > .dv-sash.dv-enabled");
  const original = await panel.boundingBox();
  const divider = await sash.boundingBox();
  assert.ok(original && divider);
  const x = divider.x + divider.width / 2;
  const y = divider.y + divider.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + original.width - 200, y, { steps: 5 });
  await page.mouse.up();
  await page.waitForFunction(() => {
    const tab = document.querySelector('[role="tablist"][aria-label="Provider tools"]');
    return tab && tab.parentElement.clientWidth <= 220;
  });
  await ocr.focus();
  await ocr.press("End");
  const research = panel.getByRole("tabpanel", { name: "Web research", exact: true });
  await research.getByLabel("Search query").waitFor();
  await panel.getByLabel("Search query").fill("attention research");
  await button(panel, "Search").click();
  await panel.getByText("An exact source", { exact: true }).waitFor();
  await button(panel, "Fetch page").click();
  await panel.getByText('Found with “attention research”', { exact: true }).waitFor();
  assert.equal(await panel.locator("pre").textContent(), "# Evidence\n<img src=x onerror=alert(1)>");
  assert.equal(await panel.locator("img").count(), 0);
  await button(panel, "Open source").click();
  async function waitForFixture(event) {
    await app.evaluate(async (_electron, event) => {
      const deadline = Date.now() + 5000;
      const state = globalThis.webFixture;
      const done = () => event === "opened" ? state.opened.length : event === "aborted" ? state.aborted
        : state.calls.some(call => call.body.query === "Cancel this request");
      while (!done()) {
        if (Date.now() > deadline) throw new Error("Web research fixture did not observe " + event);
        await new Promise(resolve => setTimeout(resolve, 25));
      }
    }, event);
  }
  await waitForFixture("opened");
  assert.deepEqual(await app.evaluate(() => globalThis.webFixture.opened), ["https://example.com/paper"]);

  await openPanel("Document and speech tools");
  const ocrPage = panel.getByRole("tabpanel", { name: "OCR", exact: true });
  await ocr.focus();
  await ocr.press("Tab");
  const chooseDocument = button(ocrPage, "Choose document or image for OCR");
  assert.equal(await chooseDocument.evaluate(element => element === element.ownerDocument.activeElement), true);
  await chooseDocument.press("Enter");
  const recognized = ocrPage.getByLabel("Recognized text");
  await recognized.fill("OCR result edited by the user");
  await ocrPage.getByLabel("Markdown file path").fill("Saved OCR.md");

  const transcribe = navigation.getByRole("tab", { name: "Audio transcription", exact: true });
  await transcribe.click();
  const transcription = panel.getByRole("tabpanel", { name: "Audio transcription", exact: true });
  await button(transcription, "Choose audio to transcribe").click();
  const transcript = transcription.getByLabel("Transcribed text");
  await transcript.waitFor();
  assert.equal(await transcript.inputValue(), "Transcribed source");

  const speak = navigation.getByRole("tab", { name: "Text to speech", exact: true });
  await speak.click();
  const speech = panel.getByRole("tabpanel", { name: "Text to speech", exact: true });
  await speech.getByLabel("Text to read").fill("Read the source.");
  await speech.getByLabel("Voice").selectOption("tide");
  await button(speech, "Generate speech").click();
  await speech.getByText("Speech ready.", { exact: true }).waitFor();
  await speech.locator("audio[controls]").waitFor();

  await ocr.click();
  assert.equal(await recognized.inputValue(), "OCR result edited by the user");
  assert.equal(await ocrPage.getByLabel("Markdown file path").inputValue(), "Saved OCR.md");
  await button(ocrPage, "Save as Markdown").click();
  await ocrPage.getByText("Markdown saved.", { exact: true }).waitFor();
  assert.equal(await readFile(path.join(forest, "Saved OCR.md"), "utf8"), "OCR result edited by the user");
  await transcribe.click();
  assert.equal(await transcript.inputValue(), "Transcribed source");
  await speak.click();
  assert.equal(await speech.getByLabel("Text to read").inputValue(), "Read the source.");
  await speech.locator("audio[controls]").waitFor();
  await openPanel();
  assert.equal(await research.getByLabel("Search query").inputValue(), "attention research");
  await research.getByText('Found with “attention research”', { exact: true }).waitFor();

  await panel.getByLabel("Search query").fill("Cancel this request");
  await button(panel, "Search").click();
  await waitForFixture("request");
  await button(panel, "Cancel request").click();
  await panel.getByText("Web research canceled.", { exact: true }).waitFor();
  await waitForFixture("aborted");
  const receiptFolder = path.join(forest, ".meta", "web-research");
  const receipts = await Promise.all((await readdir(receiptFolder)).map(async name => JSON.parse(await readFile(path.join(receiptFolder, name), "utf8"))));
  assert.deepEqual(receipts.map(item => item.kind).sort(), ["fetch", "search"]);
  assert.equal(receipts.find(item => item.kind === "fetch").search.query, "attention research");
  await research.getByLabel("Search query").press("Escape");
  await panel.waitFor({ state: "hidden" });
  const reopened = await openPanel();
  await reopened.getByLabel("Saved web research").selectOption(receipts.find(item => item.kind === "fetch").id);
  await reopened.getByText('Found with “attention research”', { exact: true }).waitFor();
  assert.equal(await reopened.locator("pre").textContent(), "# Evidence\n<img src=x onerror=alert(1)>");

  await speak.click();
  await speech.getByLabel("Text to read").fill("Read the source.");
  await speech.getByLabel("Voice").selectOption("tide");
  await speech.getByLabel("Speech transport").selectOption("stream");
  await button(speech, "Generate speech").click();
  await speech.getByText("Speech ready.", { exact: true }).waitFor();
  await button(speech, "Generate speech").click();
  await app.evaluate(async () => {
    const deadline = Date.now() + 5000;
    while (globalThis.webFixture.sockets < 2) {
      if (Date.now() > deadline) throw new Error("No second speech socket");
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  });

  async function openForest(directory) {
    await app.evaluate(({ dialog }, directory) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [directory] });
    }, directory);
    await button(page, "Open forest").click();
    await page.getByRole("heading", { name: path.basename(directory), exact: true }).waitFor();
  }
  async function openTraffic() {
    await button(page, "Views").click();
    await page.getByRole("menuitem", { name: "Provider traffic", exact: true }).click();
    return page.getByRole("tabpanel", { name: "Provider traffic", exact: true });
  }
  await openForest(otherForest);
  const emptyTraffic = await openTraffic();
  await emptyTraffic.getByText("No Provider traffic.", { exact: true }).waitFor();
  await openForest(forest);
  const traffic = await openTraffic();
  const table = traffic.getByRole("table", { name: "Provider traffic" });
  await table.locator("button[data-call-id]").nth(7).waitFor();
  assert.equal(await table.locator("button[data-call-id]").count(), 8);
  for (const feature of ["OCR", "Transcription", "Text to speech", "Web research"]) {
    await table.getByRole("cell", { name: feature, exact: true }).first().waitFor();
  }
  const row = table.getByRole("row").filter({ hasText: "Text to speech" }).filter({ hasText: "canceled" });
  await row.locator("button[data-call-id]").press("Enter");
  const detail = page.getByRole("tabpanel", { name: "Provider traffic details", exact: true });
  await detail.getByText("speech-fixture-2", { exact: true }).waitFor();
  await button(detail, "Response").click();
  await detail.getByText("WebSocket · Partial response", { exact: true }).waitFor();
  await detail.getByText(/^speech\.pcm · 4 bytes/).waitFor();
  await button(detail, "Download").waitFor();
  await button(traffic, "Clear Forest history").click();
  await button(traffic.getByRole("dialog", { name: "Clear Forest history" }), "Clear Forest history").click();
  await traffic.getByText("No Provider traffic.", { exact: true }).waitFor();
  await detail.waitFor({ state: "detached" });
  assert.deepEqual((await readdir(receiptFolder)).sort(), receipts.map(({ id }) => id + ".json").sort());
  assert.equal(await readFile(path.join(forest, "Saved OCR.md"), "utf8"), "OCR result edited by the user");
  console.log("Provider tools and scoped Provider traffic passed with deterministic DeepSeek transports.");
} finally {
  await app?.close();
  await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(error => {
    console.warn("Could not remove the web research test profile", error.code);
  });
}
