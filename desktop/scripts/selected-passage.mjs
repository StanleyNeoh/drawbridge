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
  const box = page.getByRole("dialog",{name:"Selected passage"});
  await box.waitFor();
  return box;
}

export async function annotate(page, action, text = "", region) {
  const box = await openPassage(page,region);
  await box.getByRole("textbox",{name:"Note or question"}).fill(text);
  await box.getByRole("button",{name:action,exact:true}).click();
  await box.waitFor({state:"hidden"});
}
