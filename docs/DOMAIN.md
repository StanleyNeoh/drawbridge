# Forest Nodes

This document describes the agreed product behavior for Forest Nodes, Anchors, and Conversation tools. See the [glossary](../GLOSSARY.md) for the shared terminology.

## Opening a Forest

Opening a folder in Drawbridge opens it as a **Forest**. The folder can contain ordinary files and subfolders. Eligible PDFs, Markdown files, and images are available as Forest Nodes as soon as the Forest opens, even before the user opens them or creates branches from them.

The Forest's `.meta` directory holds Drawbridge's records. A **File Node** keeps its content in its file. Drawbridge can create its metadata record when it first needs to save information about that node. A Conversation is a **Virtual Node** with its own content and relationships. Its Turns live in its Drawbridge record.

| Forest Node kind | Content |
| --- | --- |
| PDF Document | The pages of a PDF |
| Markdown Document | Markdown text |
| Image | An image, such as a photograph, diagram, or saved crop |
| Conversation | The sequence of Turns between the user and the model |

## Parents, branches, and Anchors

Every Forest Node has content and an optional **Parent**. A **Root Node** has no Parent. A **Branch Node** has one immediate Parent and can itself be the Parent of another branch. The connection between a Parent and its Branch Node is a **Reference**.

An **Anchored Branch Node** has an **Anchor** in its Parent. An **Anchor Tag** marks a position in a Markdown Document. A **Text Anchor** selects a substring. An **Image Anchor** selects a rectangular region. An **Unanchored Branch Node** has no Anchor and refers to its Parent as a whole. A selection that spans the whole Parent can still be an Anchor.

When a user clicks a location in a PDF, Image or Conversation that matches multiple Anchors, Drawbridge opens a chooser. It shows each matching Branch Node by title and type. Selecting an available entry opens that node. For example, a Conversation about a diagram and an OCR document can both be accessible from the same part of the image.

## Anchor Context

**Anchor Context** comes only from a Conversation's immediate Parent. The Anchor establishes the focus. The Parent's kind determines what Drawbridge sends.

- For a Text Anchor, Drawbridge supplies a separate `focus` range in UTF-16 code units alongside the original text.
- For an Image Anchor, Drawbridge draws a red rectangle around the selected region on the image supplied to the model. The source image or PDF stays intact.
- For an unanchored branch, there is no selection marker. The Parent supplies the context as a whole, subject to the creation cutoff for a Conversation Parent.
- A Root Conversation has no Parent and therefore no Anchor Context.
- A Document supplies Anchor Context only to its direct Conversation branches, subject to the saved source settings, availability, and research exclusions. The tools for a document type depend on the Conversation's immediate Parent.

## Markdown links and redirects

When a Markdown Document is the Parent, Drawbridge inserts a clickable **Anchor Tag** (⚓) at the cursor. Branch actions require an empty selection in Edit mode. In Preview, users can follow existing tags.

For a **File Node** (Markdown Document, PDF Document, or Image), Drawbridge writes a standard Markdown link relative to the Parent, such as `[⚓](../Notes/Field%20notes.md)`. Other Markdown viewers, including Obsidian, can follow the link directly. A hidden HTML comment identifies the tag so Drawbridge can maintain it independently of ordinary links.

For a **Virtual Node** (a Conversation), the standard Markdown link points to a redirect, for example `[⚓](../.meta/redirects/386a3349-54b7-4400-8e30-aa6f5141ac8e.json)` from a document one folder below the Forest root. Drawbridge opens the Conversation. Other viewers follow the link to the JSON file. Each redirect contains one Forest-relative destination.

```json
[
  ".meta/conversation/6c16840e-a40c-4774-b2f2-4493a1abb56b.json"
]
```

Opening a Forest Node's metadata record in Drawbridge opens the corresponding node. A redirect to a Conversation targets `.meta/conversation/<id>.json`. When Drawbridge opens a Forest with records in the older `.meta/chat/` directory, it migrates them to `.meta/conversation/` and preserves Conversation IDs and relationships.

