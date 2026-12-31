"use client";

import "@assistant-ui/react-markdown/styles/dot.css";

import {
  type CodeHeaderProps,
  MarkdownTextPrimitive,
  normalizeMathDelimiters,
  type MarkdownTextPrimitiveProps,
  memoizeMarkdownComponents,
  useIsMarkdownCodeBlock,
} from "@assistant-ui/react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import type { Root, Element } from "hast";
import type { Paragraph, Root as MarkdownRoot } from "mdast";
import type { Math } from "mdast-util-math";
import type { Parent } from "unist";
import type { VFile } from "vfile";
import { type FC, memo, useMemo, useState } from "react";
import type { TextMessagePartProps } from "@assistant-ui/react";
import { CheckIcon, CopyIcon } from "lucide-react";

import { TooltipIconButton } from "@/renderer/components/tooltip-icon-button";
import { useCopyToClipboard } from "@/renderer/hooks/use-copy-to-clipboard";
import { cn } from "@/renderer/lib/utils";
import { inlineCitationMarkers, type InlineCitations } from "../chat/inline-citations";

type MarkdownTextProps = Partial<TextMessagePartProps> & {
  components?: Parameters<typeof memoizeMarkdownComponents>[0];
  sourceOffsets?: boolean;
  inlineCitations?: InlineCitations;
  componentsByLanguage?: MarkdownTextPrimitiveProps["componentsByLanguage"];
};

const isShallowEqual = (
  a: Record<string, unknown> | undefined,
  b: Record<string, unknown> | undefined,
) =>
  a !== undefined &&
  b !== undefined &&
  Object.keys(a).length === Object.keys(b).length &&
  Object.keys(b).every((key) => a[key] === b[key]);

const useShallowStable = <T extends Record<string, unknown> | undefined>(
  value: T,
): T => {
  const [stable, setStable] = useState(value);
  if (value !== stable && !isShallowEqual(stable, value)) {
    setStable(value);
    return value;
  }
  return stable;
};

function markSourceOffsets() {
  return (root: Root) => {
    function walk(parent: Root | Element) {
      for (const [index, child] of parent.children.entries()) {
        if (child.type === "element") {
          if (child.tagName === "pre" || child.tagName === "code" || child.tagName === "img") {
            const { start, end } = child.position ?? {};
            if (start?.offset !== undefined && end?.offset !== undefined) {
              const range = start.offset + ":" + end.offset;
              const code = child.tagName === "pre" ? child.children.find(node => node.type === "element" && node.tagName === "code") : child;
              const classes = code?.type === "element" ? code.properties.className : undefined;
              if (Array.isArray(classes) && classes.some(name => name === "language-math" || name === "math-inline")) {
                parent.children[index] = {
                  type: "element", tagName: child.tagName === "pre" ? "div" : "span",
                  properties: { dataSourceRange: range }, children: [child],
                };
              } else child.properties.dataSourceRange = range;
            }
          } else walk(child);
        } else if (child.type === "text") {
          const { start, end } = child.position ?? {};
          if (start?.offset === undefined || end?.offset === undefined) continue;
          parent.children[index] = {
            type: "element", tagName: "span",
            properties: { dataSourceRange: start.offset + ":" + end.offset },
            children: [child],
          };
        }
      }
    }
    walk(root);
  };
}

function standaloneDisplayMath() {
  return (root: MarkdownRoot, file: VFile) => {
    const source = String(file.value);
    function walk(parent: Parent) {
      for (const [index, child] of parent.children.entries()) {
        if (child.type === "paragraph") {
          const { children, position } = child as Paragraph;
          const formula = children[0];
          const offset = position?.start.offset;
          if (children.length === 1 && formula?.type === "inlineMath" && offset !== undefined && source.startsWith("$", offset)) {
            const display: Math = {
              type: "math", value: formula.value, position,
              data: { hName: "pre", hChildren: [{
                type: "element", tagName: "code", properties: { className: ["language-math", "math-display"] },
                children: [{ type: "text", value: formula.value }],
              }] },
            };
            parent.children[index] = display;
          }
        } else if ("children" in child) walk(child as Parent);
      }
    }
    walk(root);
  };
}

const markdownPlugins = [remarkGfm, remarkMath, standaloneDisplayMath];
const mathPlugins = [rehypeKatex];
const mathWithOffsets = [markSourceOffsets, rehypeKatex];

const MarkdownTextImpl: FC<MarkdownTextProps> = ({
  components,
  componentsByLanguage,
  sourceOffsets,
  inlineCitations,
}) => {
  const stableComponents = useShallowStable(components);
  const stableComponentsByLanguage = useShallowStable(componentsByLanguage);
  const markdownComponents = useMemo(() => {
    if (!stableComponents) return defaultComponents;
    return {
      ...defaultComponents,
      ...memoizeMarkdownComponents(stableComponents),
    };
  }, [stableComponents]);
  const rehypePlugins = useMemo<MarkdownTextPrimitiveProps["rehypePlugins"]>(() => inlineCitations
    ? [[inlineCitationMarkers, inlineCitations], markSourceOffsets, rehypeKatex]
    : sourceOffsets ? mathWithOffsets : mathPlugins, [inlineCitations, sourceOffsets]);

  return (
    <MarkdownTextPrimitive
      preprocess={normalizeMathDelimiters}
      remarkPlugins={markdownPlugins}
      rehypePlugins={rehypePlugins}
      disallowedElements={["img"]}
      className="aui-md"
      components={markdownComponents}
      componentsByLanguage={stableComponentsByLanguage}
      smooth={!sourceOffsets}
      defer={!sourceOffsets}
    />
  );
};

