import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import { appOrigin, type Connection, type Profile, type Project, type S3Settings } from "../../../cloud/src/index";
import { S3Form } from "../../../cloud/src/S3Form";
import { CloudError, cloudJSON, profile, signIn, signOut } from "./cloud";
import { cloneToLocal, cloneToRemote, cloudLibrary, createRemote, openRemote, removeRemote, type CloudLibrary } from "./cloud-library";
import { remoteForest, onRemoteChange, size } from "./remote-forest";
import { canWrite, storageLabel } from "../shared/workspace-location";
import { activeRoot } from "./library";
import { closeRemoteForest } from "./client";
import { save } from "../host/ipc/workspace-flush";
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
  checkout: "Checkout complete. Refresh after Stripe confirms your payment.",
  canceled: "Checkout canceled.", billing: "Refresh to see your current access.",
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
  const [creating, setCreating] = useState(false);
  const [, rerender] = useState(0);
  useEffect(() => onRemoteChange(() => rerender(n => n + 1)), []);
  const remote = remoteForest(activeRoot());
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
      remote?.project.connection ?? value.connections.find(c => canWrite(c, value.profile.hosted.entitled))?.id ?? "");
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
      if (remote && !await closeRemoteForest(remote.root)) return;
      if ((await window.drawbridge.getModel()).model === "drawbridge-cloud") await selectAI(false);
      await signOut();
      setLibrary(undefined);
      toggle(false);
      inform("Signed out. Your local files remain on this device.");
    });
  }

  function visit(type: "drive" | "checkout" | "portal", offer?: string) {
    void run("Preparing secure link…", async () => {
      const url = type === "drive" && native ? appOrigin + "/?cloud=drive" :
        (await cloudJSON<{ url: string }>(type === "drive" ? "drive" : "billing/" + type +
          (offer ? (library?.profile.pricing ? "?offer=" : "?tier=") + encodeURIComponent(offer) : ""), "POST")).url;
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

  function cloneRemote(connection: Connection) {
    void run("Cloning to remote storage…", async () => {
      const project = await cloneToRemote(library!, connection);
      if (project) {
        await update();
        inform("Cloned “" + project.title + "” to " + storageLabel(connection) + ". The local Forest stays open.");
      }
    }, true);
  }
  function cloneLocal(project: Project) {
    void run("Cloning to this device…", async () => {
      const name = await cloneToLocal(remote?.project.id === project.id ? remote.profile : library!.profile, project);
      inform("Cloned “" + name + "” to this device. Choose Open forest to edit the independent local Forest.");
    }, true);
  }
  function open(project: Project) {
    void run("Opening remote Forest…", async () => {
      if (await openRemote(library!, project)) dismiss();
    }, true);
  }
  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const title = String(new FormData(event.currentTarget).get("title"));
    void run("Creating remote Forest…", async () => {
      if (await createRemote(library!.profile, destination!, title)) dismiss();
      else await update();
    }, true);
  }
  function closeRemote() {
    void run("Closing remote Forest…", async () => {
      if (remote && await closeRemoteForest(remote.root)) dismiss();
    });
  }
  const { current, profile: user, connections = [], projects = [] } = library ?? {};
  const writable = connections.filter(c => canWrite(c, !!user?.hosted.entitled));
  const readOnly = remote && library && !writable.some(c => c.id === remote.project.connection);
  const access = user?.account.access;
  const group = access?.groupName ?? user?.account.tier;
  const destination = writable.find(c => c.id === target) ?? writable[0];
  const latest = projects.find(p => p.id === remote?.project.id);
  const conflict = remote && latest && latest.revision > remote.project.revision;
  const refresh = () => void run("Refreshing…", () => update());

  return <>
    <div ref={status} className="db-notice">
      <div role="status">{busy || message}</div>
      {error && <div role="alert" className="db-alert">{error}</div>}
      {external && <p><a className="db-link" href={external.url} target="_blank" rel="noopener noreferrer">{external.name} ↗</a>
        {" · "}Refresh here when finished.</p>}
    </div>
    <fieldset disabled={!!busy} className="db-cloud-content">
      {remote && <section className="db-save">
        <h3>{remote.project.title}</h3>
        <p>Remote · {storageLabel(remote.connection)} · Revision {remote.project.revision} · {remote.status}</p>
        {conflict && <p role="alert">A newer revision is available. Clone your edits to this device before reopening.</p>}
        {remote.error && <p role="alert" className="db-alert">{remote.error}</p>}
        {readOnly && <p role="alert">This destination is now read-only. Clone your edits to this device to keep them.</p>}
        <div className="db-row">
          {!conflict && <button className="primary" disabled={remote.saving || !!readOnly} onClick={() => void run("Saving remote Forest…", async () => {
            if (!await save()) throw new Error("Finish saving the current document first.");
            await remote.flush();
            inform("Saved revision " + remote.project.revision + ".");
          }, true)}>{remote.error ? "Retry save" : "Save now"}</button>}
          {conflict && !readOnly && <button onClick={() => open(latest)}>Open latest revision</button>}
          <button onClick={() => cloneLocal(remote.project)}>Clone to local</button>
          <button onClick={closeRemote}>Close remote Forest</button>
        </div>
      </section>}
      {!user && !busy && <Credentials onSubmit={(action, email, password) =>
        void run(action === "login" ? "Signing in…" : "Creating account…", async () => update(await signIn(action, email, password)))} />}
      {user && <>
        <section className="db-row">
          <div className="db-flex"><strong>{user.account.email}{group && " · " + group}</strong>
            {access && <small>{({ manual: "Administrator assignment", pass: "Fixed-term pass", subscription: "Subscription",
              legacy: "Hosted subscription", default: "Default group" })[access.source]}
              {access.endsAt && " until " + new Date(access.endsAt).toLocaleString()}
              {access.nextGroup && " · Then " + access.nextGroup + (access.source === "subscription" || access.source === "legacy" ? " unless renewed" : "")}</small>}
            {access?.source === "manual" && access.commercial && <small>{access.commercial.name} {access.commercial.kind === "pass" ? "pass" : "billing period"} ends {" "}
              {new Date(access.commercial.endsAt).toLocaleString()}. The assignment does not pause it.</small>}
          </div>
          <button onClick={refresh}>Refresh</button><button onClick={logout}>Sign out</button>
        </section>
        <section>
          <h3>Remote Forests</h3>
          <p>Edits save to the remote location. Cloning creates an independent Forest with no further connection to the original.</p>
          {destination && <div className="db-save">
            <label>{remote ? "Location for new Forests" : "Remote location"}
              <select value={destination.id} onChange={e => choose(e.currentTarget.value)}>
                {writable.map(c => <option key={c.id} value={c.id}>{storageLabel(c)}</option>)}
              </select>
            </label>
            {current?.location.kind === "local" && <div className="db-row">
              <div className="db-flex"><strong>{current.title}</strong><small>Local · On this device</small></div>
              <button onClick={() => cloneRemote(destination)}>Clone to remote</button>
            </div>}
            {creating ? <form onSubmit={create}>
              <label>Remote Forest name<input name="title" maxLength={160} required autoFocus /></label>
              <div className="db-row">
                <button type="submit" className="primary">Create remote Forest</button>
                <button type="button" onClick={() => setCreating(false)}>Cancel</button>
              </div>
            </form> : <div className="db-row"><button className="primary" onClick={() => setCreating(true)}>New remote Forest</button></div>}
          </div>}
          {!destination && <p>Connect storage below to create a remote Forest or clone a local one.</p>}
          {!projects.length && <p>No remote Forests yet.</p>}
          {projects.filter(p => p.id !== remote?.project.id).map(p => {
            const connection = connections.find(c => c.id === p.connection)!;
            return <div key={p.id} className="db-row db-forest-row">
              <div className="db-flex"><strong>{p.title}</strong>
                <small>{storageLabel(connection)} · Revision {p.revision} · {size(p.bytes)}{!writable.includes(connection) && " · Read-only"}</small>
                <small>{new Date(p.updatedAt).toLocaleString()}</small>
              </div>
              {writable.includes(connection) && <button onClick={() => open(p)}>Open remote</button>}
              <button onClick={() => cloneLocal(p)}>Clone to local</button>
              <button aria-label={"Delete remote Forest " + p.title} onClick={() => void run("Deleting…", async () => {
                await removeRemote(user, p); await update();
              })}>Delete</button>
            </div>;
          })}
        </section>
        <section>
          <h3>Connected storage</h3>
          <p>Use your own storage for free. Each upload can be up to {size(user.uploadLimit)}.</p>
          {connections.filter(c => c.kind !== "hosted").map(c => <div key={c.id} className="db-row db-forest-row">
            <span className="db-flex">{storageLabel(c)}</span>
            <button title="Remove remote Forests before disconnecting." disabled={projects.some(p => p.connection === c.id)}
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
              <option value="">Group default · {user.ai.choices.find(p => p.id === user.ai.defaultProviderId)?.name ?? "Unavailable"}</option>
              {user.ai.choices.map(p => <option key={p.id} value={p.id}>{p.name} · {p.model} · {p.destination}</option>)}
            </select>
          </label>}
          {user.ai.available ? <>
            <p>{user.ai.model} · {user.account.requestsToday} of {user.ai.limit} requests used today · Resets at midnight UTC</p>
            {access && <small>Up to {access.requestsPerMinute} requests per minute across all Models</small>}
            {user.ai.choices?.filter(p => p.dailyCap).map(p => <small key={p.id}>
              {p.name} · {p.requestsToday ?? 0} of {p.dailyCap} Model requests used today
            </small>)}
            <p>Drawbridge sends your question, branch history and permitted text evidence to {user.ai.provider ?? "OpenAI"} through its server.</p>
            <button onClick={() => void run("Switching Model…", () => selectAI(!activeAI))}>
              {activeAI ? "Switch to Local mock" : "Use Drawbridge AI"}
            </button>
          </> : <p>Drawbridge AI is unavailable for this account.</p>}
        </section>
        {user.hosted.available && <section>
          <h3>Hosted storage</h3>
          <p>{size(user.account.usedBytes)} used{user.hosted.entitled && " · " + size(user.hosted.quotaBytes) + " shared quota"}
            {user.account.subscription && " · " + user.account.subscription}
            {user.account.hostedGrant && " · Granted by administrator"}</p>
          {user.hosted.entitled && <progress aria-label="Hosted storage used" value={user.account.usedBytes} max={user.hosted.quotaBytes} />}
          {connections.filter(c => c.kind === "hosted").map(c => <small key={c.id}>
            {c.label} · {size(c.usedBytes ?? user.account.usedBytes)}{c.limitBytes ? " of " + size(c.limitBytes) : ""}
            {c.writable === false && " · Read-only"}
          </small>)}
          {!user.hosted.entitled && <p>Hosted access enables saves. You can still clone existing Forests to this device or delete them.</p>}
        </section>}
        {(user.checkout || user.portal || !!user.pricing?.length || !!user.offers?.length) && <section>
          <h3>Plans and billing</h3>
          {access?.source === "manual" && !!user.pricing?.length && <p>
            The paid period starts on confirmation. Your administrator assignment takes priority until it ends.
          </p>}
          {user.pricing?.map(o => <div key={o.id} className="db-row db-forest-row">
            <div className="db-flex"><strong>{o.name} · {o.price}</strong>
              <small>{o.dailyLimit} AI requests/day · {o.hostedMiB} MiB hosted</small>
              {o.kind === "pass" && <small>One payment · No automatic renewal</small>}
            </div>
            <button onClick={() => visit("checkout", o.id)}>{o.kind === "pass" ? "Buy " : "Subscribe to "}{o.name}</button>
          </div>)}
          {!user.pricing && user.offers?.map(t => <div key={t.id} className="db-row">
            <div className="db-flex"><strong>{t.name}</strong><p>{t.dailyLimit} AI requests/day · {t.hostedMiB} MiB hosted</p></div>
            <button onClick={() => visit("checkout", t.id)}>Subscribe to {t.name}</button>
          </div>)}
          <div className="db-row">
            {user.checkout && <button onClick={() => visit("checkout")}>Subscribe with Stripe</button>}
            {user.portal && <button onClick={() => visit("portal")}>Manage billing</button>}
          </div>
        </section>}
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
  const badge = document.getElementById("workspace-location")!;
  const render = () => {
    const root = activeRoot();
    const remote = remoteForest(root);
    badge.hidden = !root;
    badge.textContent = !root ? "" : remote ? remote.label + " · " + remote.status : "Local";
    badge.dataset.location = remote ? "remote" : "local";
    badge.toggleAttribute("data-error", !!remote?.error);
    badge.title = remote?.error || (remote ? "Remote · " + storageLabel(remote.connection) : "Local · On this device");
  };
  onRemoteChange(render);
  window.addEventListener("drawbridge:forest-opened", render);
  window.addEventListener("drawbridge:forest-closed", render);
  render();
  badge.onclick = () => show();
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