If the Conversation is missing or the redirect contains multiple destinations, Drawbridge reports that the linked Conversation is unavailable.

Each new branch has its own tag. Tags can sit side by side. Moving or deleting one leaves the other tags and surrounding text intact. Drawbridge no longer recognizes Wikilinks or quoted passages as Markdown Anchors. It leaves existing source files unchanged on open.

Deleting the tag makes the Anchor location unavailable while preserving the Branch Node and its Parent. Later requests still receive the whole updated document, without a focus marker for the missing location.

## Conversation behavior by Parent

| Parent | Allowed Anchor | Anchor Context | Additional tool |
| --- | --- | --- | --- |
| PDF Document | Text or rectangular region | A page window around the Anchor, or the whole PDF | `request_anchor_context` |
| Markdown Document | Anchor Tag at a position | The whole Markdown document | `edit_inline` |
| Image | Rectangular region | The whole image | `ocr_to_markdown` |
| Conversation | Text within a message | The selected message or history through it for an anchored branch. History through the latest completed Turn at creation for an unanchored branch. | None |

### PDF Document

The PDF Forest Node's settings page is where the user sets and saves its Anchor Context. An anchored Conversation uses the whole PDF or a relative page window. Every page window is saved on the PDF as offsets from the Anchor page, as numbers of pages before and after it. For example, with two pages before and one page after an Anchor on page 10, the initial context covers pages 8 through 11. Legacy absolute page ranges are ignored. The context always includes the Anchor when one exists. An unanchored Conversation receives the whole PDF.

`request_anchor_context` lets the model request a different page window and resends the same user Turn with that context, including the Anchor when present. The requested window applies to that Turn. The next Turn starts from the PDF's saved settings.

### Markdown Document

The model receives the whole Markdown Document with Anchor Tags omitted. A `focus` range with equal `from` and `to` offsets marks the cursor position. `edit_inline` proposes changes to the Parent Markdown file for review.

### Image

The model receives the whole Image. An anchored Conversation supplies a copy with a red rectangle marking the selected region. `ocr_to_markdown` runs OCR on part or all of the Parent Image and saves the result as a Markdown Branch Node under that Image. Partial OCR creates a branch anchored to the recognized region. Whole-image OCR creates an unanchored branch.

### Conversation

Drawbridge sends the Parent's eligible messages followed by the current Conversation's own history through the new question. For example, in `PDF → Conversation A → Conversation B → Conversation C`, a question in C includes context from B and C only. Drawbridge leaves out A's messages and attachments and the PDF's Evidence.

An anchored Conversation Branch selects text in a message of its Parent. **Chat history** includes the Parent's messages through the selected message. **Selected message** includes just the Parent message that contains the Anchor. Drawbridge marks the selection that started the current Branch in the supplied Conversation history.

An unanchored Conversation Branch records its cutoff at the Parent's latest completed Turn when the Branch is created. For example, if Turn 5 has completed and Turn 6 is still generating, the new Branch continues from Turn 5 even after Turn 6 completes. If no Turn has completed, Drawbridge records an empty cutoff. Send and Retry require a recorded cutoff.

## Tools available to every Conversation

`create_markdown_file` is available to every Conversation, including a Root Conversation. It creates a named, unanchored Markdown Branch Node under the Conversation that called it and fills it with model-generated content. This also applies when the calling Conversation is itself attached to a Markdown Document. The tool replaces `create_cheatsheet` and can create a Cheat Sheet or any other Markdown content.

For supported models, the Provider handles hosted web research. **Ask** requires permission for each new question. **Automatic** allows the Provider to decide when to use the web. A Tree can override this setting unless the Forest is set to **Off**, which disables hosted web research for every Conversation. Permission for a single question does not carry over to retries. The separate web research panel still requires an explicit action.
