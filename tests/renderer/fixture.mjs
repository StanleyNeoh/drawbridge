import { expect, test as base } from "@playwright/test";
import { resolve, sep } from "node:path";
import { bundleEntry } from "../../scripts/engine.mjs";

// The renderer regression scenarios use controlled reads, replies and saves. Run
// them against the shared renderer without shipping a mock bridge to users.
export const test = base.extend({
  panelControls: [false, { option: true }],
  page: async ({ page, context, panelControls }, use, info) => {
    const fixture = info.outputPath("renderer");
    const out = resolve("apps/app/out");
    await bundleEntry("scripts/tests/workbench-refresh.fixture.ts", fixture);
    const errors = [];
    context.on("weberror", event => errors.push(event.error().message));
    await page.setViewportSize({ width: 1260, height: 860 });
    context.setDefaultTimeout(15_000);
    if (panelControls) {
      await page.addInitScript(() => {
        window.drawbridgePanels = {
          initialBounds() { return { x: 10, y: 10, width: 900, height: 700 }; },
          focus() {}, bounds() { return null; }, changeBounds() {}, dock() {},
          onCloseRequest(handler) { window.requestNativeClose = handler; },
          finishClose(name, accepted) { window.nativeCloseResult = { name, accepted }; },
          confirmDiscard() { return Promise.resolve(false); },
        };
      });
    }
    await context.route("**/*", async route => {
      const { protocol, origin, pathname } = new URL(route.request().url());
      if (origin !== "https://drawbridge.test") {
        errors.push("Unexpected request to " + origin);
        return route.abort();
      }
      if (protocol === "blob:") return route.continue();
      if (pathname === "/") return route.fulfill({ contentType: "text/html", body: `<!doctype html>
        <meta charset="utf-8"><link rel="stylesheet" href="/runtime/assistant-ui.css">
        <link rel="stylesheet" href="/main.css">
        <style>html, body, #fixture { height: 100%; margin: 0; }</style>
        <main id="fixture"></main><script type="module" src="/main.js"></script>` });
      const directory = pathname.startsWith("/runtime/") ? out : fixture;
      const path = resolve(directory, "." + decodeURIComponent(pathname));
      if (!path.startsWith(directory + sep)) return route.abort();
      return route.fulfill({ path });
    });
    await page.goto("/");
    await page.waitForFunction(() => !!window.refreshFixture);
    await use(page);
    expect(errors).toEqual([]);
  },
});

export const panelGroup = panel => panel.locator("xpath=ancestor::*[contains(concat(' ', normalize-space(@class), ' '), ' dv-groupview ')][1]");

// Firefox can insert fill() at CodeMirror's current selection instead of
// replacing the document. Let CodeMirror handle Select All before typing.
export async function replaceMarkdown(editor, text) {
  await editor.press("ControlOrMeta+a");
  await editor.page().keyboard.insertText(text);
  await expect(editor).toHaveText(text);
}
