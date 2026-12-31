# Drawbridge

Drawbridge organizes source material and the research tied to it in a Forest.

## Language

**Provider**:
A service Drawbridge interacts with to access **Models** or related capabilities, such as file storage and web research.

**Provider Store**:
The files stored with a **Provider** and available to the user in Drawbridge. A Conversation attachment refers to a file from the Provider Store.

**Model**:
A named capability offered by a **Provider** that processes input to produce output.

**Drawbridge AI provider**:
A named choice of **Provider** and **Model** managed by the operator for use through Drawbridge AI. Several choices can share a Provider connection and its credentials. A group grants each choice separately.

**Usage group**:
A set of account permissions. It specifies allowed **Drawbridge AI providers**, one default choice when applicable, daily and per-minute request limits, optional Model caps, and permitted **Hosted storage** destinations with a shared quota. It has no price.

**Offer**:
A way of providing a **Usage group**. Several Offers can grant the same group. A paid Offer defines either recurring billing or one payment for a fixed number of days. Publication and availability for purchase are independent.

**Subscription**:
A recurring agreement for an **Offer**. Each eligible billing period can grant a **Group assignment**.

**Pass**:
A purchase that grants a **Group assignment** for a fixed duration from confirmed payment, with no automatic renewal.

**Group assignment**:
A record of why an account has a **Usage group** and for how long. A manual assignment takes priority over a Subscription or Pass, which takes priority over the default group. A manual assignment leaves the billing period unchanged.

**Account exception**:
A temporary or ongoing override of an account’s daily AI allowance or hosted quota, or a separate grant for the original hosted destination. A quota override alone grants no storage access.

**Forest**:
A portable workspace containing **Forest Nodes** and the relationships between them. Each Forest has a unique identity and exactly one **Workspace location**.

**Workspace location**:
Where a Forest lives and where edits are saved. A location is either **Local** or **Remote**. A Remote location identifies one storage connection on Drawbridge Cloud, personal S3 or personal Google Drive. A Forest never spans locations.

**Local Forest**:
A Forest stored in a folder on disk or in the app's library on this device or browser. It can be edited offline. Signing in does not move or upload it.

**Remote Forest**:
A Forest stored on one **Storage connection**. Opening it starts a temporary editing session. Saved edits become new revisions of that same Remote Forest. Opening it never adds a Forest to the local library.

**Clone**:
A one-time copy that creates a Forest with a new identity in the destination location. You can clone a Local Forest to a remote connection or a Remote Forest to this device. The source and clone keep their own edits and revisions. Neither synchronizes with the other.

**Revision**:
One saved state of a Remote Forest. Saving checks the revision that was opened to prevent overwriting newer work. A revision number does not imply a browsable version history.

**Storage connection**:
An account's remote storage destination. It uses **Hosted storage**, a personal S3-compatible bucket or personal Google Drive. The **Provider Store** handles Model attachments separately.

**Hosted storage**:
Storage operated by Drawbridge Cloud on a server filesystem, S3 or Google Drive. Each destination is a distinct **Storage connection**. The account’s pooled allowance covers all current hosted Remote Forest archives, including read-only ones. Personal S3 and Google Drive use their own storage.

**Forest Node**:
A **Conversation**, **Markdown Document**, **PDF Document**, or **Image** in a **Forest**. Each is either a **Root Node** or a **Branch Node**.
_Avoid_: Resource

**File Node**:
A **Forest Node** with a standalone source file. A **Markdown Document**, **PDF Document**, or **Image** is a File Node.
_Avoid_: Real node

**Virtual Node**:
A **Forest Node** without a standalone source file, such as a **Conversation**.
_Avoid_: Faux node

**Conversation**:
A **Forest Node** that holds a sequence of **Turns** between the user and the model. Its **Parent** and where it branches from that Parent are set at creation.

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

**Library entry**:
A Library listing for a **Forest Node**. The entry owns its **Library Title** and research settings. Moving a file preserves the identity of the Node it represents.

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
A location or selection in a **Parent** that identifies the focus of a **Branch Node**. A **File Node** can add, move, or remove its **Anchor**.

**Anchor Tag**:
A clickable ⚓ inserted at the cursor in a **Markdown Document** and linking to one **Branch Node**.

**Text Anchor**:
An **Anchor** that selects text in a PDF or a Conversation message.

**Image Anchor**:
An **Anchor** that selects a rectangular region of its **Parent**.

**Anchored Reference**:
A **Reference** with an **Anchor** in its **Parent**.

**Unanchored Reference**:
A **Reference** that connects its **Branch Node** to its **Parent** as a whole.

**Anchor Context**:
The material supplied to the model from a **Conversation**'s immediate **Parent**, typically including the **Anchor** and its surroundings.
_Avoid_: Source Context

**Evidence**:
Material identified as potential support for an answer, whether or not the answer cites it.

**Citation**:
A reference in an answer to one or more pieces of **Evidence** supporting a claim.

**Attempt**:
One run to answer a question. Retrying the question starts a new **Attempt**.

**Turn**:
The part of a conversation that contains one question and its **Attempts**.
