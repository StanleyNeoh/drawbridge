export { dequal as isDeepStrictEqual } from "dequal";

export function isUtf8(data: Uint8Array) {
  try { new TextDecoder("utf-8", { fatal: true }).decode(data); return true; }
  catch { return false; }
}

export function setTimeout(milliseconds: number) {
  return new Promise<void>(resolve => globalThis.setTimeout(resolve, milliseconds));
}
