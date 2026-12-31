// Extract only the answer from an unfinished structured reply; incomplete escape sequences wait for the next frame.
export function partialAnswerText(text: string, structured: boolean, hosted: boolean) {
  if (structured) {
    const match = /(?:^|[,{])\s*"answerMarkdown"\s*:\s*"((?:[^"\\]|\\(?:["\\/bfnrt]|u[\da-f]{4}))*)/i.exec(text);
    if (!match) return "";
    try { return JSON.parse('"' + match[1] + '"') as string; }
    catch { return ""; }
  }
  if (!hosted) return text;
  // Hosted replies append metadata. Hold back a possible opening delimiter until it is complete.
  const marker = "<drawbridge>";
  const start = text.indexOf(marker);
  if (start >= 0) return text.slice(0, start).trimEnd();
  for (let length = marker.length - 1; length > 0; length--) {
    if (text.endsWith(marker.slice(0, length))) return text.slice(0, -length).trimEnd();
  }
  return text;
}
