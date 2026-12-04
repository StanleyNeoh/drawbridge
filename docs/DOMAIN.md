# Forest Nodes

This document describes the agreed product behavior for Forest Nodes, Anchors, and Conversation tools. See the [glossary](../GLOSSARY.md) for the shared terminology.

## Opening a Forest

Opening a folder in Drawbridge opens it as a **Forest**. The folder can contain ordinary files and subfolders. Eligible PDFs, Markdown files, and images are available as Forest Nodes as soon as the Forest opens, even before the user opens them or creates branches from them.

The Forest's `.meta` directory holds Drawbridge's records. A file-backed node keeps its content in its file. Drawbridge can create its metadata record when it first needs to save information about that node. A Conversation is a Forest Node with its own content and relationships. Its Turns live in its Drawbridge record.

| Forest Node kind | Content |
| --- | --- |
| PDF Document | The pages of a PDF |
| Markdown Document | Markdown text |
| Image | An image, such as a photograph, diagram, or saved crop |
| Conversation | The sequence of Turns between the user and the model |

## Parents, branches, and Anchors

Every Forest Node has content and an optional **Parent**. A **Root Node** has no Parent. A **Branch Node** has one immediate Parent and can itself be the Parent of another branch. The connection between a Parent and its Branch Node is a **Reference**.

An **Anchored Branch Node** has an **Anchor** that selects part or all of its Parent. A **Text Anchor** selects a substring. An **Image Anchor** selects a rectangular region. An **Unanchored Branch Node** has no Anchor and refers to its Parent as a whole. A selection that spans the whole Parent can still be an Anchor.

When a user clicks a location that matches multiple Anchors, Drawbridge opens a chooser. It shows each matching Branch Node by title and type. Selecting an available entry opens that node. For example, a Conversation about a diagram and an OCR document can both be accessible from the same part of the image.

## Anchor Context

**Anchor Context** is the content from a Conversation's immediate Parent that Drawbridge supplies to the model. The Anchor establishes the focus. The Anchor Context provides the surrounding material and can cover the whole Parent. The Parent's kind determines what Drawbridge sends.

- For a Text Anchor, Drawbridge wraps the focused text in `<focus>…</focus>` in the supplied context.
- For an Image Anchor, Drawbridge draws a red rectangle around the selected region on the image supplied to the model. The source image or PDF stays intact.
- For an unanchored branch, there is no selection marker. The Parent supplies the context as a whole, subject to the creation cutoff for a Conversation Parent.
- A Root Conversation has no Parent and therefore no Anchor Context.

## Markdown links and redirects

When the user creates an anchored branch from a Markdown Document, Drawbridge replaces the selected text in the Parent with `[[redirect path|original text]]`. Preview displays the original text as the link label. Following the link opens the destination or offers a choice of destinations.

Legacy quote-based Markdown Anchors are deprecated. Markdown Anchors use redirect links.

Each link points to a file in `.meta/redirects/`. The file contains an array of paths relative to the Forest root. For example, a redirect to two Conversations can contain:

```json
[
  ".meta/conversation/6c16840e-a40c-4774-b2f2-4493a1abb56b.json",
  ".meta/conversation/f440bacf-d2e0-4078-b205-e8e7598b20cf.json"
]
```

Opening a Forest Node's metadata record in Drawbridge opens the corresponding node. A redirect to a Conversation targets `.meta/conversation/<id>.json`. When Drawbridge opens a Forest with records in the older `.meta/chat/` directory, it migrates them to `.meta/conversation/` and preserves Conversation IDs and relationships.

Drawbridge checks each redirect destination for availability. A single available destination opens directly. Multiple destinations open the chooser, including any unavailable entries. A missing destination stays recorded and is shown as unavailable even when it is the only entry.

Several branches from the same text share one link and redirect file. If a new selection partially overlaps an existing link, Drawbridge proposes one link covering both selections. For example, a branch from “revenue grew” and a new selection of “grew 10%” would share “revenue grew 10%” after the user approves the larger span. Both destinations then appear in the redirect.

When sending the whole Markdown document as Anchor Context, Drawbridge substitutes each anchor link's visible label for its link syntax. The current branch's label receives the `<focus>` tags. Changing the label changes the focused text. Deleting the link makes the Anchor location unavailable while preserving the Branch Node and its Parent. Later requests still receive the whole updated document, without a focus marker for the missing location.

## Conversation behavior by Parent

| Parent | Allowed Anchor | Anchor Context | Additional tool |
| --- | --- | --- | --- |
| PDF Document | Text or rectangular region | A page window around the Anchor, or the whole PDF | `request_anchor_context` |
| Markdown Document | Text, represented by a Markdown anchor link | The whole Markdown document | `edit_inline` |
| Image | Rectangular region | The whole image | `ocr_to_markdown` |
| Conversation | Text within a message | The selected message or history through it for an anchored branch. History through the latest completed Turn at creation for an unanchored branch. | None |

### PDF Document

The PDF Forest Node's settings page is where the user sets and saves its Anchor Context. An anchored Conversation uses the whole PDF or a relative page window. Every page window is saved on the PDF as offsets from the Anchor page, as numbers of pages before and after it. For example, with two pages before and one page after an Anchor on page 10, the initial context covers pages 8 through 11. Legacy absolute page ranges are ignored. The context always includes the Anchor when one exists. An unanchored Conversation receives the whole PDF.

`request_anchor_context` lets the model request a different page window and resends the same user Turn with that context, including the Anchor when present. The requested window applies to that Turn. The next Turn starts from the PDF's saved settings.

### Markdown Document

The model receives the whole Markdown Document, with focus resolved through the anchor link when available. `edit_inline` proposes changes to the Parent Markdown file for the user to review. Once the user accepts an edit, the next model request uses the updated whole document and resolves focus against its current links and labels.

### Image

The model receives the whole Image. An anchored Conversation supplies a copy with a red rectangle marking the selected region. `ocr_to_markdown` runs OCR on part or all of the Parent Image and saves the result as a Markdown Branch Node under that Image. Partial OCR creates a branch anchored to the recognized region. Whole-image OCR creates an unanchored branch.

### Conversation

An anchored Conversation branch selects text in a message of its Parent. Depending on the context setting, the model receives either that message or the Parent's history up through that message. The selection is marked in the supplied text.

An unanchored Conversation branch continues from the Parent's latest completed Turn at the moment the branch is created. For example, if Turn 5 has completed and Turn 6 is still generating, the new branch continues from Turn 5 even after Turn 6 completes. It records its own subsequent Turns.

## Tools available to every Conversation

`create_markdown_file` is available to every Conversation, including a Root Conversation. It creates a named, unanchored Markdown Branch Node under the Conversation that called it and fills it with model-generated content. This also applies when the calling Conversation is itself attached to a Markdown Document. The tool replaces `create_cheatsheet` and can create a Cheat Sheet or any other Markdown content.

Web search is handled by the model API. Drawbridge supplies no separate `web_search` Conversation tool.
