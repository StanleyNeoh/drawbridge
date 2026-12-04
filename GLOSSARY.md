# Drawbridge

Drawbridge organizes source material and the research tied to it in a local workspace.

## Language

**Provider**:
A service Drawbridge interacts with to access **Models** or related capabilities, such as file storage and web research.

**Model**:
A named capability offered by a **Provider** that processes input to produce output.

**Forest**:
A folder opened in Drawbridge as a portable workspace containing **Forest Nodes** and the relationships between them.

**Forest Node**:
A **Conversation**, **Markdown Document**, **PDF Document**, or **Image** in a **Forest**. Each is either a **Root Node** or a **Branch Node**.
_Avoid_: Resource

**Conversation**:
A **Forest Node** that holds a sequence of **Turns** between the user and the model. Its **Parent** and whether it starts with an **Anchor** are set at creation.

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

**Anchored Branch Node**:
A **Branch Node** with an **Anchor** in its **Parent**.

**Unanchored Branch Node**:
A **Branch Node** with no **Anchor** that refers to its **Parent** as a whole.

**Parent**:
The **Forest Node** to which a **Branch Node** is directly connected.

**Reference**:
The connection from a **Parent** to a **Branch Node**. A **Markdown Document**, **PDF Document**, or **Image** can gain a **Reference**, change its **Parent**, or remove its **Reference** to become a **Root Node**.

**Anchor**:
A selection of part or all of a **Parent** that identifies the focus of a **Branch Node**. A **Markdown Document**, **PDF Document**, or **Image** can add, move, or remove its **Anchor**.

**Text Anchor**:
An **Anchor** that selects a substring of its **Parent**'s text.

**Image Anchor**:
An **Anchor** that selects a rectangular region of its **Parent**.

**Anchored Reference**:
A **Reference** with an **Anchor** in its **Parent**.

**Unanchored Reference**:
A **Reference** that connects its **Branch Node** to its **Parent** as a whole.

**Anchor Context**:
The part or whole of a **Conversation**'s immediate **Parent** supplied to the model, typically including the **Anchor** and its surroundings.
_Avoid_: Source Context

**Evidence**:
Material identified as potential support for an answer, whether or not the answer cites it.

**Citation**:
A reference in an answer to one or more pieces of **Evidence** supporting a claim.

**Attempt**:
One run to answer a question. Retrying the question starts a new **Attempt**.

**Turn**:
The part of a conversation that contains one question and its **Attempts**.
