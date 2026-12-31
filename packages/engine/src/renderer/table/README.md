# Shared workbench table

`DataTable` uses TanStack React Table 9.3.1. Provider traffic and Provider Store pass stable row IDs and accessor columns. The default controls apply global and column text filters and sorting to the supplied dataset before paginating it. Provider Store loads the provider's cursor pages so those operations can cover the account.

Every consumer starts with the stock TanStack feature APIs. A view can use `options` to set initial or controlled table state and supply feature-specific settings such as `getSubRows`. Its `controls` slot renders the widgets that call those APIs. For features that change cell or row semantics, `renderTable(table, { showFilters })` receives the same live table instance and renders the table inside the shared scroll region. The shared search, filters toggle, and pagination stay outside that region. A custom table supplies its column-filter inputs when `showFilters` is true.

| Feature | Opt-in rendering contract |
| --- | --- |
| Column visibility and ordering | Add a control that calls `setColumnVisibility` or `setColumnOrder`. The standard table uses TanStack's visible headers and cells. |
| Faceting | Populate the view's filter choices from `getFacetedUniqueValues` or `getFacetedMinMaxValues`. Set the column's filter function and render the corresponding input. |
| Column sizing, resizing, and pinning | Use `renderTable` to apply column sizes and sticky offsets from `getSize`, `getStart`, and `getAfter`. Expose resize and pin controls with keyboard equivalents. |
| Grouping, aggregation, and expansion | Enable grouping or provide `getSubRows` through `options`. Use `renderTable` to distinguish group headers, aggregate values, and expandable detail rows. |
| Row selection and pinning | Bind selection in a display column. Use `renderTable` for distinct top, center, and bottom row groups when exposing pinning. |
| Cell selection and spanning | Use `renderTable` to render the grid's focus, selection, and span semantics. |

The first two tables use substring search. Filenames, provider names, and call initiators are readable labels, and IDs are exact strings. Fuzzy ranking could help with typos, but it would also change the order of matches and complicate combining relevance with an explicit sort. Evaluate it against representative filenames before enabling it.

Pagination limits how many rows are mounted per page. Virtualization would help with an opt-in continuous scrolling view or substantially larger pages. It uses TanStack Virtual and would belong in that view's `renderTable` slot, with keyboard focus and screen reader behavior verified there. Account-wide metadata loading remains separate from the rendering choice.

[Feature research](https://github.com/StanleyNeoh/drawbridge/blob/4eb78445233e25d1d73f012af291cf797f30654f/brainstorm/deepseek-files-table-research.md) · [TanStack feature registration](https://tanstack.com/table/latest/docs/guide/features)
