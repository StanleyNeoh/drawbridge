import { expect, test } from "@playwright/test";
import { resolve, sep } from "node:path";

const out = resolve("apps/native/dist");
test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });

test("mobile shell keeps tools in one window and exports through the device bridge", async ({ browserName, context, page }) => {
  const os = browserName === "webkit" ? "ios" : "android";
  const errors: string[] = [];
  context.on("weberror", event => errors.push(event.error().message));
  await context.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin === "https://drawbridge.test") {
      if (url.protocol === "blob:") return route.continue();
      const file = resolve(out, url.pathname === "/" ? "index.html" : "." + decodeURIComponent(url.pathname));
      if (file.startsWith(out + sep)) return route.fulfill({ path: file });
    }
    errors.push("Unexpected request to " + url);
    return route.abort();
  });

  // Exercise the production Vite entry point. Only the OS and IPC are simulated.
  await page.addInitScript(platform => {
    Object.defineProperty(document, "fullscreenEnabled", { value: false });
    Object.assign(window, {
      isTauri: true,
      __TAURI_OS_PLUGIN_INTERNALS__: { os_type: platform },
      __TAURI_INTERNALS__: {
        async invoke(command: string, body: { archive: string } | Uint8Array) {
          if (command === "load_forest") return new ArrayBuffer(0);
          if (command !== "export_forest") throw new Error("Unexpected native call " + command);
          const binary = body instanceof Uint8Array;
          const bytes = binary ? body : Uint8Array.from(atob(body.archive), c => c.charCodeAt(0));
          sessionStorage.setItem("device-archive", JSON.stringify({
            binary, header: Array.from(bytes.slice(0, 4)), length: bytes.length,
          }));
        },
      },
    });
  }, os);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  await page.goto("/");
  await button("Skip tutorial").tap();
  await button("Settings").tap();
  const panel = page.locator(".wb-settings:visible");
  await panel.getByText("Cloud & privacy", { exact: true }).first().tap();
  await expect(panel.getByRole("switch")).not.toBeChecked();
  await expect(button("Detach panel")).toHaveCount(0);
  await expect(button("Enter fullscreen")).toHaveCount(0);
  await button("Close").first().tap();
  await expect(panel).toBeHidden();
  await button("Open example paper").tap();
  await expect(page.locator(".wb-reader-page canvas").first()).toBeVisible();
  await button("Export Forest ZIP").tap();
  const exported = await page.waitForFunction(() => sessionStorage.getItem("device-archive"));
  const archive = JSON.parse((await exported.jsonValue())!);
  expect(archive).toMatchObject({ binary: os !== "android", header: [80, 75, 3, 4] });
  expect(archive.length).toBeGreaterThan(1_000_000);

  await button("Ask about this document").tap();
  const draft = page.getByLabel("Question", { exact: true });
  await draft.tap();
  await draft.fill("What happens to the seedling?");
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(draft).toHaveValue("What happens to the seedling?");
  await button("Settings").tap();
  await expect(panel).toBeVisible();
  await expect(button("Detach panel")).toHaveCount(0);
  expect(context.pages()).toHaveLength(1);
  expect(errors).toEqual([]);
});
