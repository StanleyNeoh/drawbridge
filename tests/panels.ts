import type { Page } from "@playwright/test";

export async function dock(child: Page) {
  const closed = child.waitForEvent("close");
  // Docking disposes the child in the button handler. The browser can
  // report that disposal to Playwright before mouseup returns.
  await child.getByRole("button", { name: "Dock panel", exact: true }).click().catch(error => {
    if (!child.isClosed()) throw error;
  });
  await closed;
}
