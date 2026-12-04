import assert from "node:assert/strict";

export const panelGroup = panel => panel.locator("xpath=ancestor::*[contains(concat(' ', normalize-space(@class), ' '), ' dv-groupview ')][1]");
const control = (panel, name) => panelGroup(panel).getByRole("button", { name, exact: true });
export const explorerPanel = page => page.getByRole("complementary", { name: "Explorer", exact: true });
const namedPanel = (page, title) => title === "File Explorer" ? explorerPanel(page) : page.getByRole("tabpanel", { name: title, exact: true });

export async function openDockedPanel(page, trigger, title) {
  await trigger();
  const panel = namedPanel(page, title);
  await panel.waitFor();
  await panelGroup(panel).getByRole("tab", { name: title, exact: true }).waitFor();
  return { page, panel };
}

export async function closeDockedPanel(panel) {
  const id = await panel.getAttribute("id");
  await panel.locator(".wb-tool-panel").press("Escape");
  await panel.page().locator(`[id="${id}"]`).waitFor({ state: "detached" });
}

export async function openDesktopPanel(app, trigger, title) {
  const [page] = await Promise.all([app.waitForEvent("window", { timeout: 10000 }), trigger()]);
  await page.waitForURL("drawbridge://app/popout.html");
  const panel = namedPanel(page, title);
  await panel.waitFor();
  await panelGroup(panel).getByRole("tab", { name: title, exact: true }).waitFor();
  return { page, panel };
}

export async function closeDesktopPanel(panel) {
  const page = panel.page();
  await Promise.all([page.waitForEvent("close"), control(panel, "Close").click()]);
}

export async function checkDesktopPanelGeometry(app, page, panel, { dx = 35, dy = 20 } = {}) {
  const native = await app.browserWindow(page);
  const before = await panelGroup(panel).boundingBox();
  try {
    const bounds = await native.evaluate(window => window.getContentBounds());
    const updated = { x: bounds.x + dx, y: bounds.y + dy, width: bounds.width - 40, height: bounds.height - 35 };
    await native.evaluate((window, bounds) => window.setContentBounds(bounds), updated);
    const actual = await native.evaluate(window => window.getContentBounds());
    for (const axis of Object.keys(updated)) assert.ok(Math.abs(actual[axis] - updated[axis]) <= 1,
      `Native panel ${axis} was ${actual[axis]}, expected ${updated[axis]} within one pixel`);
    await panelGroup(panel).evaluate((group, expected) => new Promise((resolve, reject) => {
      const deadline = performance.now() + 3000;
      function check() {
        const bounds = group.getBoundingClientRect();
        if (Math.abs(bounds.width - expected.width) < 2 && Math.abs(bounds.height - expected.height) < 2) resolve();
        else if (performance.now() >= deadline) reject(new Error("Dockview did not follow the window size."));
        else requestAnimationFrame(check);
      }
      check();
    }), { width: before.width - 40, height: before.height - 35 });
  } finally { await native.dispose(); }
}

export async function dockDesktopPanel(_app, main, page, panel, title) {
  await Promise.all([page.waitForEvent("close"), control(panel, "Dock panel").click()]);
  const docked = namedPanel(main, title);
  await docked.waitFor();
  return docked;
}

export async function detachDockedPanel(app, _main, panel, title) {
  return openDesktopPanel(app, () => control(panel, "Detach panel").click(), title);
}
