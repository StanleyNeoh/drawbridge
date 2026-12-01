# /// script
# requires-python = ">=3.11"
# dependencies = ["reportlab==4.4.3"]
# ///
"""Rebuild the six original, fictional evaluation documents byte-for-byte."""

import json
import textwrap
from pathlib import Path

from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen import canvas


ROOT = Path(__file__).resolve().parent
WIDTH, HEIGHT = A4
for document in json.loads((ROOT / "fixtures.json").read_text(encoding="utf-8")):
    output = ROOT / "pdfs" / (document["id"] + ".pdf")
    output.parent.mkdir(exist_ok=True)
    pdf = canvas.Canvas(str(output), pagesize=A4, invariant=True, pageCompression=1)
    pdf.setTitle(document["title"])
    pdf.setAuthor("Drawbridge evaluation fixtures")
    for number, page in enumerate(document["pages"], 1):
        pdf.setFillColor(HexColor("#294a55"))
        pdf.setFont("Helvetica", 10)
        pdf.drawString(52, HEIGHT - 54, "Drawbridge  /  Fictional field survey")
        pdf.setFont("Helvetica-Bold", 20)
        pdf.drawString(52, HEIGHT - 96, document["title"])
        pdf.setStrokeColor(HexColor("#73949d"))
        pdf.line(52, HEIGHT - 112, WIDTH - 52, HEIGHT - 112)
        pdf.setFont("Helvetica-Bold", 14)
        pdf.drawString(52, HEIGHT - 152, page["heading"])
        pdf.setFillColor(HexColor("#202b30"))
        pdf.setFont("Helvetica", 12)
        y = HEIGHT - 191
        for span in page["spans"].values():
            for line in textwrap.wrap(span, width=71):
                pdf.drawString(52, y, line)
                y -= 18
            y -= 17
        pdf.setFont("Helvetica", 10)
        pdf.drawRightString(WIDTH - 52, 42, str(number))
        pdf.showPage()
    pdf.save()
