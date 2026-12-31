import { isGpt41 } from "../../shared/model-catalog";

// Local estimates, not tokenizer counts. See shared/README.md for assumptions.
export function requestSizeIssue(body: Record<string, unknown>): string | undefined {
  const budget = isGpt41(body.model) ? 1_000_000 : 128_000;
  const reply = typeof body.max_tokens === "number" ? body.max_tokens : 8192;
  let media = 0;
  const text = JSON.stringify(body, function (field, value: unknown) {
    if (field === "file_id" && typeof value === "string") media += 16_384;
    // Base64 transport length does not measure visual context. Keep ordinary message strings intact.
    if (typeof value === "string" && ((field === "data" && this.type === "base64") ||
      ((field === "url" || field === "image_url") && value.startsWith("data:image/")))) {
      media += 4096;
      return "";
    }
    return value;
  });
  const estimate = Math.ceil(Buffer.byteLength(text) / 2) + media + reply;
  if (estimate > budget) {
    return `This request is too large (estimated ${estimate} tokens including the reply, budget ${budget}). ` +
      "Use fewer pages or attachments, shorten the document or start a new Conversation.";
  }
}
