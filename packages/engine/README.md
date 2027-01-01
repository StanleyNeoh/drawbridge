# Drawbridge

## Get started

Use Drawbridge locally without signing in. The same workbench runs in the browser and in Tauri on desktop and mobile. The tutorial is available from Documentation.

## Open or move a forest

Choose **Open forest** and enter a name under **New Forest**. Keep **Local** selected and choose **Create Forest** to work offline on this device. For a Remote Forest, select **Cloud** and **Continue to Cloud**. Sign in if prompted, select a writable location and choose **Create remote Forest**. Signing in never moves a Local Forest.

To import a Forest, choose **Import Forest ZIP** or **Import folder copy**. Imports stay on this device. On desktop, choose **Open folder on disk** to work in place. A browser folder import can omit hidden files. Use a ZIP that includes the hidden .meta directory to transfer saved work and links. Click the Drawbridge logo in the title bar to return to Home and resume the most recent Forest.

For the [interactive tour](https://drawbridge.ankvale.com/), choose **Use sample Forest** in the tutorial or **Open example paper** on Home. The **Forest ecology** example opens *The Wood Wide Web* in `Forest networks.pdf`. Choose **Mycorrhizae** to read the saved example answer, or **Field notes.md** to edit the attached notes. Both have a **Jump to anchor** control for the highlighted sentence. The example works offline and keeps your changes.

Choose **Open reading guide** on Home for the earlier example, *Returning to a source* and *Attention Is All You Need*. It reuses your existing copy.

To move a forest, close Drawbridge and copy the entire forest folder, including `.meta` and the hidden child folders. Use **Open forest** to open the copy, then check references and saved conversations. The copied forest carries Markdown documents, screenshots, conversations, and Anchor Context settings. Drawbridge stores its window layout, recent forest, appearance, and Provider settings in your local application profile. Set up the Provider again when opening the forest under a fresh profile.

## Workbench controls

New profiles start in **Dark**. Open **Settings** (the gear in the top bar) and select **Appearance** to choose **Light** or **Dark**. The desktop profile remembers your choice on restart. The Settings tab can share a group with other tabs and move between the workbench and a detached window.

Use **Documentation** beside the gear to browse or search the user guide and tool schemas. **Views** reopens File Explorer or Documentation. The collapse button for a docked group leaves a labeled button that restores the group and its tabs.

On desktop, use **Detach panel** in a group's title bar to move its open tabs to a separate window. Use **Dock panel** to return the group to the workbench. Use **Enter fullscreen** or **Exit fullscreen** to switch between fullscreen and the previous layout. On phones, open tools in the current window.

Drag tabs to split or rearrange the workbench. Scroll along the title bar to reach tabs that extend past the window controls. With a tab active, **Ctrl+Alt+Right** docks it to the right and **Ctrl+Alt+Down** docks it below. Drag a divider or press **Alt+Shift+Arrow** to resize the active group.

In File Explorer, Ctrl+click the location below the Forest name to open a local folder in the file manager or export a device copy. You can also focus the path and press Enter.

To move one or more items without dragging, select them in File Explorer, right-click or press **Shift+F10**, choose **Move to**, and select a destination folder. On narrow screens, use **Expand File Explorer** or the Explorer button to bring back the file list. Other collapsed panels stay available by name.

File Explorer remembers the width you choose when it occupies its own dock group. If the nearby groups need more room, Explorer moves to the collapsed windows rail and reopens when space returns. If you collapse it yourself, it stays in the rail until you reopen it.

Hold **Ctrl** and roll the mouse wheel to zoom a PDF. **Scroll page** scrolls continuously across page boundaries. **Turn pages** scrolls within a page and moves to the next or previous page when you reach its edge.

Expand a node in Explorer to see its attached documents and conversations. **unanchored** marks a conversation attached to its parent as a whole. **anchored** marks a conversation attached to a specific location in its parent. Right-click a node and choose **Add Markdown document** to attach a document to the node as a whole. Explorer hides disk entries whose names start with `_` and shows attached documents under their parents. Right-click a folder to add a file or folder inside it, or right-click the background to add to the Forest root. Drag files, folders, and standalone chats between folders or onto the Explorer background to move them to the root.

Press **Enter** to send and **Shift+Enter** for a new line. Assistant replies display Markdown and math. You can branch from selected words in a formatted reply.

## Research in a forest

Open a PDF, select a passage and right-click. Choose **Add Markdown document** to create a document anchored to the passage. Choose **Explain this** and enter a question to start an anchored conversation. Select text in an answer to start an anchored conversation. Use **Jump to anchor** to return to the selected passage. Ask a Conversation to create a named Markdown Document, such as "Create a Markdown document titled `Attention mechanisms` that summarizes this discussion." Drawbridge saves it as a Branch Node under the Conversation. Use **Search** and **Mind map** to explore relationships. In Search, choose **Organize library** to edit a library title or move an entry to another library folder.

Search covers file names, Markdown text, library and Conversation titles, saved questions, answers and excerpts. It excludes PDF body text, image contents and raw Provider diagnostics. Use **Next results** or **Previous results** to page through matches. Expand repeated matches to visit a specific occurrence. The Mind map groups connected items around their source. Colors distinguish branches. Select a dot or its label to open an item, zoom in to see smaller branches, or use **Fit graph** to restore the overview. **Nodes and relationships** provides a keyboard-accessible list with full names. The example opens with the map beside the paper when the window is wide enough.

The first question appears as the conversation label while the selected model generates a shorter title. Use **Rename conversation** to edit the title and **Bookmark conversation** to toggle the saved bookmark. The **Debug** icon shows Provider traffic for the Conversation since its tab opened.

In an image or scanned PDF, choose **Select region** and drag around the relevant material or click two opposite corners. With the keyboard, press an arrow key to start a selection, then use the arrows to move it and **Shift+Arrow** to resize. Press **Enter** to confirm or **Escape** to cancel. Choose **Add Markdown document**, ask about the selected region with **DeepSeek Flash**, or choose **Recognize text with DeepSeek**. Drawbridge stores managed crops as PNGs under `.meta/image-store` and keeps their metadata in `.meta/images`. User images remain in their original folders.

In Markdown Edit mode, right-click where you want a branch or press **Shift+F10** at the cursor. Choose **Add Markdown document**, **Explain this**, or **Edit with Conversation**. Drawbridge inserts a clickable ⚓ when the branch is saved. Clear any selection first. In Preview, you can follow existing tags. You can place several tags together. Use **Ask about this document** for a Conversation about the whole file.

Click ⚓ to open its branch. All new tags use standard Markdown links relative to the parent document. File Nodes (Markdown, PDF, and image files) link directly to the file, so you can follow them in other Markdown viewers such as Obsidian. Virtual Nodes (Conversations) link to a JSON redirect that Drawbridge resolves. **Alt+Enter** follows a link at the cursor.

To continue writing, place the cursor without selecting text and choose **Suggest** or press **Alt+/**. **Tab** accepts the suggestion and **Escape** dismisses it. Under **Settings → Markdown → Suggest continuation**, set how many characters to send before and after the cursor for this Forest. The default is 800 on each side, counting spaces, line breaks and Markdown syntax. Drawbridge omits Anchor Tags from the draft sent to the Model. **Full Markdown document** sends the entire current draft with the cursor marked for the Model. The marker stays out of your file. Long documents may exceed the Model’s context limit. Choose **Save suggestion settings** to apply the change to the next request.

Turn on **Include Parent context** to also send the Anchor Context a Conversation would receive at the same Anchor. This is off by default and applies only to anchored Markdown documents. The immediate Parent supplies its whole Markdown document, the saved PDF page window or whole PDF, the Image with the selected region outlined, or the selected Conversation message or history through the Anchor, including applicable attachments. Forest and Library exclusions still apply. The character counts limit the current draft only.

Choose **Debug** in the Markdown toolbar in Edit or Preview mode to inspect saved Provider requests for that document, including suggestions, edit proposals and Conversations started directly from it. The list updates while open and keeps requests across document renames and reopens. Open a row to inspect the request and response. **Show all traffic** returns to the full Provider history.

To extract a section, place the cursor at its end in Edit mode, choose **Edit with Conversation**, and ask `Factor out this section into "notes/results.md"`. The destination is a new Markdown file in an existing forest folder. Drawbridge saves the section there and proposes a relative link in its place. Accept the proposal to replace the section with that link, or discard it to keep the section in the original file.

## Drawbridge Cloud

Use the cloud button in the title bar or **Settings → Cloud & privacy → Open Drawbridge Cloud**. Sign in or create an account. Signing in leaves your current Forest in its existing location.

- Choose **Use Drawbridge AI** for hosted text Conversations without a personal API key. The Cloud panel shows the current Provider, Model and daily allowance. Drawbridge sends your question, branch history and permitted text evidence through its server to the Provider chosen by the operator. **Switch to Local mock** returns to offline answers.
- Use **Connect S3** for a private bucket or an approved compatible service. Use **Connect Google Drive** to authorize the files Drawbridge creates. On a native device, finish the Drive connection in a browser with the same Drawbridge account, then refresh Cloud.
- A subscription or administrator grant can enable Drawbridge Cloud storage. **Manage billing** opens the billing portal. You can still clone existing hosted Forests to your device or delete them after your subscription ends.

### Workspace location

A Forest has one [workspace location](../../GLOSSARY.md). The title bar shows **Local** for a Forest on this device, or the storage provider and save status for a Remote Forest.

- To work across devices, choose **New remote Forest** on Drawbridge Cloud, personal S3 or Google Drive. On another device, choose **Open remote**. Each session edits that same Forest in memory. Edits save automatically to the selected location. Choose **Save now** to finish a save immediately and check for **Saved** before leaving.
- To start from a Local Forest, choose **Clone to remote**. Review the entire folder first. Remote saves send a complete archive through Drawbridge, including hidden files, Conversations, attachments in the Forest and research records. The Provider traffic directory is excluded. Local ZIP exports include it.
- For independent offline work, choose **Clone to local** and open the new Forest from **Local Forests on this device**. Cloning in either direction gives the new Forest its own identity. The source stays open. Changes never sync between them. Previously downloaded copies stay local.
- If a save fails, keep the Forest open and choose **Retry save** or **Clone to local** to keep your work. If another session has saved a newer revision, rescue your edits with **Clone to local** before opening the latest revision. Deleting a remote Forest leaves its clones intact.

## Privacy and diagnostics

**Settings → Cloud & privacy → Share usage statistics** starts off. Turn it on to share feature names and outcomes, app version, platform and a random installation ID. Drawbridge keeps counts for 30 days and may display aggregate activity on the website. Turning it off clears the local ID and stops sharing.

Open **Debug → Diagnostics** to review recent local actions, timing and error codes. After an error, choose **Review crash report** to inspect the exact data and your description. Remove sensitive details from your description before choosing **Send report**. You can copy the report for local debugging instead. Sending a report is separate from usage sharing. Reports are kept for up to 90 days.

## Provider setup and data flow

The default **Local mock** supplies synthetic answers in the app. To use your own API key, open **Settings → Chat model**. Choose a Provider and Model, enter the key and choose **Save model**. A non-exportable Web Crypto key in this device’s local profile protects stored Provider keys. Clearing application data removes that key. Use **Clear API key** beside the key field to remove it. Select **Local mock** and save to return to local answers. Browser access depends on the Provider accepting requests from this website.

| Provider | Conversation support in Drawbridge |
| --- | --- |
| Drawbridge AI | Hosted text Conversations through your Drawbridge account, subject to the operator's usage limits. |
| DeepSeek | **DeepSeek Flash** and **DeepSeek V4 Pro** support text and web research. **DeepSeek Flash** also supports image input and Provider Store attachments. |
| OpenAI | Text-only Conversations with **GPT-4.1 mini** and **GPT-4.1**. |
| Anthropic | Text-only Conversations with **Claude Sonnet 5.5** and **Claude Haiku 5.5**. |
| OpenRouter | Text-only Conversations with **GPT-4.1 mini** and **GPT-4.1**. |

Hosted requests can send Conversation history and local Anchor Context or Evidence to the selected Provider. For OpenAI, Anthropic, and OpenRouter, use text sources. Images and Provider Store attachments are unavailable with those Providers.

In **Views**, open **Provider Store** to upload, find, inspect, or delete files for the selected Provider. Choose **Provider account** to see its balance and available Models. **Local mock** simulates account, file, media, and web research operations offline. Its simulated files stay in the application profile.

Use **Add Files** in the composer with Local mock or DeepSeek Flash. Select files from the Provider Store or choose **Upload files** to add local files to the Store. Choose **Done** after uploading, then **Apply selection** to attach the selected files. The saved message records the Provider, filename, and file ID. Reusing the attachment requires selecting that Provider and having access to the file. Switching Providers cancels active work, then refreshes Provider views.

Open **Provider tools** to switch between OCR, Audio transcription, Text to speech, and Web research. The pages retain your inputs and results while the window is open. OCR and transcription results can be saved as Markdown in the current forest. The Web research page keeps saved searches and fetched pages.

Under **Forest Nodes**, choose **PDF**, **Markdown**, **Conversation**, or **Image**. Use **Tools** to enable the tools allowed for that type. A tool's information icon opens its schema. Markdown Anchor Context uses the whole document, with the Anchor marked when available. The Model receives the whole Image. When an Anchor is present, a red rectangle marks the selected region. In **Conversation Anchor Context**, choose **Selected message** for the Parent message containing the Anchor or **Chat history** for the Parent Conversation through the Anchor. Choose **Save Anchor Context** to set the Forest default.

Open **PDF Anchor Context** in the PDF reader toolbar. Choose **Whole PDF** or set **Pages before the Anchor** and **Pages after the Anchor**, then choose **Save Anchor Context**. The preference stays with the PDF when it moves. **Reset to Anchor page** clears it and restores the single-page default for anchored Conversations. Unanchored Conversations use the whole PDF.

For a saved Conversation, open **Conversation Anchor Context** in its header. Under **Anchor Context for branches**, choose **Selected message**, **Chat history**, or **Use forest defaults**, then choose **Save Anchor Context**. Each Branch receives Anchor Context only from its immediate Parent. For example, if you branch from a Conversation about a PDF, the new Conversation receives the Parent's eligible messages and no PDF pages.

Research requests to DeepSeek include the available local context. DeepSeek can request additional permitted source ranges. In Conversation settings, **Ask for each question** is the default. Check **Allow web research for this question** to let DeepSeek search and read URLs for that attempt. Retrying does not reuse approval. **Automatic** leaves that decision to the Model. **Off** disables those tools for all Conversations in the Forest. The separate Web research panel still runs searches you start there. Select a citation to jump to the saved passage or open the original website. A citation with multiple evidence items opens a movable, resizable table. Hover over a web citation to see its URL. Expand **Activity** to see searches and opened pages. Flash can research a selected image region and return image-search matches. Choose **Open image** beside a match to open the recorded image address. Markdown task requests send the active document and your edit instruction. [DeepSeek Web Tools](https://api-docs.deepseek.com/guides/web_tools/)

Open **Provider traffic** from **Views** or **Debug** to see provider interactions, including failed and canceled requests. Search by Drawbridge request ID or filter by Provider, Model, feature, status, initiator, or time. In the browser, the list and request details open in Workbench tabs. You can detach a tab into its own window. For supported completed streaming responses, switch between **Stream** and **Final response** to inspect the events or the assembled response. Use **View raw request** on a question or **View raw response** on a reply to inspect the saved request from a Conversation.

Forest traffic travels with the Forest in `.meta/provider-traffic`. The application keeps separate history for requests started from Home. **Clear Forest history** also removes raw request and response snapshots from current and previous Conversation Attempts by default. Uncheck the option in the dialog to keep those snapshots in `.meta/conversation`. Finish or cancel active Conversation requests before removing snapshots. **Clear App-wide history** only affects requests from Home.

Traffic shows filenames, sizes and media types by default. To record small files and audio as well, select **Save file and audio contents** in Provider traffic. The choice applies to new requests in that history and resets on clear, Forest switch or quit. The recorder limits each body to 256 KiB and labels incomplete captures. It keeps up to 64 MiB or 1,000 records per history and removes older records first. The limit applies to Provider traffic. Conversation snapshots are stored separately.

Clearing history preserves questions, answers, saved evidence and citations, Provider names, source files and backups. These may contain private material. Review the full Forest, including hidden files, before sharing it.

Use **Raw JSON** and **Structured JSON** to switch between the original payload and the tree. Select a string to open the text viewer. **Pretty text** renders Markdown and opens embedded JSON on click. **Raw text** shows the exact string. **Copy JSON source** copies the complete payload. **Web tool** identifies a web-enabled round. **Citation resolution** identifies a follow-up used to locate ambiguous citations. In desktop debug builds, use **Debug → Inspect element** or **F11** for the focused window's developer tools. On the web and in release builds, select an element to see its selector, size and computed styles. Press Escape to cancel. **Debug → Diagnostics** opens the separate diagnostics panel.

## Recover work

Unsent questions and attachment selections stay in the open Conversation. Closing its panel, switching Forests or quitting asks before discarding them. Choose **Keep editing** to return to the draft. Drawbridge does not save unsent question text in the Forest or the local layout. If you start typing another question before a send fails, the earlier text goes into a separate **Recovered question** tab.

Markdown with an unsupported encoding opens as a read-only preview when possible. Check the preview before choosing **Save UTF-8 copy**. A file without write permission offers **Save editable copy**. Both actions leave the original file in place. Drawbridge avoids editing binary data.

Drawbridge keeps recovery copies of validated file records under `.meta/file-backups`. If a record is damaged or missing, Drawbridge can restore it from a matching copy and reports which record it restored. These copies contain metadata. Keep a separate backup of the entire Forest, including the original documents. If no usable copy exists, restore the named record from a trusted backup of the same Forest.

After an interrupted request, reopen its chat and choose **Retry**. If a source becomes unavailable, restore the original file or locate a unique moved copy in the forest. Drawbridge retains saved excerpts for missing or ambiguous sources. If an external editor changes a Markdown file during editing, Drawbridge keeps the external version and saves a sibling file with `.recovered-` in its name. Review both copies before merging your changes.
