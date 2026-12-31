import { Input, Select } from "@fluentui/react-components";
import {
  BookmarkOffRegular, BookmarkRegular, ChatRegular, ChevronLeftRegular, ChevronRightRegular, CropRegular, SettingsRegular,
} from "@fluentui/react-icons";
import { useLayoutEffect, useRef, useState } from "react";
import type { PdfWheelMode } from "./pdf-wheel";
import { ReaderAction } from "./reader-chrome";

type PdfToolbarProps = {
  page: number;
  pageCount: number;
  scales: readonly number[];
  scale: number;
  wheelMode: PdfWheelMode;
  bookmarks: ReadonlySet<number>;
  regionMode: boolean;
  canAsk: boolean;
  changePage(page: number): number;
  changeScale(scale: number): void;
  changeWheelMode(mode: PdfWheelMode): void;
  toggleBookmark(): void;
  toggleRegion(): void;
  ask(): void;
  context(origin: HTMLButtonElement): void;
};

export function PdfToolbar({ page, pageCount, scales, scale, wheelMode, bookmarks, regionMode, canAsk,
  changePage, changeScale, changeWheelMode, toggleBookmark, toggleRegion, ask, context }: PdfToolbarProps) {
  const pageControl = useRef<HTMLInputElement>(null);
  const [pageText, setPageText] = useState(String(page));
  useLayoutEffect(() => {
    const input = pageControl.current;
    if (!input) return;
    // Commit on a native change so typing a multi-digit page number leaves the viewport in place until confirmed.
    const change = () => { setPageText(String(changePage(input.valueAsNumber))); };
    input.addEventListener("change", change);
    return () => input.removeEventListener("change", change);
  }, [changePage]);
  useLayoutEffect(() => setPageText(String(page)), [page]);

  const bookmarked = bookmarks.has(page);
  return <>
    <div className="db-reader-controls" role="group" aria-label="Page navigation">
      <ReaderAction label="Previous page" icon={<ChevronLeftRegular />} disabled={page <= 1} onClick={() => changePage(page - 1)} />
      <Input className="db-reader-page-input" ref={pageControl} size="small" type="number" aria-label="Page number"
        value={pageText} onChange={(_, data) => setPageText(data.value)} min={1} max={pageCount || undefined} disabled={!pageCount} />
      <span className="wb-page-number">{pageCount ? "/ " + pageCount : ""}</span>
      <ReaderAction label="Next page" icon={<ChevronRightRegular />} disabled={page >= pageCount} onClick={() => changePage(page + 1)} />
    </div>
    <div className="db-reader-controls" role="group" aria-label="PDF view options">
      <Select size="small" aria-label="Zoom" value={scale} onChange={(_, data) => changeScale(Number(data.value))}>
        {scales.map(value => <option key={value} value={value}>{value * 100}%</option>)}
      </Select>
      <Select size="small" aria-label="Mouse wheel behavior" value={wheelMode}
        onChange={(_, data) => changeWheelMode(data.value === "pages" ? "pages" : "scroll")}>
        <option value="scroll">Scroll page</option>
        <option value="pages">Turn pages</option>
      </Select>
    </div>
    <div className="db-reader-controls" role="group" aria-label="Bookmarks">
      <ReaderAction label="Bookmark page" checked={bookmarked} tooltip={bookmarked ? "Remove page bookmark" : "Bookmark page"}
        icon={bookmarked ? <BookmarkOffRegular /> : <BookmarkRegular />} onClick={toggleBookmark} />
      {bookmarks.size > 0 ? <Select size="small" aria-label="Bookmarked pages" value=""
        onChange={(_, data) => { if (data.value) changePage(Number(data.value)); }}>
        <option value="">Bookmarks</option>
        {Array.from(bookmarks).sort((left, right) => left - right)
          .map(number => <option key={number} value={number}>Page {number}</option>)}
      </Select> : null}
    </div>
    <div className="db-reader-controls" role="group" aria-label="PDF actions">
      <ReaderAction shortcut="selectRegion" label="Select region" checked={regionMode} tooltip={regionMode ? "Exit region selection" : "Select region"}
        icon={<CropRegular />} data-pdf-region-control="" onClick={toggleRegion} />
      <ReaderAction label="Ask about this document" icon={<ChatRegular />} disabled={!canAsk}
        onPointerDown={event => event.preventDefault()} onClick={ask} />
      <ReaderAction label="PDF Anchor Context" icon={<SettingsRegular />} disabled={!pageCount}
        onClick={event => context(event.currentTarget)} />
    </div>
  </>;
}
