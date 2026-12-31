/** Android WebViews deliver JSON to Tauri. Encode in multiples of three
 * so only the last chunk can have padding, even on older WebViews. */
export function archivePayload(bytes: Uint8Array, android: boolean) {
  if (!android) return bytes;
  const chunk = 3 * 8192;
  let archive = "";
  for (let i = 0; i < bytes.length; i += chunk) {
    archive += btoa(String.fromCharCode(...bytes.subarray(i, i + chunk)));
  }
  return { archive };
}
