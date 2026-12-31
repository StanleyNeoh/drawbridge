import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { appOrigin, type Connection, type Profile, type Project, type S3Settings } from "../../../cloud/src/index";
import { S3Form } from "../../../cloud/src/S3Form";
import { CloudError, cloudJSON, profile, signIn, signOut } from "./cloud";
import { cloudLibrary, removeCloudCopy, restore, size, upload, type CloudLibrary } from "./cloud-library";
import { element, sheet } from "./dialogs";
import { native } from "./runtime";
import { record } from "./diagnostics";

function Credentials({ onSubmit }: { onSubmit(mode: "login" | "register", email: string, password: string): void }) {
  const [register, setRegister] = useState(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    onSubmit(register ? "register" : "login", String(fields.get("email")).trim(), String(fields.get("password")));
  };
  return <>
    <p>Use Drawbridge AI and open your Forests on other devices. You can keep working locally without signing in.</p>
    <form className="db-login" onSubmit={submit}>
      <label>Email<input type="email" required name="email" autoComplete="email" maxLength={254} /></label>
      <label>Password<input type="password" required name="password" minLength={12} maxLength={256}
        autoComplete={register ? "new-password" : "current-password"} /></label>
      {register && <small>Use at least 12 characters.</small>}
      <div className="db-row">
        <button className="primary" type="submit">{register ? "Create account" : "Sign in"}</button>
        <button type="button" onClick={() => setRegister(!register)}>{register ? "Back to sign in" : "Register"}</button>
      </div>
    </form>
  </>;
}

const returnMessages: Record<string, string> = {
  checkout: "Checkout complete. Refresh after Stripe confirms your subscription.",
  canceled: "Checkout canceled.", billing: "Refresh to see your current subscription.",
  connected: "Google Drive connected.", declined: "Google Drive authorization canceled.",
  drive: "Connect Google Drive here, then refresh Cloud on your device.",
};

