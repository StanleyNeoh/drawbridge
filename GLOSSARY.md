# Drawbridge

Drawbridge organizes source material and the research tied to it in a Forest.

## Language

**Provider**:
A service Drawbridge interacts with to access **Models** or related capabilities, such as file storage and web research.

**Provider Store**:
The files stored with a **Provider** and available to the user in Drawbridge. A Conversation attachment refers to a file from the Provider Store.

**Model**:
A named capability offered by a **Provider** that processes input to produce output.

**Drawbridge provider**:
A named service connection configured in Cloud’s private YAML catalog for Drawbridge AI. It has one endpoint, one Drawbridge API key and one or more supported **Models**. The same service can have several connections with different keys. Members manage their personal keys separately.

**Model permission**:
Access to a specific **Model** on a specific **Drawbridge provider** in a **Usage group**. It can set additional daily and per-minute request limits for each member. Adding a Model to a provider leaves existing permissions unchanged.

**Usage group**:
A named set of **Model permissions** in Cloud’s catalog. The first permission is the default choice. Its daily and per-minute limits apply per account across all allowed Models. A group has no price.

**Pricing plan**:
A named way of providing a **Usage group**. Several plans can grant the same group. A plan has a public description and a payment schedule. Free uses the default group. Paid access can recur or last a fixed number of days after one payment. Publication and availability for purchase are independent.

**Subscription**:
A recurring agreement for a **Pricing plan**. Each eligible billing period can grant a **Group assignment**.

**Pass**:
A purchase that grants a **Group assignment** for a fixed duration from confirmed payment, with no automatic renewal.

**Group assignment**:
A record of why an account has a **Usage group** and for how long. A manual assignment takes priority over a Subscription or Pass, which takes priority over the default group. A manual assignment leaves the billing period unchanged.

**Account exception**:
A temporary or ongoing override of an account’s daily AI allowance. The **Usage group** still controls which Models an account may use.

**Forest**
A portable workspace containing **Forest Nodes** and their relationships. Each Forest has a unique identity in its manifest. The Workbench saves files on the current device, either in the app’s IndexedDB library or in a desktop folder selected by the user. Editing works offline and requires no account.

**Forest terminal**
A command prompt scoped to the open **Forest**. It can browse files and operate on one Git repository. It cannot run programs or access other Forests or the app profile.

**Git remote**
A named HTTPS repository selected by the user. Commits stay local until the user pushes. A fetch downloads history, a pull advances a clean branch and a merge combines branches. The client communicates with the Git server directly.

**Clone**
A new local working copy of a Git repository. It preserves committed Forest and Node identities. Opening a clone leaves every other local copy unchanged.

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
