import { renderResearchPreview, researchPreview } from "./preview";

interface PreviewOptions {
  text(): string;
  openLink(href: string): void;
  followAnchor(path: string): void;
}

export function createMarkdownPreview(panes: HTMLElement, options: PreviewOptions) {
  let article: HTMLElement | undefined;
  return {
    article: () => article,
    show() {
      if (article) return;
      article = researchPreview(options.text(), options.followAnchor, options.openLink);
      article.tabIndex = -1;
      panes.after(article);
      panes.hidden = true;
    },
    hide() {
      article?.remove();
      article = undefined;
      panes.hidden = false;
    },
    updateText(text: string) {
      if (article) renderResearchPreview(article, text, options.followAnchor, options.openLink);
    },
  };
}
