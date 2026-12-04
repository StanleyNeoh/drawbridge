# Drawbridge

Drawbridge organizes source material and the research tied to it in a local workspace.

## Language

**Forest**:
A portable research workspace containing **Forest Nodes** and the relationships between them.

**Forest Node**:
A **Conversation**, **Markdown Document**, **PDF Document**, or **Image** in a **Forest**. Each is either a **Root Node** or a **Branch Node**.
_Avoid_: Resource

**Conversation**:
A **Forest Node** that holds a sequence of **Turns** between the user and the model. Its **Parent** and **Anchor** are fixed at creation, including when either is absent.

**Markdown Document**:
A **Forest Node** whose content is written in Markdown.
_Avoid_: Note

**PDF Document**:
A **Forest Node** whose content consists of the pages of a PDF.

**Image**:
A **Forest Node** whose content is a standalone image, such as a photograph, diagram, or saved crop.

**Cheat Sheet**:
A concise reference or summary written as the content of a **Markdown Document**.

**Root Node**:
A **Forest Node** with no **Parent**.

**Library Title**:
The display name of an entry in the library. It can differ from the title of the **Forest Node** the entry represents.
_Avoid_: Tree title

**Branch Node**:
A **Forest Node** with a **Parent**. It can itself be the **Parent** of another **Branch Node**.

**Parent**:
The **Forest Node** to which a **Branch Node** is directly connected.

**Reference**:
The connection from a **Parent** to a **Branch Node**. A **Markdown Document**, **PDF Document**, or **Image** can gain a **Reference**, change its **Parent**, or remove its **Reference** to become a **Root Node**.

**Anchor**:
The location in a **Parent** where a **Reference** starts, such as a selected passage, region, or message. A **Markdown Document**, **PDF Document**, or **Image** can add, move, or remove its **Anchor**.

**Anchored Reference**:
A **Reference** with an **Anchor** in its **Parent**.

**Unanchored Reference**:
A **Reference** that connects its **Branch Node** to its **Parent** as a whole.

**Source Context**:
The material provided to the model in a conversation. A conversation's default **Source Context** comes from its immediate **Parent** and can include its full content, a selected region, or another subset of its content.

**Evidence**:
Material identified as potential support for an answer, whether or not the answer cites it.

**Citation**:
A reference in an answer to one or more pieces of **Evidence** supporting a claim.

**Attempt**:
One run to answer a question. Retrying the question starts a new **Attempt**.

**Turn**:
The part of a conversation that contains one question and its **Attempts**.
