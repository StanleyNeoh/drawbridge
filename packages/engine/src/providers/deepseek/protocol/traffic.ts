import { terminalResponseEvent } from "../../chat/openai-stream";
import { requestId } from "../../chat/traffic";
import { responseHeaders } from "../../response-metadata";
import type { ResponseMetadataReader } from "../../traffic";
import { deepSeekUsage } from "./usage";

export const deepSeekTraffic: ResponseMetadataReader = {
  headers: responseHeaders,
  json: body => ({ requestId: requestId(body), usage: deepSeekUsage(body) }),
  event({ data, json }, url) {
    if (!url.pathname.endsWith("/responses")) return { ...deepSeekTraffic.json(json), terminal: data === "[DONE]" };
    const event = json as { type?: string; response?: unknown } | undefined | null;
    return {
      requestId: requestId(event?.response) ?? requestId(event),
      usage: deepSeekUsage(event),
      terminal: Boolean(event?.response) && terminalResponseEvent(event?.type),
    };
  },
};
