import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";
import type { Profile } from "../../../cloud/src/index";
import { CloudError, cloudJSON, pendingAccess, profile, signIn, signOut } from "./cloud";
import { element, sheet } from "./dialogs";
import { native } from "./runtime";

function Credentials({ onSubmit }: {
  onSubmit(mode: "login" | "register", email: string, password: string): void;
}) {
  const [register, setRegister] = useState(false);
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    onSubmit(register ? "register" : "login", String(fields.get("email")).trim(), String(fields.get("password")));
  };
  return <>
    <p>Sign in to use Drawbridge AI and manage your plan. Your Forests stay on this device.</p>
    <form className="db-login" onSubmit={submit}>
      <label>Email<input type="email" required name="email" autoComplete="email" maxLength={254} /></label>
      <label>Password<input type="password" required name="password" minLength={12} maxLength={256}
        autoComplete={register ? "new-password" : "current-password"} /></label>
      {register && <small>Use at least 12 characters. We’ll email you a code to confirm your address.</small>}
      <div className="db-row">
        <button className="primary" type="submit">{register ? "Create account" : "Sign in"}</button>
        <button type="button" onClick={() => setRegister(!register)}>{register ? "Back to sign in" : "Register"}</button>
      </div>
    </form>
  </>;
}

function ConfirmEmail({ confirmation, review, verify, resend }: {
  confirmation: NonNullable<Profile["confirmation"]>;
  review: boolean;
  verify(code: string): void;
  resend(): void;
}) {
  const [wait, setWait] = useState(confirmation.retryAfter);
  useEffect(() => {
    setWait(confirmation.retryAfter);
    if (!confirmation.retryAfter) return;
    const until = Date.now() + confirmation.retryAfter * 1000;
    const timer = window.setInterval(() => {
      const remaining = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      setWait(remaining);
      if (!remaining) window.clearInterval(timer);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [confirmation]);
  return <section>
    <h3>Confirm your email</h3>
    <p>{confirmation.codeSent
      ? "Enter the six-digit code from your latest Drawbridge email. It expires in 10 minutes."
      : "Request a new code to confirm your email and continue."}</p>
    {review && <p>After confirmation, an administrator must approve your account before you can use Drawbridge AI.</p>}
    <form onSubmit={event => {
      event.preventDefault();
      verify(String(new FormData(event.currentTarget).get("code")));
    }}>
      {confirmation.codeSent && <label>Confirmation code
        <input name="code" inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9]{6}" maxLength={6} />
      </label>}
      <div className="db-row">
        {confirmation.codeSent && <button type="submit" className="primary">Confirm email</button>}
        <button type="button" disabled={wait > 0} onClick={event => { event.currentTarget.form?.reset(); resend(); }}>
          {wait > 0 ? "Resend code in " + (wait > 60 ? Math.ceil(wait / 60) + " min" : wait + "s") : "Resend code"}
        </button>
      </div>
    </form>
  </section>;
}

const returnMessages: Record<string, string> = {
  checkout: "Checkout complete. Refresh after Stripe confirms your payment.",
  canceled: "Checkout canceled.", billing: "Refresh to see your current access.",
};

function AccessDescription({ access }: { access: Profile["account"]["access"] }) {
  return <>
    <small>{({ manual: "Administrator assignment", pass: "Fixed-term pass", subscription: "Subscription",
      default: "Default group" })[access.source]}
      {access.endsAt && " until " + new Date(access.endsAt).toLocaleString()}
      {access.nextGroup && " · Then " + access.nextGroup + (access.source === "subscription" ? " unless renewed" : "")}</small>
    {access.source === "manual" && access.commercial && <small>{access.commercial.name} {access.commercial.kind === "pass" ? "pass" : "billing period"} ends {" "}
      {new Date(access.commercial.endsAt).toLocaleString()}. The assignment does not pause it.</small>}
  </>;
}

function Panel({ reason }: { reason?: string }) {
  const [user, setUser] = useState<Profile>();
  const defaultChoice = user?.ai.choices.find(choice => choice.id === user.ai.defaultModelId);
  const [busy, progress] = useState("Checking account…");
  const [error, fail] = useState("");
  const [message, inform] = useState(reason && returnMessages[reason] || "");
  const [external, link] = useState<{ url: string; name: string }>();
  const [activeAI, setAI] = useState(false);
  const last = useRef(0);
  const status = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (error || external) status.current?.scrollIntoView({ block: "nearest" });
  }, [error, external]);
  async function run(label: string, task: () => Promise<void>) {
    const generation = ++last.current;
    progress(label);
    fail("");
    if (generation > 1) inform("");
    link(undefined);
    try {
      await task();
    } catch (e) {
      if (generation !== last.current) return;
      if (e instanceof CloudError && e.status === 401) setUser(undefined);
      fail(e instanceof Error ? e.message : "Cloud operation failed.");
    } finally { if (generation === last.current) progress(""); }
  }
  async function update(current?: Profile) {
    setUser(current ?? await profile());
    setAI((await window.drawbridge.getModel()).model === "drawbridge-cloud");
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
      setUser(undefined);
      inform("Signed out. Your local files remain on this device.");
    });
  }

  function visit(...[type, plan]: ["portal"] | ["checkout", string]) {
    void run("Preparing secure link…", async () => {
      const url = (await cloudJSON<{ url: string }>("billing/" + type +
          (type === "checkout" ? "?plan=" + encodeURIComponent(plan) : ""), "POST")).url;
      const trusted = ["https://checkout.stripe.com", "https://billing.stripe.com"];
      if (!trusted.includes(new URL(url).origin)) throw new Error("Unexpected link destination.");
      if (native) {
        await (await import("@tauri-apps/plugin-opener")).openUrl(url);
        inform("Finish in your browser, then refresh this panel.");
      } else link({ url, name: "Continue to Stripe" });
    });
  }
  const refresh = () => void run("Refreshing…", () => update());
  function verify(code: string) {
    void run("Confirming email…", async () => {
      try { await cloudJSON("me/verify-email", "POST", { code }); }
      catch (error) {
        if (error instanceof CloudError && error.status === 410) await update();
        throw error;
      }
      await update();
      inform("Email confirmed.");
    });
  }
  function resend() {
    void run("Sending a new code…", async () => {
      try { await cloudJSON("me/resend-verification", "POST"); }
      catch (error) {
        if (error instanceof CloudError && error.retryAfter && user?.confirmation) {
          setUser({ ...user, confirmation: { ...user.confirmation, retryAfter: error.retryAfter } });
        }
        throw error;
      }
      await update();
      inform("A new confirmation code is on its way. Use the latest email.");
    });
  }

  return <>
    <div ref={status} className="db-notice">
      <div role="status">{busy || message}</div>
      {error && <div role="alert" className="db-alert">{error}</div>}
      {external && <p><a className="db-link" href={external.url} target="_blank" rel="noopener noreferrer">{external.name} ↗</a>
        {" · "}Refresh here when finished.</p>}
    </div>
    <fieldset disabled={!!busy} className="db-cloud-content">
      {!user && !busy && <Credentials onSubmit={(action, email, password) =>
        void run(action === "login" ? "Signing in…" : "Creating account…", async () => {
          const current = await signIn(action, email, password);
          await update(current);
          if (action === "register" && current.confirmation && !current.confirmation.codeSent) {
            fail("Your account was created, but we couldn’t send your code. Try again in a minute.");
          }
        })} />}
      {user && <>
        <section className="db-row">
          <div className="db-flex"><strong>{user.account.email} · {user.account.access.groupName}</strong>
            <AccessDescription access={user.account.access} />
          </div>
          <div className="db-row">
            <button onClick={refresh}>Refresh</button>
            <button onClick={logout}>Sign out</button>
          </div>
        </section>
        {user.confirmation ? <ConfirmEmail key={user.account.id} confirmation={user.confirmation}
          review={user.account.approval === "pending"} verify={verify} resend={resend} /> :
        user.account.approval === "pending" ? <section>
          <h3>Awaiting approval</h3>
          <p>{pendingAccess(user)} Choose <strong>Refresh</strong> to check again.</p>
        </section> : <section>
          <h3>Drawbridge AI</h3>
          {!!user.ai.choices.length && (user.ai.choices.length > 1 || !defaultChoice) &&
          <label>Drawbridge AI model
            <select value={user.ai.preferred ?? ""} onChange={event => {
              const id = event.target.value || null;
              void run("Changing model…", async () => {
                await cloudJSON("me/model", "PUT", { id });
                await update();
                inform("Drawbridge AI model updated for this account.");
              });
            }}>
              <option value="">Group default · {defaultChoice ? defaultChoice.name + " · " + defaultChoice.model : "Unavailable"}</option>
              {user.ai.choices.map(p => <option key={p.id} value={p.id}>{p.name} · {p.model} · {p.destination}</option>)}
            </select>
          </label>}
          {user.ai.available ? <>
            <p>{user.ai.model} · {user.account.requestsToday} of {user.ai.limit} requests used today · Resets at midnight UTC</p>
            <small>Up to {user.account.access.requestsPerMinute} requests per minute across all models</small>
            {user.ai.choices.filter(p => p.dailyCap || p.requestsPerMinute).map(p => <small key={p.id}>
              {p.name} · {p.model}
              {p.dailyCap && <> · {p.requestsToday ?? 0} of {p.dailyCap} used today</>}
              {p.requestsPerMinute && <> · {p.requestsPerMinute} per minute</>}
            </small>)}
            <p>Drawbridge sends your question, branch history and permitted text evidence to {user.ai.provider} through its server.</p>
            <button onClick={() => void run("Switching Model…", () => selectAI(!activeAI))}>
              {activeAI ? "Switch to Local mock" : "Use Drawbridge AI"}
            </button>
          </> : <p>Drawbridge AI is unavailable for this account.</p>}
        </section>}
        {(user.portal || !!user.pricing.length) && <section>
          <h3>Plans and billing</h3>
          {user.account.access.source === "manual" && !!user.pricing.length && <p>
            The paid period starts on confirmation. Your administrator assignment takes priority until it ends.
          </p>}
          {user.pricing.map(o => <div key={o.id} className="db-row db-offer">
            <div className="db-flex"><strong>{o.name} · {o.price}</strong>
              {o.description && <small>{o.description}</small>}
              <small>{o.dailyLimit} AI requests/day</small>
              {o.billing === "one_time" && <small>One payment · No automatic renewal</small>}
            </div>
            <button onClick={() => visit("checkout", o.id)}>{o.billing === "one_time" ? "Buy " : "Subscribe to "}{o.name}</button>
          </div>)}
          <div className="db-row">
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
  root.render(<Panel reason={reason} />);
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
