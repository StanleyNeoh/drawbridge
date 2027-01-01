# Drawbridge v1.0.4

Open a local folder as a Forest and connect Conversations, PDFs, images and Markdown documents. Tauri 2 on desktop and mobile and the [web client](https://app-drawbridge.ankvale.com/) run the same Workbench. See the [tour](https://drawbridge.ankvale.com/), [guide](packages/engine/README.md), [glossary](GLOSSARY.md) and [repository split](docs/adr/0009-deploy-clients-and-cloud-separately.md).

## Try it locally

Use Bun 1.3.14 in this directory.

```sh
bun install --frozen-lockfile
bun run dev
```

Open the local Next.js URL. Choose **Use sample Forest** in the tutorial or **Open example paper** on Home. Select a passage in *The Wood Wide Web*, right-click and choose **Explain this**. Ask a question with **Local mock**, reopen the Conversation and choose **Jump to anchor**. Edit **Field notes.md** and try the **Mind map**. Local work needs no account, API key or cloud service.

The browser starts at `http://localhost:3000`. Local use and personal Provider keys work with just this checkout. To test accounts, opt-in telemetry or Drawbridge AI locally, run Drawbridge Cloud separately on `http://localhost:3001`. Use the same loopback hostname for both.

## Create a Forest

Choose **Open forest**, enter a name under **New Forest**, then choose **Create Forest**. Files and edits stay in this browser or app profile. Local work needs no account and works offline. On desktop you can also open a folder in place.

## Open an existing Forest

This release reads the [current Forest format](docs/adr/0012-require-current-contracts.md) only. A Forest uses a version 2 manifest and version 1 Node records. For other formats, keep an untouched backup and use the matching application release to access the data. There is no automatic conversion. A folder of source documents without Forest metadata can start a new Forest.

- **Desktop** — Close other sessions first. Keep a backup of the entire directory, including hidden files. Choose **Open forest → Open folder on disk**. Changes go directly to that directory. Drawbridge holds an exclusive lock while it is open and checks the folder identity before restoring access. Do not edit one folder concurrently through different machines or a shared drive.
- **All clients** — ZIP the Forest folder or its contents, including `.meta` and all hidden child folders. Choose **Open forest → Import Forest ZIP**. You can also use **Import folder copy** for loose files. Browsers and system pickers can omit hidden records, so use ZIP to move a Forest with existing Conversations and Anchors.
- **Local library** — Create a Forest or open an imported copy under **Local Forests on this device**. These copies live in IndexedDB, separated by app profile or website origin. Clearing app data, uninstalling the app or clearing site storage can remove the only local copy. Use **Export Forest** to back it up. ZIP transfers support nested folders, up to 20,000 entries and 512 MiB including expansion. Large files also depend on available memory and device storage.
- **Preferences** — Set up appearance, shortcuts and personal Provider keys in the device profile. They stay outside the Forest. Browser requests using personal keys require the selected Provider to accept requests from the app origin. Native clients use a scoped HTTP plugin.
- **Git** — Choose **Clone Git repository** for a working copy with history. ZIP export and import and folder-copy import omit `.git`. A backup ZIP includes the Forest’s hidden records, which can contain sensitive information. Store it privately.
- **Privacy** — Usage sharing is off initially. **Settings → Cloud & privacy** and **Debug → Diagnostics** control usage statistics and individual error reports separately.

## Use Git across devices

Open **Terminal** in the title bar or press **Ctrl + backtick**. The [Forest terminal](packages/engine/README.md#forest-terminal) is available on web and native. It reads the active Forest only. Type `help` for browsing and `git help` for version control.

For the first copy, create a private repository on your Git server and run these commands in the Forest terminal. Substitute your own URL and Git identity.

```sh
git init
git config user.name "Researcher"
git config user.email "researcher@example.org"
git add .
git status
git diff --staged
git commit -m "Start research"
git remote add origin https://github.com/OWNER/REPOSITORY.git
git push -u origin main
```

On another device, choose **Open forest → Clone Git repository** and enter the same URL. The clone preserves the committed Forest identity, documents, links and Conversations. Run `git pull` before editing. Stage, review, commit and push when you are ready to share. A commit never uploads anything on its own.

Native clients use Git over HTTPS. The browser contacts [GitHub’s Git API](https://docs.github.com/en/rest/git) or a compatible HTTPS Git server that permits cross-origin Git requests. Use a repository-scoped token in the separate credential prompt. No Git credentials go through Drawbridge Cloud. Check the entire commit history before pushing. Git can include PDFs, hidden notes, images, prompts, responses and research records.

## Run on desktop

Install a current stable Rust toolchain (1.94 or later) and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your operating system. After `bun install --frozen-lockfile`, run

```sh
bun run tauri dev
bun run tauri build --debug --no-bundle
```

The first command runs the development app. The second builds an executable with bundled frontend assets. Use `bun run tauri build` for a release build and configure signing for distribution.

For the Windows x64 installer, run `bun run tauri build --ci --bundles nsis -- --locked` on Windows with the MSVC Rust toolchain. If you cross-compile for `x86_64-pc-windows-gnu`, follow [Rust’s Windows GNU toolchain requirements](https://doc.rust-lang.org/rustc/platform-support/windows-gnu.html#c-toolchain). GNU Binutils versions before 2.44 can corrupt thread-local offsets when Windows relocates the executable, causing a crash before the first window opens.

The universal Mac app targets macOS 11 or later on Apple silicon and Intel. To build the DMG, run these commands on a Mac with the Xcode command line tools installed.

```sh
rustup target add aarch64-apple-darwin x86_64-apple-darwin
APPLE_SIGNING_IDENTITY=- bun run tauri build --ci --target universal-apple-darwin --bundles dmg -- --locked
```

The desktop CI jobs save the tested installers as `Drawbridge-macOS-universal` and `Drawbridge-Windows-x64` artifacts. The Mac command above and CI use an ad hoc signature for testing. For public distribution, use a Developer ID Application certificate and [notarize the app with Apple](https://v2.tauri.app/distribute/sign/macos/). Upload the verified installers and updated checksums to the GitHub release for the download page to list them.

For Cloud features, development and release builds contact `https://cloud-drawbridge.ankvale.com` by default. The server address applies to Drawbridge AI, billing and optional reports. Forests stay on the device. To use a local Cloud API, start it separately and run `PUBLIC_CLOUD_URL=http://localhost:3001 bun run tauri dev`. Restart Tauri after changing this address so its HTTP permission matches. The WebView runs at `http://localhost:1420` during development.

## Run on mobile

For Android, configure the JDK, Android SDK and NDK with `JAVA_HOME`, `ANDROID_HOME` and `NDK_HOME`. Start an emulator or connect a development device, then run

```sh
bun run tauri android init
bun run tauri android dev
```

To build a debug APK for an ARM64 device, run `bun run tauri android build --debug --apk --target aarch64` after initialization.

For iOS, use macOS with Xcode and the iOS simulator tooling. A physical device also requires Apple development signing.

```sh
bun run tauri ios init
bun run tauri ios dev
```

See the [Tauri CLI reference](https://v2.tauri.app/reference/cli/) for device selection and build flags. Verify local editing, background and resume, system file dialogs, safe areas and export on each target. A Rust cross-check alone cannot exercise the mobile WebView or signing.

## Code layout

| Location | Responsibility |
| --- | --- |
| [packages/engine](packages/engine/src/boot.ts) | Workbench, Forest Store, validated operations, Provider adapters, jobs, research and platform integrations |
| [packages/workbench](packages/workbench/src/Workbench.tsx) | React host for the shared Workbench |
| [apps/native](apps/native/src/main.tsx) | Vite entry point and [Rust host](apps/native/src-tauri/src/lib.rs) for native dialogs, windows and desktop disk access |
| [apps/app](apps/app/app/page.tsx) | Next.js browser client |
| [packages/cloud](packages/cloud/src/index.ts) | Client-side Cloud types, origins and storage form |
| [scripts](scripts/assets.mjs) | Bundle the engine, samples, PDF worker, fonts and license files for both builds |

## Deployment and request routing

The web image serves the static Workbench on port 80. Drawbridge Cloud runs separately. Deploy matching Workbench, Cloud, console and landing site builds together. Use a current browser or WebView with Web Crypto and `Promise.withResolvers`. The web and native clients share the settings in the root [`.env.example`](.env.example).

### Coolify

1. Connect this Git repository as an application and choose [Docker Compose](https://coolify.io/docs/applications/builds/docker-compose). Set **Base Directory** to `/` and **Docker Compose Location** to [`/docker-compose.yml`](docker-compose.yml).
2. Point the web domain's DNS at your server. In **Domains**, assign the HTTPS domain to the `app` service on internal port `80`. Coolify handles the proxy, so the Compose file publishes no host port.
3. For custom domains, set the two **runtime** variables below in Coolify. The official deployment can leave them empty.
4. Select **Deploy**. Wait for `app` to become healthy and open the web domain.

### Client settings

The container reads these values at startup. Redeploy after changing them. The same image works across environments.

| Optional public setting | Production default | Used for |
| --- | --- | --- |
| `PUBLIC_APP_URL` | `https://app-drawbridge.ankvale.com` | Workbench links and native browser handoff |
| `PUBLIC_CLOUD_URL` | `https://cloud-drawbridge.ankvale.com` | Accounts, Drawbridge AI, billing, opt-in usage and submitted reports |

Use HTTPS origins without paths or credentials. Set both values on Cloud as well. The web and Cloud hosts must share a site for session cookies. In a browser served over HTTP on localhost or 127.0.0.1, unset values select the same loopback host on ports 3000 and 3001. The Cloud API must allow the exact browser origin, including its port.

For a static host, set the variables before `bun run build:app` and serve `apps/app/out/` at the site root, including `_next/` and `runtime/`. For native releases, set them before `bun run tauri build`. Vite generates the matching Tauri HTTP permission for the Cloud API. Changing either address requires a fresh static export or native build. For local overrides, copy `.env.example` to `.env` at the repository root and edit it before running the root Bun scripts.

Deploy the full export together. The supplied Nginx image revalidates HTML and stable filenames, caches successful versioned assets, and prevents caching of error responses. Use the same [cache rules](scripts/cache.conf) on a custom host or CDN. Serve the PDF worker as JavaScript. To update a tab from an older deployment, save your work and reload. Clearing site data can delete Local Forests.

All client settings are public. Keep operator keys in the private Drawbridge Cloud service. Personal keys go directly to the selected Provider. The Free group can include Drawbridge AI without a personal API key. Hosted access requires sign-in and follows the account’s [Usage group](GLOSSARY.md), including daily, per-minute and Model limits.

New members enter the six-digit code emailed to them in **Drawbridge Cloud**. If the service requires administrator approval, choose **Refresh** after approval. The panel then shows the effective group, its expiry and any available pricing plans. A Subscription renews until canceled. A Pass lasts for the stated number of days from payment. An administrator assignment takes priority without pausing the paid period.

[Cloud access](docs/adr/0011-separate-group-access-from-purchases.md) controls Drawbridge AI. Working with local files or Git requires no Drawbridge account.

### Test the web image locally

From the repository root, run either example and open `http://127.0.0.1:8080`. Replace `.env.example` with `.env` to test your own settings.

```sh
# Publish a local port for this Compose run only.
docker compose --env-file .env.example run --build --rm -p 127.0.0.1:8080:80 app
```

```sh
# Build and run the same Dockerfile directly.
docker build -t drawbridge-app .
docker run --rm -p 127.0.0.1:8080:80 --env-file .env.example drawbridge-app
```

## Verify

Run these commands from the repository root. Native checks also need the Tauri prerequisites.

```sh
bun run check
bun run test
bun run test:engine
bun run build
bun --bun playwright install --only-shell chromium
bun run test:ui
```

Use Node.js 24 on PATH for the Playwright runner on Windows. The Playwright tests use both built frontends with isolated test profiles. Rebuild after frontend changes. The [mobile scenario](tests/mobile.spec.ts) exercises the Vite shell with touch input and simulated Tauri commands for iOS and Android. The [renderer scenarios](tests/renderer/) also compile a separate test fixture with the same platform bindings. They check delayed reads, draft recovery, failed saves, keyboard controls and detached panels. The fixture stays outside the shipped assets. For all three browser engines, run `bun --bun playwright install --with-deps --only-shell chromium firefox webkit` and `bun run test:ui --browser=all`.

```sh
cd apps/native/src-tauri
cargo fmt --check
cargo test --locked
cargo clippy --locked --all-targets -- -D warnings
```

For a mobile library check, add the Rust target, then run `cargo check --locked --lib --target aarch64-linux-android` or, on a Mac, `cargo check --locked --lib --target aarch64-apple-ios-sim` with the matching toolchain.

### Check a release on native devices

Record the build, OS version and device for each run. Keep the original closed and backed up. Test a separate copy on each device.

| Where | What to check |
| --- | --- |
| Each installed app | Start offline with a fresh profile. Open the example paper, select a passage, choose **Explain this** with **Local mock** and ask a question. Quit, reopen the Forest and use **Jump to anchor** to return to the same words. |
| Windows x64 | Install the release candidate on Windows. Launch Drawbridge from the Start menu, confirm the Workbench responds, quit and relaunch it. Repeat after installing over the previous release. |
| macOS | Download the DMG, drag Drawbridge to Applications and launch it from Finder. Verify that the same disk image works on Apple silicon and Intel. |
| Windows, macOS and Linux | Open a current Forest folder on disk. Confirm a second instance cannot edit it concurrently. Edit Markdown, detach the panel with an unsaved draft, cancel closing it and dock it again. Verify the text survives a restart. Close the Forest and confirm a new session can reopen the copy. |
| Physical Android and iOS devices | Import a Forest ZIP through the system picker. Open a PDF, start a question, rotate with the keyboard open, background the app and resume. Check that the draft survives and the controls remain reachable. Export to the device, cancel once, then save and reopen the ZIP in a fresh profile. |
| Between clients | Import the [portable fixture](packages/engine/data/fixtures/forests/portable-current/) as a ZIP including hidden files. Verify all five Conversations, the Markdown in `readings/growth-strategy.md` and its existing Anchors. Edit, export and open the copy on another platform. Check the edit and the same References there. |

## License

Drawbridge uses the [MIT License](LICENSE). Both frontend builds include the project license and installed JavaScript package notices under `runtime/`.