export const MarkdownText = memo(MarkdownTextImpl);

const CodeHeader: FC<CodeHeaderProps> = ({ language, code }) => {
  const { isCopied, copyToClipboard } = useCopyToClipboard();
  const onCopy = () => {
    if (!code || isCopied) return;
    copyToClipboard(code);
  };

  return (
    <div className="aui-code-header-root border-border/50 bg-muted/50 mt-3 flex items-center justify-between rounded-t-xl border border-b-0 px-3.5 py-1.5 text-xs">
      <span className="aui-code-header-language text-muted-foreground font-medium lowercase">
        {language}
      </span>
      <TooltipIconButton tooltip="Copy" onClick={onCopy}>
        {!isCopied && (
          <CopyIcon className="animate-in zoom-in-75 fade-in duration-150" />
        )}
        {isCopied && (
          <CheckIcon className="animate-in zoom-in-50 fade-in duration-200 ease-out" />
        )}
      </TooltipIconButton>
    </div>
  );
};

const defaultComponents = memoizeMarkdownComponents({
  h1: ({ className, ...props }) => (
    <h1
      className={cn(
        "aui-md-h1 mt-5 mb-2 scroll-m-20 text-xl font-semibold first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h2: ({ className, ...props }) => (
    <h2
      className={cn(
        "aui-md-h2 mt-5 mb-2 scroll-m-20 text-lg font-semibold first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h3: ({ className, ...props }) => (
    <h3
      className={cn(
        "aui-md-h3 mt-4 mb-1.5 scroll-m-20 text-base font-semibold first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h4: ({ className, ...props }) => (
    <h4
      className={cn(
        "aui-md-h4 mt-3.5 mb-1 scroll-m-20 text-base font-medium first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h5: ({ className, ...props }) => (
    <h5
      className={cn(
        "aui-md-h5 mt-3 mb-1 text-sm font-semibold first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h6: ({ className, ...props }) => (
    <h6
      className={cn(
        "aui-md-h6 mt-3 mb-1 text-sm font-medium first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  p: ({ className, ...props }) => (
    <p
      className={cn(
        "aui-md-p my-3 leading-relaxed first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  a: ({ className, ...props }) => (
    <a
      className={cn(
        "aui-md-a text-primary hover:text-primary/80 underline underline-offset-2",
        className,
      )}
      {...props}
    />
  ),
  blockquote: ({ className, ...props }) => (
    <blockquote
      className={cn(
        "aui-md-blockquote border-muted-foreground/30 text-muted-foreground my-3 border-s-2 ps-4",
        className,
      )}
      {...props}
    />
  ),
  ul: ({ className, ...props }) => (
    <ul
      className={cn(
        "aui-md-ul marker:text-muted-foreground my-3 ms-5 list-disc [&>li]:mt-1",
        className,
      )}
      {...props}
    />
  ),
  ol: ({ className, ...props }) => (
    <ol
      className={cn(
        "aui-md-ol marker:text-muted-foreground my-3 ms-5 list-decimal [&>li]:mt-1",
        className,
      )}
      {...props}
    />
  ),
  hr: ({ className, ...props }) => (
    <hr
      className={cn("aui-md-hr border-muted-foreground/20 my-3", className)}
      {...props}
    />
  ),
  table: ({ className, ...props }) => (
    <div className="aui-md-table-wrapper my-3 overflow-x-auto">
      <table
        className={cn(
          "aui-md-table w-full border-separate border-spacing-0",
          className,
        )}
        {...props}
      />
    </div>
  ),
  th: ({ className, ...props }) => (
    <th
      className={cn(
        "aui-md-th bg-muted px-3 py-1.5 text-start font-medium first:rounded-ss-lg last:rounded-se-lg [[align=center]]:text-center [[align=right]]:text-right",
        className,
      )}
      {...props}
    />
  ),
  td: ({ className, ...props }) => (
    <td
      className={cn(
        "aui-md-td border-muted-foreground/20 border-s border-b px-3 py-1.5 text-start last:border-e [[align=center]]:text-center [[align=right]]:text-right",
        className,
      )}
      {...props}
    />
  ),
  tr: ({ className, ...props }) => (
    <tr
      className={cn(
        "aui-md-tr m-0 border-b p-0 first:border-t [&:last-child>td:first-child]:rounded-es-lg [&:last-child>td:last-child]:rounded-ee-lg",
        className,
      )}
      {...props}
    />
  ),
  li: ({ className, ...props }) => (
    <li className={cn("aui-md-li leading-relaxed", className)} {...props} />
  ),
  strong: ({ className, ...props }) => (
    <strong
      className={cn("aui-md-strong font-semibold", className)}
      {...props}
    />
  ),
  sup: ({ className, ...props }) => (
    <sup
      className={cn("aui-md-sup [&>a]:text-xs [&>a]:no-underline", className)}
      {...props}
    />
  ),
  pre: ({ className, ...props }) => (
    <pre
      className={cn(
        "aui-md-pre border-border/50 bg-muted/30 overflow-x-auto rounded-t-none rounded-b-xl border border-t-0 p-3.5 text-[13px] leading-relaxed",
        className,
      )}
      {...props}
    />
  ),
  code: function Code({ className, ...props }) {
    const isCodeBlock = useIsMarkdownCodeBlock();
    return (
      <code
        className={cn(
          !isCodeBlock &&
            "aui-md-inline-code bg-muted rounded-md px-1.5 py-0.5 font-mono text-[0.85em]",
          className,
        )}
        {...props}
      />
    );
  },
  CodeHeader,
});
