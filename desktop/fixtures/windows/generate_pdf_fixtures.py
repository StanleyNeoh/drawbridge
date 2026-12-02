"""Build the synthetic, redistributable PDFs for DB-004."""

from io import BytesIO
from pathlib import Path

import pymupdf
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import letter
from reportlab.lib.utils import ImageReader, simpleSplit
from reportlab.pdfgen.canvas import Canvas


ROOT = Path(__file__).resolve().parent
PAPERS = ROOT / "forest" / "papers"
WIDTH, HEIGHT = letter
INK = HexColor("#1f2e40")
MUTED = HexColor("#4f6074")
LINE = HexColor("#aab9cb")
QUOTE = "Keep the source passage in view."


def begin_pdf(destination, title):
    pdf = Canvas(destination, pagesize=letter, invariant=1, pageCompression=1)
    pdf.setTitle(title)
    pdf.setAuthor("Drawbridge fixture authors")
    pdf.setSubject("Synthetic Drawbridge verification fixture")
    return pdf


def line(pdf, text, x, y, size=10, weight="Helvetica", color=INK):
    pdf.setFont(weight, size)
    pdf.setFillColor(color)
    pdf.drawString(x, y, text)


def paragraph(pdf, text, x, y, width, size=9.5, leading=14):
    for entry in simpleSplit(text, "Helvetica", size, width):
        line(pdf, entry, x, y, size)
        y -= leading
    return y


def heading(pdf, label, title, description):
    line(pdf, label, 48, 737, 10, "Helvetica-Bold", MUTED)
    line(pdf, title, 48, 704, 28, "Helvetica-Bold")
    line(pdf, description, 48, 682, 11, color=MUTED)
    pdf.setStrokeColor(LINE)
    pdf.line(48, 664, WIDTH - 48, 664)


def footer(pdf, page):
    pdf.setStrokeColor(LINE)
    pdf.line(48, 57, WIDTH - 48, 57)
    line(pdf, "Drawbridge / Synthetic research fixture", 48, 39, 9, color=MUTED)
    line(pdf, str(page), WIDTH - 55, 39, 9, "Helvetica-Bold", MUTED)


def study_column(pdf, x, title, lead, before, after, sections):
    column_width = 244
    line(pdf, title, x, 635, 13, "Helvetica-Bold")
    y = paragraph(pdf, lead, x, 613, column_width)
    if y < 515:
        raise ValueError(f"Lead for {title} overlaps the selection section")

    line(pdf, before, x, 506)
    line(pdf, QUOTE, x, 490, 10, "Helvetica-Bold")
    line(pdf, after, x, 474)

    y = 443
    for subtitle, content in sections:
        line(pdf, subtitle, x, y, 11, "Helvetica-Bold")
        y = paragraph(pdf, content, x, y - 18, column_width) - 15
    if y < 105:
        raise ValueError(f"Body for {title} overlaps the footer")


def write_two_columns(destination, replacement=False):
    title = "Measuring reading drift"
    pdf = begin_pdf(str(destination), title)
    label = "METHODS / REPLACEMENT EDITION" if replacement else "METHODS / READING RESEARCH"
    session_count = "Twelve" if replacement else "Eight"
    heading(pdf, label, title, "A controlled return-to-source exercise with two conditions")

    study_column(
        pdf, 48, "Baseline",
        f"{session_count} sessions began from the same saved conversation. Each reader opened the "
        "source from a file tree and located the initiating paragraph with the page index. "
        "The facilitator recorded elapsed time, the number of navigation steps, and whether "
        "the first visible match was the intended passage.",
        "The baseline instruction follows.",
        "Record window width before the attempt.",
        [
            ("Procedure", "Open the workspace, wait for the saved thread to appear, and start the "
             "timer on the first keystroke. Ask the reader to reach the passage that generated "
             "the opening question. Pause the clock when the beginning and end of the intended "
             "selection are both visible."),
            ("Recorded events", "Keep the source path, page index, column, and nearby words. Log "
             "each search and every failed jump. The repeated instruction appears in both columns, "
             "so count a jump to the wrong column as a failure even when its words match."),
            ("Interpretation", "A short return time can obscure a wrong target. Compare elapsed "
             "time only between successful attempts. Record assisted attempts separately and "
             "include the help that the reader needed."),
        ],
    )
    study_column(
        pdf, 320, "Follow-up",
        "Readers returned to the same conversation after the workspace closed. The facilitator "
        "moved the forest into a different folder before reopening it. Each reader used the saved "
        "source link and checked the passage against the initiating excerpt. The PDF contents were "
        "held constant during this condition.",
        "The follow-up instruction follows.",
        "Record display scale after the attempt.",
        [
            ("Procedure", "Open the conversation and start the timer when the editor becomes "
             "available. Use the saved link, check the page and column, and stop the timer when "
             "the highlighted selection is visible. Return to the conversation and confirm that "
             "the original question is still available."),
            ("Recorded events", "Save the viewport width and display scale with each attempt. "
             "Check whether the reader could inspect the conversation and the source together. "
             "Check the same link again after restoring the previous window layout."),
            ("Interpretation", "A preserved passage survives a change of path and zoom. If the "
             "source bytes change, keep the excerpt and report that the saved selection is "
             "unavailable. Record more than one possible match as ambiguous."),
        ],
    )

    pdf.setStrokeColor(LINE)
    pdf.line(306, 655, 306, 132)
    line(pdf, "Return time is recorded in seconds. The results are synthetic.", 48, 88, 10, color=MUTED)
    footer(pdf, 1)
    pdf.save()


