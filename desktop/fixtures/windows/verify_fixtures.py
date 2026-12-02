"""Check the fixture bytes, page contents, and anchor positions without altering them."""

from argparse import ArgumentParser
from hashlib import sha256
import json
from pathlib import Path

import pymupdf


ROOT = Path(__file__).resolve().parent


def verify_selections(page, page_text, selections):
    for selection in selections:
        excerpt = selection["excerpt"]
        expected = selection["occurrences"]
        actual = page.search_for(excerpt)
        assert len(actual) == len(expected), f"Wrong occurrence count for {excerpt!r}"
        for bounds, occurrence in zip(actual, expected):
            selection_id = occurrence["id"]
            assert all(abs(a - b) <= 0.01 for a, b in zip(bounds, occurrence["bounds"])), selection_id
            if "before" in occurrence:
                context = "\n".join([occurrence["before"], excerpt, occurrence["after"]])
                assert context in page_text, f"Missing context for {selection_id}"


def verify_pdf(fixture, require_paper):
    path = ROOT / fixture["path"]
    if "source" in fixture and not path.is_file() and not require_paper:
        print(f"SKIP {path.name} (see the public paper download in README.md)")
        return

    assert sha256(path.read_bytes()).hexdigest() == fixture["sha256"], f"Wrong SHA-256 for {path.name}"
    with pymupdf.open(path) as document:
        assert len(document) == fixture["pageCount"], f"Wrong page count for {path.name}"
        for page_case in fixture["pages"]:
            page = document[page_case["page"] - 1]
            page_text = page.get_text()
            images = page.get_images()
            assert len(images) == page_case["imageCount"], f"Wrong image count for {path.name} p{page.number + 1}"
            verify_selections(page, page_text, page_case.get("selections", []))

            if "region" in page_case:
                region = page_case["region"]
                bounds = pymupdf.Rect(region["bounds"])
                assert not page_text.strip(), "The scanned page unexpectedly contains selectable text"
                assert any(rect.contains(bounds) for rect in page.get_image_rects(images[0])), region["id"]
                normalized = [bounds.x0 / page.rect.width, bounds.y0 / page.rect.height,
                              bounds.x1 / page.rect.width, bounds.y1 / page.rect.height]
                assert all(abs(a - b) <= 1e-6 for a, b in zip(normalized, region["normalizedBounds"]))
    print(f"PASS {fixture['path']}")


def verify_markdown(fixture):
    markdown = (ROOT / fixture["path"]).read_text(encoding="utf-8")
    excerpt = fixture["repeatedExcerpt"]
    assert markdown.count(excerpt) == len(fixture["occurrences"])
    for occurrence in fixture["occurrences"]:
        start = occurrence["column"] - 1
        line = markdown.splitlines()[occurrence["line"] - 1]
        assert line[start:start + len(excerpt)] == excerpt, occurrence["id"]
    assert markdown.count("\n$$\n") == 2, "Missing display math delimiters"

    stale = fixture["staleEdit"]
    assert markdown.count(stale["baseText"]) == 1
    assert markdown.count(stale["independentBaseText"]) == 1
    assert stale["proposedText"] not in markdown and stale["manualText"] not in markdown
    print(f"PASS {fixture['path']}")


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--require-paper", action="store_true")
    args = parser.parse_args()
    fixtures = json.loads((ROOT / "expected.json").read_text(encoding="utf-8"))
    for fixture in fixtures["pdfs"]:
        verify_pdf(fixture, args.require_paper)
    verify_markdown(fixtures["markdown"])


if __name__ == "__main__":
    main()