function Panel({ dismiss, reason }: { dismiss(): void; reason?: string }) {
  const [library, setLibrary] = useState<CloudLibrary>();
  const [busy, progress] = useState("Checking account…");
  const [error, fail] = useState("");
  const [message, inform] = useState(reason && returnMessages[reason] || "");
  const [external, link] = useState<{ url: string; name: string }>();
  const [adding, toggle] = useState(false);
  const [activeAI, setAI] = useState(false);
  const [target, choose] = useState("");
  const last = useRef(0);
  const status = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error || external) status.current?.scrollIntoView({ block: "nearest" });
  }, [error, external]);
  async function run(label: string, task: () => Promise<void>, storage = false) {
    const generation = ++last.current;
    progress(label);
    fail("");
    if (generation > 1) inform("");
    link(undefined);
    try {
      await task();
      if (storage) record("storage", "completed", "cloud-transfer");
    } catch (e) {
      if (generation !== last.current) return;
      if (e instanceof CloudError && e.status === 401) setLibrary(undefined);
      fail(e instanceof Error ? e.message : "Cloud operation failed.");
      if (storage) record("storage", "failed", "cloud-transfer", { error: e });
    } finally { if (generation === last.current) progress(""); }
  }
  async function update(user?: Profile) {
    const value = await cloudLibrary(user ?? await profile());
    setLibrary(value);
    setAI((await window.drawbridge.getModel()).model === "drawbridge-cloud");
    choose(old => value.connections.some(c => c.id === old) ? old :
      value.current?.project?.connection ?? value.connections.find(c => c.kind !== "hosted" || value.profile.hosted.entitled)?.id ?? "");
  }
  useEffect(() => {
    void run("Checking account…", async () => {
      try { await update(); }
      catch (e) { if (!(e instanceof CloudError && e.status === 401)) throw e; }
    });
    return () => { last.current++; };
  }, []);

  async function selectAI(enabled: boolean) {
    await window.drawbridge.setModel(enabled ? "drawbridge-cloud" : "mock", "");
    setAI(enabled);
    window.dispatchEvent(new Event("drawbridge:model-changed"));
    inform(enabled ? "Drawbridge AI is active." : "Local mock is active.");
  }
  function logout() {
    void run("Signing out…", async () => {
      if ((await window.drawbridge.getModel()).model === "drawbridge-cloud") await selectAI(false);
      await signOut();
      setLibrary(undefined);
      toggle(false);
      inform("Signed out. Your local files remain on this device.");
    });
  }

  function visit(type: "drive" | "checkout" | "portal", tier?: string) {
    void run("Preparing secure link…", async () => {
      const url = type === "drive" && native ? appOrigin + "/?cloud=drive" :
        (await cloudJSON<{ url: string }>(type === "drive" ? "drive" : "billing/" + type +
          (tier ? "?tier=" + encodeURIComponent(tier) : ""), "POST")).url;
      const trusted = [appOrigin, "https://accounts.google.com", "https://checkout.stripe.com", "https://billing.stripe.com"];
      if (!trusted.includes(new URL(url).origin)) throw new Error("Unexpected link destination.");
      if (native) {
        await (await import("@tauri-apps/plugin-opener")).openUrl(url);
        inform("Finish in your browser, then refresh this panel.");
      } else link({ url, name: type === "drive" ? "Continue to Google" : "Continue to Stripe" });
    });
  }
  function addS3(input: S3Settings) {
    void run("Checking storage…", async () => {
      const value = await cloudJSON<Connection>("connections", "POST", input);
      toggle(false);
      await update();
      choose(value.id);
      inform("S3 connection saved.");
    });
  }

  function save(connection: Connection, updating: boolean) {
    void run("Saving Forest…", async () => {
      const saved = await upload(library!, connection, updating);
      if (saved) {
        await update();
        inform("Saved revision " + saved.revision + " of “" + saved.title + "”.");
      }
    }, true);
  }
  function open(project: Project) {
    void run("Downloading a local copy…", async () => {
      await restore(library!.profile, project);
      dismiss();
    }, true);
  }
  const { current, profile: user, connections = [], projects = [] } = library ?? {};
  const writable = connections.filter(c => c.kind !== "hosted" || user?.hosted.entitled);
  const destination = writable.find(c => c.id === target) ?? writable[0];
  const bound = writable.find(c => c.id === current?.project?.connection);
  const conflict = current?.project && current.revision !== current.project.revision;
  const refresh = () => void run("Refreshing…", () => update());

  return <>
    <div ref={status} className="db-notice">
      <div role="status">{busy || message}</div>
      {error && <div role="alert" className="db-alert">{error}</div>}
      {external && <p><a className="db-link" href={external.url} target="_blank" rel="noopener noreferrer">{external.name} ↗</a>
        {" · "}Refresh here when finished.</p>}
    </div>
    <fieldset disabled={!!busy} className="db-cloud-content">
      {!user && !busy && <Credentials onSubmit={(action, email, password) =>
        void run(action === "login" ? "Signing in…" : "Creating account…", async () => update(await signIn(action, email, password)))} />}
      {user && <>
        <section className="db-row">
          <strong className="db-flex">{user.account.email}{user.account.tier && " · " + user.account.tier}</strong>
          <button onClick={refresh}>Refresh</button><button onClick={logout}>Sign out</button>
        </section>
        <section>
          <h3>Drawbridge AI</h3>
          {!!user.ai.choices?.length && (user.ai.choices.length > 1 || !user.ai.choices.some(p => p.id === user.ai.defaultProviderId)) &&
          <label>Drawbridge AI provider
            <select value={user.ai.preferred ?? ""} onChange={event => {
              const id = event.target.value || null;
              void run("Changing provider…", async () => {
                await cloudJSON("me/provider", "PUT", { id });
                await update();
                inform("AI provider updated for this account.");
              });
            }}>
              <option value="">Tier default · {user.ai.choices.find(p => p.id === user.ai.defaultProviderId)?.name ?? "Unavailable"}</option>
              {user.ai.choices.map(p => <option key={p.id} value={p.id}>{p.name} · {p.model} · {p.destination}</option>)}
            </select>
          </label>}
          {user.ai.available ? <>
            <p>{user.ai.model} · {user.account.requestsToday} of {user.ai.limit} requests used today · Resets at midnight UTC</p>
            <p>Drawbridge sends your question, branch history and permitted text evidence to {user.ai.provider ?? "OpenAI"} through its server.</p>
            <button onClick={() => void run("Switching Model…", () => selectAI(!activeAI))}>
              {activeAI ? "Switch to Local mock" : "Use Drawbridge AI"}
            </button>
          </> : <p>Drawbridge AI is unavailable for this account.</p>}
        </section>
        {user.hosted.available && <section>
          <h3>Hosted workspace</h3>
          <p>{size(user.account.usedBytes)} used · {size(user.hosted.quotaBytes)} plan
            {user.account.subscription && " · " + user.account.subscription}
            {user.account.hostedGrant && " · Granted by administrator"}</p>
          {user.hosted.entitled && <progress aria-label="Hosted storage used" value={user.account.usedBytes} max={user.hosted.quotaBytes} />}
          {!user.hosted.entitled && <p>A subscription or administrator grant enables saves. You can still open and delete existing copies.</p>}
        </section>}
        {(user.checkout || user.portal || !!user.offers?.length) && <section>
          <h3>Subscription</h3>
          {user.offers?.map(t => <div key={t.id} className="db-row">
            <div className="db-flex"><strong>{t.name}</strong><p>{t.dailyLimit} AI requests/day · {t.hostedMiB} MiB hosted</p></div>
            <button onClick={() => visit("checkout", t.id)}>Subscribe to {t.name}</button>
          </div>)}
          <div className="db-row">
            {user.checkout && <button onClick={() => visit("checkout")}>Subscribe with Stripe</button>}
            {user.portal && <button onClick={() => visit("portal")}>Manage billing</button>}
          </div>
        </section>}
        <section>
          <h3>Cloud Forests</h3>
          <p>Save a revision after editing. Opening a cloud revision creates a separate local copy. Changes stay local until you save again.</p>
          {current && <div className="db-save">
            <strong>{current.title}</strong>
            {current.project && <p>Linked to revision {current.revision} of “{current.project.title}”.</p>}
            {conflict && <p role="alert">A newer revision is available. Open it below or save a new copy.</p>}
            {bound && !conflict && <button className="primary" onClick={() => save(bound, true)}>Update cloud copy</button>}
            {destination && <div className="db-row">
              <select aria-label="Storage destination" className="db-flex" value={destination.id} onChange={e => choose(e.currentTarget.value)}>
                {writable.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>
              <button className={bound && !conflict ? "" : "primary"} onClick={() => save(destination, false)}>
                {current.project ? "Save a new copy" : "Save cloud copy"}
              </button>
            </div>}
            {!destination && <p>Connect storage below to save this Forest.</p>}
          </div>}
          {!projects.length && <p>No saved cloud Forests yet.</p>}
          {projects.map(p => <div key={p.id} className="db-row db-forest-row">
            <div className="db-flex"><strong>{p.title}</strong>
              <small>{connections.find(c => c.id === p.connection)?.label} · Revision {p.revision} · {size(p.bytes)}</small>
              <small>{new Date(p.updatedAt).toLocaleString()}</small>
            </div>
            <button onClick={() => open(p)}>Open copy</button>
            <button aria-label={"Delete cloud copy of " + p.title} onClick={() => void run("Deleting…", async () => {
              await removeCloudCopy(p); await update();
            })}>Delete</button>
          </div>)}
        </section>
        <section>
          <h3>Connected storage</h3>
          <p>Use your own storage for free. Each upload can be up to {size(user.uploadLimit)}.</p>
          {connections.filter(c => c.kind !== "hosted").map(c => <div key={c.id} className="db-row db-forest-row">
            <span className="db-flex">{c.label}</span>
            <button title="Remove cloud copies before disconnecting." disabled={projects.some(p => p.connection === c.id)}
              onClick={() => void run("Disconnecting…", async () => {
                await cloudJSON("connections/" + c.id, "DELETE"); await update();
              })}>Disconnect</button>
          </div>)}
          <div className="db-row">
            <button onClick={() => toggle(!adding)}>{adding ? "Cancel" : "Connect S3"}</button>
            {user.drive && <button onClick={() => visit("drive")}>Connect Google Drive</button>}
          </div>
          {adding && <S3Form endpoints={user.s3Endpoints} busy={!!busy} save={addS3} />}
        </section>
      </>}
    </fieldset>
  </>;
}

function show(reason?: string) {
  if (document.querySelector(".db-cloud")) return;
  const modal = sheet("Drawbridge Cloud", "db-cloud");
  const holder = element("div");
  modal.append(holder);
  const root = createRoot(holder);
  root.render(<Panel reason={reason} dismiss={() => modal.close()} />);
  modal.addEventListener("close", () => root.unmount(), { once: true });
  modal.showModal();
}
export function installCloud() {
  document.getElementById("cloud")!.onclick = () => show();
  window.addEventListener("drawbridge:cloud", () => show());
  const url = new URL(location.href);
  const reason = url.searchParams.get("cloud");
  if (reason && Object.hasOwn(returnMessages, reason)) {
    url.searchParams.delete("cloud");
    history.replaceState(history.state, "", url);
    show(reason);
  }
}