def write_scanned_attachment(pdf):
    heading(pdf, "ATTACHMENT / SESSION LOG", "Return-time worksheet", "Exercise record for 4 trial sessions")
    paragraph(pdf, "The chart records the elapsed time before the original passage was visible. "
              "Use these records to check the median calculation.", 48, 632, 485, 11, 16)

    pdf.setStrokeColor(LINE)
    pdf.rect(72, 275, 468, 235, stroke=1, fill=0)
    line(pdf, "Return time by session", 92, 482, 16, "Helvetica-Bold")
    chart_origin = 195
    for index, seconds in enumerate([18, 20, 22, 28]):
        y = 449 - index * 28
        line(pdf, f"Session {index + 1}", 92, y, 11)
        pdf.setFillColor(HexColor("#62758d"))
        pdf.rect(chart_origin, y - 1, seconds * 9, 12, stroke=0, fill=1)
        line(pdf, f"{seconds} s", chart_origin + seconds * 9 + 8, y, 10)
    line(pdf, "Median = (20 s + 22 s) / 2 = 21 s", 92, 307, 13, "Helvetica-Bold")
    paragraph(pdf, "Display scaling and viewport width were recorded alongside each trial. "
              "In this worksheet, the region above contains the evidence for the reported median.",
              48, 239, 483, 11, 16)
    footer(pdf, 2)


def write_mixed_scan(destination):
    attachment = BytesIO()
    raster_source = begin_pdf(attachment, "Return-time worksheet")
    write_scanned_attachment(raster_source)
    raster_source.save()
    with pymupdf.open(stream=attachment.getvalue(), filetype="pdf") as raster_document:
        image = raster_document[0].get_pixmap(matrix=pymupdf.Matrix(2, 2), colorspace=pymupdf.csGRAY)

    pdf = begin_pdf(str(destination), "Reading drift session record")
    heading(pdf, "SESSION RECORD", "Reading drift session record", "A selectable report and an image-only attachment")
    line(pdf, "Summary", 48, 630, 14, "Helvetica-Bold")
    paragraph(pdf, "The median return time was 21 seconds. The four observations behind this "
              "reported value are recorded in the scanned worksheet on the next page.",
              48, 599, 480, 12, 18)
    paragraph(pdf, "Verify the title and the summary with ordinary text selection. Open page 2 "
              "and draw a region around the chart and median equation to save it as evidence.",
              48, 530, 480, 11, 17)
    footer(pdf, 1)
    pdf.showPage()
    pdf.drawImage(ImageReader(BytesIO(image.tobytes("png"))), 0, 0, WIDTH, HEIGHT)
    pdf.save()


def main():
    PAPERS.mkdir(parents=True, exist_ok=True)
    (ROOT / "faults").mkdir(exist_ok=True)
    write_two_columns(PAPERS / "two-columns.pdf")
    write_mixed_scan(PAPERS / "mixed-scan.pdf")
    write_two_columns(ROOT / "faults" / "two-columns.replacement.pdf", replacement=True)


if __name__ == "__main__":
    main()
