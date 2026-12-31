const ipcErrorPrefix = /^Error invoking remote method '[^']+': Error: /;

export function ipcErrorMessage(reason: unknown): string {
  return (reason instanceof Error ? reason.message : String(reason)).replace(ipcErrorPrefix, "");
}
