import type { Connection, WorkspaceLocation } from "../../../cloud/src/index";

const providers: Record<Connection["kind"], string> = {
  hosted: "Drawbridge Cloud",
  s3: "Personal S3",
  drive: "Google Drive",
};

export function workspaceLabel(location: WorkspaceLocation) {
  return location.kind === "local" ? "Local" : providers[location.provider];
}

export function storageLabel(connection: Connection) {
  const provider = providers[connection.kind];
  return connection.kind === "s3" || (connection.kind === "hosted" && connection.label !== "Drawbridge workspace")
    ? provider + " · " + connection.label : provider;
}

// Older services expose the original hosted grant at the account level.
export function canWrite(connection: Connection, entitled: boolean) {
  return connection.kind !== "hosted" || (connection.writable ?? entitled);
}
