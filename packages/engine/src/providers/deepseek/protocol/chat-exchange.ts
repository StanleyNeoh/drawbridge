import type { ChatProviderAnswer, ChatProviderRequest, ProviderReply } from "../../../shared/provider-contracts";
import { exchangeChat as exchange, type ChatProtocol, type ChatTransport as SharedChatTransport } from "../../chat/exchange";
import { deepSeekImageContext } from "./image-context";
export type DeepSeekTransport = SharedChatTransport["transport"];
export type ChatTransport = Omit<SharedChatTransport, "provider" | "baseUrl">;

export async function exchangeChat<Payload>(request: ChatProviderRequest, signal: AbortSignal, options: ChatTransport,
  encode: (key: string, context: ReturnType<typeof deepSeekImageContext>) => ChatProtocol<Payload>,
): Promise<ProviderReply<ChatProviderAnswer>> {
  if (signal.aborted) return { status: "canceled" };
  const context = deepSeekImageContext(request, options.model);
  if (context.blocked) return { status: "completed", answer: {
    text: "This model cannot read the selected image. Choose DeepSeek Flash or select text.", citations: [],
  } };
  return exchange(request, signal, { ...options, provider: "deepseek", baseUrl: "https://api.deepseek.com/" },
    key => encode(key, context));
}

const dayParts = new Intl.DateTimeFormat("en-US", { year: "numeric", month: "2-digit", day: "2-digit", weekday: "long" });
export function latestReminder(now = new Date()) {
  const fields = Object.fromEntries(dayParts.formatToParts(now).map(part => [part.type, part.value]));
  return { role: "latest_reminder", content: `${fields.year}-${fields.month}-${fields.day},${fields.weekday},,App,English` };
}
