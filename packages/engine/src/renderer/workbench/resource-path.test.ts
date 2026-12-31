import { expect, test } from "bun:test";
import { resourceHeading, resourcePathLabel } from "./resource-path";

test("Attached documents show readable ancestry and keep the document name in the title bar", () => {
  const path = "Biology/_Trees.pdf_childrens/_Field notes.md_childrens/Return visit.md";
  expect(resourcePathLabel(path)).toBe("Biology/Trees.pdf › Field notes.md › Return visit.md");
  expect(resourcePathLabel("_Trees.pdf_childrens/Field notes.md")).toBe("Trees.pdf › Field notes.md");
  expect(resourceHeading(path)).toBe("Return visit.md");
});

test("Ordinary file paths are preserved", () => {
  for (const path of ["Trees.pdf", "Field notes/Trees.pdf", "wood_labs_childrens/Trees.pdf", "field/_samples/Trees.pdf"]) {
    expect(resourcePathLabel(path)).toBe(path);
    expect(resourceHeading(path)).toBe(path);
  }
});
