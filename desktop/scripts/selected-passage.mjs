// Open the production overlay using the same pointer gesture as a reader.
export async function openPassage(page, region) {
  let point;
  if (region) {
    await region.scrollIntoViewIfNeeded();
    const r = await region.boundingBox();
    point = {x:r.x + r.width/2, y:r.y + r.height/2};
  } else {
    point = await page.evaluate(() => {
      const range = getSelection().getRangeAt(0);
      const start = range.startContainer;
      (start instanceof Element ? start : start.parentElement).scrollIntoView({block:"center",inline:"nearest"});
      const rect = [...range.getClientRects()].find(rect => rect.width && rect.height);
      return {x:rect.left + Math.min(rect.width/2,4), y:rect.top + rect.height/2};
    });
  }
  await page.mouse.click(point.x,point.y,{button:"right"});
  const menu = page.getByRole("menu",{name:"Selected passage"});
  await menu.waitFor();
  return menu;
}

export async function annotate(page, action, text = "", region) {
  const menu = await openPassage(page,region);
  await menu.getByRole("menuitem", { name: action, exact: true }).click();
  const box = page.getByRole("dialog", { name: "Selected passage" });
  await box.getByRole("textbox",{name:"Markdown content or question"}).fill(text);
  await box.getByRole("button",{name:action,exact:true}).click();
  await box.waitFor({state:"hidden"});
}

// The mixed-scan fixture's second page has a chart and an equation in a single image.
export async function selectScannedChart(page, reader) {
  await reader.locator("input[max]").waitFor();
  const jump = reader.getByRole("spinbutton", { name: "Page number" });
  await jump.fill("2");
  await jump.press("Enter");
  const imagePage = reader.getByText(/This page has no selectable text/);
  await imagePage.waitFor();
  await reader.getByLabel("Zoom", { exact: true }).selectOption("0.5");
  await imagePage.waitFor();
  await reader.getByRole("button", { name: "Select region", exact: true }).click();
  const rect = await reader.locator('[data-pdf-page="2"]').boundingBox();
  await page.mouse.move(rect.x + 36, rect.y + 141);
  await page.mouse.down();
  await page.mouse.move(rect.x + 270, rect.y + 258);
  await page.mouse.up();
  await reader.getByText("Image region selected.", { exact: true }).waitFor();
  return reader.locator(".wb-active-mark").first();
}
