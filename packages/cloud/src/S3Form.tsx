import { useState, type FormEvent } from "react";
import type { S3Settings } from "./index";

export function S3Form({ endpoints, save, current, busy }: {
  endpoints: string[];
  save(value: S3Settings): void;
  current?: Omit<S3Settings, "accessKeyId" | "secretAccessKey"> | null;
  busy: boolean;
}) {
  const [endpoint, select] = useState(current?.endpoint ?? "");
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const field = (name: string) => String(data.get(name) ?? "").trim();
    const prefix = field("prefix").replace(/^\/+|\/+$/g, "");
    save({
      bucket: field("bucket"), region: field("region"), ...(prefix && { prefix }),
      ...(endpoint && { endpoint }), accessKeyId: field("accessKeyId"), secretAccessKey: field("secretAccessKey"),
      pathStyle: data.has("pathStyle"),
    });
  };
  return <form className="s3-form" onSubmit={submit} autoComplete="off">
    <label>Service<select value={endpoint} onChange={e => select(e.currentTarget.value)}>
      <option value="">Amazon S3</option>
      {endpoints.map(url => <option key={url} value={url}>{url}</option>)}
    </select></label>
    <label>Region<input required name="region" placeholder={endpoint ? "auto" : "us-east-1"} defaultValue={current?.region} /></label>
    <label>Bucket<input required name="bucket" defaultValue={current?.bucket} minLength={3} maxLength={63} /></label>
    <label>Folder prefix (optional)<input name="prefix" defaultValue={current?.prefix} placeholder="research" maxLength={160} /></label>
    <label>Access key ID<input required name="accessKeyId" autoComplete="off" spellCheck={false} /></label>
    <label>Secret access key<input required type="password" name="secretAccessKey" autoComplete="new-password" /></label>
    <label key={endpoint} className="s3-check"><input name="pathStyle" type="checkbox"
      defaultChecked={endpoint === current?.endpoint ? current.pathStyle ?? !!endpoint : !!endpoint} />Use path-style URLs</label>
    <p>Use credentials limited to reading, writing and deleting objects under this prefix. Drawbridge checks access with a temporary object and stores your credentials encrypted on the server.</p>
    <button className="primary" type="submit" disabled={busy}>Test and save connection</button>
  </form>;
}
