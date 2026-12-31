import { expect, type Page } from "@playwright/test";

export async function explainSamplePassage(page: Page, quote: string) {
  // PDF.js can expose text while it is still painting the canvas. The sample's
  // saved Anchor appears once the reader can handle passage selections.
  await expect(page.locator(".wb-reader-mark").first()).toBeVisible();
  const passage = page.locator(".wb-text-layer span").filter({ hasText: quote }).first();
  const point = await passage.evaluate((el, quote) => {
    const range = document.createRange();
    const start = el.textContent!.indexOf(quote);
    range.setStart(el.firstChild!, start);
    range.setEnd(el.firstChild!, start + quote.length);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    const rect = range.getBoundingClientRect();
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  }, quote);
  await page.mouse.click(point.x, point.y, { button: "right" });
  await page.getByRole("menuitem", { name: "Explain this" }).click();
}
