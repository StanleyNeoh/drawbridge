type PublicEnvironment = Record<string, string | undefined>;
export const defaultCloudOrigin = "https://cloud-drawbridge.ankvale.com";

// Accept literal origins only. This code also runs in Nginx's JavaScript
// interpreter, which has no URL class. Never echo a rejected setting's value.
export function publicOrigin(value: string, setting: string) {
  const match = /^(https?):\/\/(\[::1\]|[a-z0-9.-]+)(?::(\d{1,5}))?\/?$/i.exec(value);
  const invalid = () => new Error(`${setting} must be an absolute URL without credentials, a path, a query or a fragment.`);
  if (!match) throw invalid();
  const protocol = match[1].toLowerCase();
  const host = match[2].toLowerCase();
  const port = match[3] === undefined ? undefined : Number(match[3]);
  if (port !== undefined && (port < 1 || port > 65535)) throw invalid();
  if (host !== "[::1]") {
    const labels = host.split(".");
    if (host.length > 253 || labels.some(label => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) throw invalid();
    // Reject abbreviated and non-decimal IP spellings that browsers rewrite.
    if (/^(?:\d+|0x[0-9a-f]+)$/.test(labels[labels.length - 1]) &&
        (labels.length !== 4 || labels.some(label => !/^(?:0|[1-9]\d{0,2})$/.test(label) || Number(label) > 255))) throw invalid();
  }
  if (protocol === "http" && !["localhost", "127.0.0.1", "[::1]"].includes(host)) {
    throw new Error(`${setting} must use HTTPS except on loopback.`);
  }
  const defaultPort = protocol === "https" ? 443 : 80;
  return protocol + "://" + host + (port && port !== defaultPort ? ":" + port : "");
}

// Empty metadata lets a static export follow the browser's loopback hostname.
export function webOrigins(env: PublicEnvironment) {
  return {
    appOrigin: env.PUBLIC_APP_URL ? publicOrigin(env.PUBLIC_APP_URL, "PUBLIC_APP_URL") : "",
    cloudOrigin: env.PUBLIC_CLOUD_URL ? publicOrigin(env.PUBLIC_CLOUD_URL, "PUBLIC_CLOUD_URL") : "",
  };
}

export function clientOrigins(env: PublicEnvironment, localHost?: string) {
  const configured = webOrigins(env);
  return {
    appOrigin: configured.appOrigin || (localHost ? `http://${localHost}:3000` : "https://app-drawbridge.ankvale.com"),
    cloudOrigin: configured.cloudOrigin || (localHost ? `http://${localHost}:3001` : defaultCloudOrigin),
  };
}

// The WebView runs on localhost in `tauri dev`, even when Cloud is hosted.
// Both modes must compile the same API origin into the page and HTTP scope.
export function nativeClient(env: PublicEnvironment) {
  const { appOrigin, cloudOrigin } = clientOrigins(env);
  return {
    metadata: { "drawbridge-app": appOrigin, "drawbridge-cloud": cloudOrigin },
    capability: {
      identifier: "cloud",
      windows: ["main"],
      permissions: [{ identifier: "http:default", allow: [{ url: cloudOrigin + "/api/*" }] }],
    },
  };
}
