"""Regenerate the bundled reading guide with reportlab."""
from pathlib import Path
from reportlab.pdfgen.canvas import Canvas
from reportlab.lib.colors import HexColor
from reportlab.lib.utils import simpleSplit

pdf = Canvas(str(Path(__file__).with_name("Returning to a source.pdf")), pagesize=(612, 792), invariant=1)
pdf.setTitle("Returning to a source")
pdf.setAuthor("Drawbridge")


def line(text, y, font, size, color="#213442"):
    pdf.setFillColor(HexColor(color))
    pdf.setFont(font, size)
    pdf.drawString(62, y, text)


def body(text, y):
    for row in simpleSplit(text, "Times-Roman", 14, 480):
        line(row, y, "Times-Roman", 14)
        y -= 21


line("DRAWBRIDGE   /   READING METHODS", 720, "Helvetica-Bold", 10, "#27675f")
line("Returning to a source", 663, "Times-Bold", 34)
body("A short field guide to writing a note you can check later.", 625)
pdf.setStrokeColor(HexColor("#b6c7c3"))
pdf.line(62, 599, 550, 599)
line("Keep the source passage in view.", 556, "Times-Bold", 20)
body("Imagine reading a field notebook that says the east garden was watered just before rain. "
     "A week later, a note that says only “wet soil” leaves two possible explanations. Saving the "
     "sentence beside your question preserves the distinction.", 523)
line("Record the observation", 392, "Helvetica-Bold", 14, "#27675f")
body("Quote the few words that carry the claim. Add the page and write down what you saw. "
     "In this example, watering came first and rain followed. The notebook gives no measurement "
     "of either amount.", 359)
line("Leave yourself a question", 248, "Helvetica-Bold", 14, "#27675f")
body("What evidence would distinguish the two explanations? A soil reading taken between watering "
     "and rainfall would help. Keeping that question with the passage lets another reader see how "
     "you reached it.", 215)
pdf.line(62, 79, 550, 79)
line("Reading methods   /   Illustrative field notebook", 58, "Helvetica", 9, "#426961")
pdf.drawRightString(550, 58, "1")
pdf.save()
