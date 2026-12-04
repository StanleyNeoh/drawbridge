import assert from "node:assert/strict";

export async function openDesktopPanel(app, trigger, title) {
  const [page] = await Promise.all([app.waitForEvent("window", { timeout: 10000 }), trigger()]);
  const panel = page.getByRole("dialog", { name: title, exact: true });
  await panel.waitFor();
  assert.equal(page.url(), "about:blank");
  return { page, panel };
}

export async function closeDesktopPanel(panel) {
  const page = panel.page();
  const closed = page.waitForEvent("close");
  await panel.getByRole("button", { name: "Close", exact: true }).click().catch(error => {
    if (!page.isClosed()) throw error;
  });
  await closed;
}

async function contentBounds(app, page) {
  const handle = await app.browserWindow(page);
  try { return await handle.evaluate(window => window.getContentBounds()); }
  finally { await handle.dispose(); }
}

async function drag(page, handle, x, y) {
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(x, y);
  await page.mouse.up();
}

export async function checkDesktopPanelGeometry(app, page, panel, { dx = 35, dy = 20 } = {}) {
  const initial = await contentBounds(app, page);
  const heading = await panel.getByRole("heading").first().boundingBox();
  await drag(page, heading, heading.x + heading.width / 2 + dx, heading.y + heading.height / 2 + dy);
  const moved = await contentBounds(app, page);
  assert.ok(Math.sign(dx) * (moved.x - initial.x) > 20 && Math.sign(dy) * (moved.y - initial.y) > 10);
  assert.equal(moved.width, initial.width);
  assert.equal(moved.height, initial.height);
  const grip = await panel.locator(".wb-panel-resize").boundingBox();
  await drag(page, grip, grip.x - 40, grip.y - 35);
  const resized = await contentBounds(app, page);
  assert.ok(resized.width < moved.width - 25 && resized.height < moved.height - 25);
}

export async function dockDesktopPanel(app, main, page, panel, title, edge = "right") {
  const target = await main.locator(".wb-panel-layout:visible").boundingBox();
  const mainBounds = await contentBounds(app, main);
  const popup = await contentBounds(app, page);
  const heading = await panel.getByRole("heading").first().boundingBox();
  const docked = main.getByRole("dialog", { name: title, exact: true });
  const closed = page.waitForEvent("close");
  const x = edge === "left" ? 40 : target.width - 40;
  await drag(page, heading, mainBounds.x + target.x + x - popup.x,
    mainBounds.y + target.y + target.height / 2 - popup.y).catch(error => {
    // Docking can close the native window before Playwright acknowledges pointer-up.
    if (!page.isClosed()) throw error;
  });
  await docked.waitFor();
  await closed;
  assert.equal(await docked.getAttribute("data-edge"), edge);
  return docked;
}

export async function detachDockedPanel(app, main, panel, title) {
  const heading = await panel.getByRole("heading").first().boundingBox();
  return openDesktopPanel(app, () => drag(main, heading, -30, heading.y), title);
}
