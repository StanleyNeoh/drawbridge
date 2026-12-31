import { chatTimeoutMs, responseChunks } from "./response-body";

export async function* serverEvents(body: ReadableStream<Uint8Array>, signal: AbortSignal) {
  const decoder = new TextDecoder();
  let line = "";
  let afterCR = false;
  let data: string[] = [];
  let bytes = 0;
  for await (const chunk of responseChunks(body, signal, chatTimeoutMs)) {
    bytes += chunk.byteLength;
    if (bytes > 8 * 1024 * 1024) throw new Error("The model response exceeded the stream limit");
    const decoded = decoder.decode(chunk, { stream: true });
    if (!decoded) continue;
    const text = afterCR && decoded.startsWith("\n") ? decoded.slice(1) : decoded;
    afterCR = decoded.endsWith("\r");
    let start = 0;
    for (const delimiter of text.matchAll(/\r\n|\r|\n/g)) {
      line += text.slice(start, delimiter.index);
      if (line === "data") data.push("");
      else if (line.startsWith("data:")) data.push(line.slice(5).replace(/^ /, ""));
      else if (!line && data.length) {
        yield data.join("\n");
        data = [];
      }
      line = "";
      start = delimiter.index + delimiter[0].length;
    }
    line += text.slice(start);
  }
}
