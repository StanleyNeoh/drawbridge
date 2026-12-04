import { element, iconButton } from "./elements";

export function windowHeading(title: string, close: () => void) {
  const header = element("header", "wb-overlay-header");
  const dismiss = iconButton("Close", "close", close);
  header.append(element("h2", "wb-bar-title", title), dismiss);
  return header;
}
