import { Button, Input, Select } from "@fluentui/react-components";
import { memo, useEffect, useState, type ReactNode } from "react";
import {
  aggregationFns, createColumnHelper, createExpandedRowModel, createFacetedMinMaxValues,
  createFacetedRowModel, createFacetedUniqueValues, createFilteredRowModel, createGroupedRowModel,
  createPaginatedRowModel, createSortedRowModel, filterFns, sortFns, stockFeatures, tableFeatures,
  useTable, type ColumnDef, type ReactTable, type RowData, type TableOptions,
} from "@tanstack/react-table";

const features = tableFeatures({
  ...stockFeatures, aggregationFns, filterFns, sortFns,
  expandedRowModel: createExpandedRowModel(),
  facetedMinMaxValues: createFacetedMinMaxValues(),
  facetedRowModel: createFacetedRowModel(),
  facetedUniqueValues: createFacetedUniqueValues(),
  filteredRowModel: createFilteredRowModel(),
  groupedRowModel: createGroupedRowModel(),
  paginatedRowModel: createPaginatedRowModel(),
  sortedRowModel: createSortedRowModel(),
});

export const createDataColumnHelper = <T extends RowData,>() => createColumnHelper<typeof features, T>();
export type DataColumns<T extends RowData> = ColumnDef<typeof features, T, any>[];
export type DataTableInstance<T extends RowData> = ReactTable<typeof features, T>;
type DataTableOptions<T extends RowData> = Omit<TableOptions<typeof features, T>, "data" | "columns" | "features" | "getRowId">;

type DataTableProps<T extends RowData> = {
  label: string;
  data: T[];
  columns: DataColumns<T>;
  getRowId(row: T): string;
  searchLabel?: string;
  emptyMessage?: string;
  noMatchesMessage?: string;
  initialPageSize?: number;
  selectedRowId?: string;
  onRowActivate?(row: T): void;
  options?: DataTableOptions<T>;
  controls?(table: DataTableInstance<T>): ReactNode;
  renderTable?(table: DataTableInstance<T>, state: { showFilters: boolean }): ReactNode;
};

function DataTableView<T extends RowData>({
  label, data, columns, getRowId, searchLabel = "Search", emptyMessage = "No rows.",
  noMatchesMessage = "No matching rows.", initialPageSize = 25, selectedRowId, onRowActivate, options, controls, renderTable,
}: DataTableProps<T>) {
  const [showFilters, setShowFilters] = useState(false);
  const table = useTable({
    globalFilterFn: "includesString",
    autoResetPageIndex: false,
    ...options,
    data, columns, features, getRowId,
    defaultColumn: { filterFn: "includesString", ...options?.defaultColumn },
    initialState: { pagination: { pageIndex: 0, pageSize: initialPageSize }, ...options?.initialState },
  });
  const { pagination, globalFilter, columnFilters } = table.state;
  const pageCount = table.getPageCount();
  const lastPage = Math.max(0, pageCount - 1);
  const rows = table.getRowModel().rows;
  const leafColumns = table.getVisibleLeafColumns();
  const hasFilters = Boolean(globalFilter) || columnFilters.length > 0;
  useEffect(() => {
    if (pagination.pageIndex > lastPage) table.setPageIndex(lastPage);
  }, [table, pagination.pageIndex, lastPage]);

  return <div className="wb-data-table">
    <div className="wb-data-table-controls">
      <Input className="wb-data-table-search" type="search" aria-label={searchLabel} placeholder={searchLabel} value={globalFilter ?? ""}
        onChange={event => { table.setGlobalFilter(event.target.value); table.setPageIndex(0); }} />
      <Button size="small" type="button" aria-pressed={showFilters} onClick={() => setShowFilters(value => !value)}>Filters</Button>
      {hasFilters && <Button size="small" type="button" onClick={() => {
        table.setGlobalFilter(""); table.resetColumnFilters(); table.setPageIndex(0);
      }}>Clear filters</Button>}
      {controls?.(table)}
    </div>
    <div className="wb-data-table-scroll">
      {renderTable ? renderTable(table, { showFilters }) : <table aria-label={label} data-filtering={showFilters || undefined}>
        <thead>
          {table.getHeaderGroups().map(group => <tr key={group.id}>
            {group.headers.map(header => {
              const direction = header.column.getIsSorted();
              const heading = <table.FlexRender header={header} />;
              return <th key={header.id} scope={header.colSpan > 1 ? "colgroup" : "col"} colSpan={header.colSpan}
                aria-sort={direction === "asc" ? "ascending" : direction === "desc" ? "descending" : undefined}>
                {header.isPlaceholder ? null : header.column.getCanSort()
                  ? <button className="wb-data-table-sort" type="button" onClick={event => {
                    header.column.getToggleSortingHandler()?.(event); table.setPageIndex(0);
                  }}>{heading}{direction && <span aria-hidden="true"> {direction === "asc" ? "↑" : "↓"}</span>}</button>
                  : heading}
              </th>;
            })}
          </tr>)}
          {showFilters && <tr>{leafColumns.map(column => <td key={column.id}>
            {column.getCanFilter() && <Input type="search"
              aria-label={`Filter ${typeof column.columnDef.header === "string" ? column.columnDef.header : column.id}`}
              value={String(column.getFilterValue() ?? "")}
              onChange={event => { column.setFilterValue(event.target.value); table.setPageIndex(0); }} />}
          </td>)}</tr>}
        </thead>
        <tbody>{rows.map(row => <tr key={row.id} data-selected={row.id === selectedRowId || undefined}
          data-activates={onRowActivate ? "" : undefined}
          onClick={onRowActivate && (event => {
            const target = event.target as Element;
            if (target.closest?.("button, input, select, textarea, a")) return;
            onRowActivate(row.original);
          })}>
          {row.getVisibleCells().map(cell => <td key={cell.id}><table.FlexRender cell={cell} /></td>)}
        </tr>)}</tbody>
      </table>}
      {!rows.length && pagination.pageIndex <= lastPage && (emptyMessage || hasFilters && data.length > 0) && <p className="wb-data-table-empty" role="status">
        {hasFilters && data.length ? noMatchesMessage : emptyMessage}
      </p>}
    </div>
    <div className="wb-data-table-controls" aria-label="Pagination" role="group">
      <Button size="small" type="button" disabled={!table.getCanPreviousPage()} onClick={() => table.previousPage()}>Previous</Button>
      <span aria-live="polite">Page {pageCount ? Math.min(pagination.pageIndex, lastPage) + 1 : 0} of {pageCount}</span>
      <Button size="small" type="button" disabled={!table.getCanNextPage()} onClick={() => table.nextPage()}>Next</Button>
      <label>Rows per page <Select value={pagination.pageSize}
        onChange={event => { table.setPageSize(Number(event.target.value)); table.setPageIndex(0); }}>
        {[...new Set([10, 25, 50, 100, initialPageSize])].sort((a, b) => a - b).map(size =>
          <option key={size} value={size}>{size}</option>)}
      </Select></label>
    </div>
  </div>;
}

export const DataTable = memo(DataTableView) as typeof DataTableView;
