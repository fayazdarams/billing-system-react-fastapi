// frontend/src/components/Tables/AccountsTable.tsx (replace existing file)
// No Bootstrap. AG Grid client-side filtering on cache. No Tailwind.
// npm i ag-grid-react ag-grid-community  (if not already installed)
import { useCallback, useEffect, useRef, useState, useMemo } from "react";
import { AgGridReact } from "ag-grid-react";

import {
  ModuleRegistry,
  ValidationModule,
  RowSelectionModule,
  RowApiModule,
  CellStyleModule,
  TextFilterModule,
  NumberFilterModule,
  ScrollApiModule,
  GridStateModule,
  themeQuartz,
} from "ag-grid-community";

import type { ColDef, GridApi, GridState, RowDoubleClickedEvent } from "ag-grid-community";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faPrint } from "@fortawesome/free-solid-svg-icons";

// AG Grid v32+ / v36: modules are NOT auto-registered. Without this you get error #200
// for RowSelection, TextFilter, NumberFilter, SetFilter, ColumnFilter, CellStyle.

ModuleRegistry.registerModules([
  ValidationModule,
  RowSelectionModule,
  RowApiModule,
  CellStyleModule,
  TextFilterModule,
  NumberFilterModule,
  ScrollApiModule,
  GridStateModule,
]);
import AccountForm from "../Forms/AccountForm";
import type { ToastVariant } from "../../types";
import { getApiErrorStatus, getApiErrorMessage } from "../../lib/api";
import { getAccountCache, syncAccounts, type AccountRow } from "../../lib/accountsCache";
import "./AccountsTable.css";

type Props = {
  onTitle?: (t: string) => void;
  onToast: (message: string, variant: ToastVariant) => void;
  storenumber: number;
  onSessionExpired: () => void;
};

// UI state that survives unmount - same idea as data cache.
// Form itself unmounts (cost 0), grid state is restored on return.
// One object: filter + sort + column order/width/pinning + scroll + rowSelection.
// Option-1: always one row selected. If state has no selection (first open,
// deselected, or saved row deleted/filtered out), first displayed row is selected.
let savedGridState: GridState | null = null;
let hasEverMounted = false; // false = very first mount (first-click), true = back from menu

const DEFAULT_COL_DEF = { sortable: true, resizable: false, filterParams: { debounceMs: 0 } }; // AG Grid default is 500ms - that is the felt lag

const mytheme = themeQuartz.withParams({
  backgroundColor: "#ffffff",
  foregroundColor: "#1a1a1a",
  fontFamily: "serif",
  headerFontFamily: "Brush Script MT",
  cellFontFamily: "monospace",
  spacing: 4,
  fontSize: 15,
  wrapperBorder: { width: 1, style: "solid", color: "#d0d0d0" },
  rowBorder: { width: 1, style: "solid", color: "#d0d0d0" },
  columnBorder: { width: 1, style: "solid", color: "#d0d0d0" },
  headerBackgroundColor: "#faf8f5",
  headerFontSize: 15,
  headerRowBorder: { width: 2, style: "solid", color: "red" },
  headerColumnBorder: { width: 1, style: "solid", color: "#d0d0d0" },
  headerColumnBorderHeight: "100%",
  headerColumnResizeHandleColor: "transparent", //Hide it
  headerColumnResizeHandleHeight: "25%",
  headerColumnResizeHandleWidth: "5px",
  selectedRowBackgroundColor: "rgba(2, 127, 185, 0.6)",
  oddRowBackgroundColor: "#8881",
  popupShadow: { radius: 10, spread: 1, color: "red" },
  scrollbarWidth: "thin",
  focusShadow: "none",
});

function handlePrint(row: AccountRow) {
  const w = window.open("", "_blank");
  if (!w) return;
  w.document.write(`
    <html><head><title>Account - ${row.name}</title></head><body>
      <h2>${row.name}</h2>
      <p>${row.address}</p>
      <p>Mobile: ${row.mobile} | WhatsApp: ${row.whatsapp}</p>
      <p>Email: ${row.email ?? ""} | GSTIN: ${row.gstin ?? ""} | PAN: ${row.pan ?? ""}</p>
      <p>Opening: ${row.openingBalance} ${row.openingBalanceType}</p>
    </body></html>
  `);
  w.document.close();
  w.focus();
  w.print();
}

export default function AccountsTable({ onTitle, onToast, storenumber, onSessionExpired }: Props) {
  const [view, setView] = useState<"list" | "new" | "edit">("list");
  const [rows, setRows] = useState<AccountRow[]>(() => getAccountCache());
  const [editing, setEditing] = useState<AccountRow | null>(null);
  // Grid mounts immediately. If cache is empty, first paint shows the grid's own loading overlay, not No data found.
  const [loading, setLoading] = useState(() => getAccountCache().length === 0);
  const opened = useRef(false);
  const gridApi = useRef<GridApi | null>(null);
  // Single timing log: Click-to-see-rows.
  // Start is set ONCE per grid mount: in mount useEffect (Case 1 + Case 3)
  // and in handleBack (Case 2). Never in render, never reset by a re-render.
  // End is in onFirstDataRendered only. gridReady / rowDataUpdated logs removed.
  const mountT0 = useRef(performance.now());
  const mountLabel = useRef("first-click"); // first-click | back-from-form | back-from-menu
  const gridWrapRef = useRef<HTMLDivElement | null>(null);
  const syncDoneT = useRef(0);
  const gridReadyT = useRef(0);

  const refreshFromCache = useCallback(() => {
    const fresh = getAccountCache();
    setRows((prev) => {
      if (
        prev.length === fresh.length &&
        prev.every((r, i) => {
          const f = fresh[i];
          return (
            r.id === f.id &&
            r.name === f.name &&
            r.address === f.address &&
            r.mobile === f.mobile &&
            r.openingBalance === f.openingBalance
          );
        })
      ) {
        return prev;
      }
      return [...fresh];
    });
  }, []);

  // COLS inside component — Print column needs handlePrint.
  const COLS = useMemo<ColDef<AccountRow>[]>(
    () => [
      // 1. Serial — display position only, never sorts, recalculates on sort/filter
      {
        headerName: "#",
        colId: "serial",
        width: 40,
        pinned: "left",
        suppressMovable: true,
        sortable: false,
        filter: false,
        cellStyle: { textAlign: "right" },
        // rowIndex is already the displayed position after sort + filter.
        // No walk over all rows: O(1) per row, not O(n^2).
        valueGetter: (p) => (p.node?.rowIndex ?? -1) + 1,
      },
      // 2. Name
      {
        field: "name",
        headerName: "Name",
        flex: 1,
        minWidth: 300,
        pinned: "left",
        suppressMovable: true,
        filter: "agTextColumnFilter",
        resizable: true,
      },
      // 3. Address
      {
        field: "address",
        headerName: "Address",
        flex: 1,
        minWidth: 438,
        filter: "agTextColumnFilter",
        resizable: true,
        lockPinned: true,
      },
      // 4. Cell
      {
        field: "mobile",
        headerName: "Cell",
        width: 120,
        filter: "agTextColumnFilter",
        lockPinned: true,
      },
      // 5. Opening Balance — balance + Dr/Cr in one column
      {
        field: "openingBalance",
        headerName: "Opening Balance",
        width: 200,
        cellStyle: { textAlign: "right" },
        filter: "agNumberColumnFilter",
        lockPinned: true,
        valueFormatter: (p) => `${Number(p.value ?? 0).toFixed(2)} ${p.data?.openingBalanceType ?? ""}`.trim(),
      },
      // 6. Print — last column
      {
        headerName: "Action",
        colId: "print",
        width: 45,
        pinned: "right",
        suppressMovable: true,
        sortable: false,
        filter: false,
        cellRenderer: (p: any) => (
          <button type="button" className="row-print-btn" title="Print account" onClick={() => handlePrint(p.data)}>
            <FontAwesomeIcon icon={faPrint} />
          </button>
        ),
      },
    ],
    [],
  );

  // Open list = syncCache() - seed once, delta afterwards. No GET /accounts every time.
  const openList = useCallback(async () => {
    setLoading(true);
    try {
      await syncAccounts(storenumber);
      syncDoneT.current = performance.now();
      refreshFromCache();
    } catch (e) {
      onToast(getApiErrorMessage(e), "error");
      if (getApiErrorStatus(e) === 401) onSessionExpired();
    } finally {
      setLoading(false);
    }
  }, [storenumber, onToast, onSessionExpired, refreshFromCache]);

  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    mountLabel.current = hasEverMounted ? "back-from-menu" : "first-click";
    hasEverMounted = true;
    mountT0.current = performance.now();
    openList();
  }, [openList]);

  useEffect(() => {
    if (view === "list") onTitle?.("Accounts");
  }, [view, onTitle]);

  // Option-1: always one row selected.
  // initialState already restored filter/sort/columns/scroll/selection (if any).
  // This only covers the no-selection cases: first open, deselected, or the
  // saved row was deleted / filtered out. Called after data exists, so no
  // 0-row guard / retry needed - onFirstDataRendered + onRowDataUpdated.
  function ensureFirstRowSelected(api: GridApi) {
    if (api.getSelectedNodes().length > 0) return;
    if (api.getDisplayedRowCount() === 0) return;
    const node = api.getDisplayedRowAtIndex(0);
    if (!node) return;
    node.setSelected(true);
    const idx = node.rowIndex;
    if (idx != null) api.ensureIndexVisible(idx, "middle");
  }

  function handleResetColumns() {
    savedGridState = null;
    gridApi.current?.resetColumnState();
    gridApi.current?.setFilterModel(null);
    gridApi.current?.deselectAll();
    refreshFromCache();
    // onRowDataUpdated fires after refreshFromCache -> ensureFirstRowSelected runs.
    // If it does not (rows unchanged), select first row directly.
    if (gridApi.current) ensureFirstRowSelected(gridApi.current);
  }

  function handleNew() {
    // No explicit save: onStateUpdated already kept savedGridState current,
    // onGridPreDestroyed saves it once more when the grid unmounts.
    setEditing(null);
    onTitle?.("New Account");
    setView("new");
  }

  // Single open function — used by double-click AND Enter key.
  // Edit = syncCache() FIRST, then open from cache. Covers update + delete by other user.
  async function openEdit(id: number) {
    // Selection is already in savedGridState via onStateUpdated.
    setLoading(true);
    try {
      await syncAccounts(storenumber);
      const fresh = getAccountCache().find((a) => a.id === id);
      if (!fresh) {
        onToast("This account was deleted by another user", "error");
        refreshFromCache();
        return;
      }
      setEditing(fresh);
      onTitle?.("Update Account");
      setView("edit");
    } catch (err) {
      onToast(getApiErrorMessage(err), "error");
      if (getApiErrorStatus(err) === 401) onSessionExpired();
    } finally {
      setLoading(false);
    }
  }

  async function handleRowDoubleClick(e: RowDoubleClickedEvent<AccountRow>) {
    const id = e.data?.id;
    if (!id) return;
    await openEdit(id);
  }

  //  Row-only keyboard navigation. No cell focus at all.
  // Up / Down moves the whole-row highlight. Left / Right do nothing.
  // Up on first row = nothing. Down on last row = nothing. Stop, no wrap.
  function moveSelection(delta: -1 | 1) {
    const api = gridApi.current;
    if (!api) return;
    const count = api.getDisplayedRowCount();
    if (count === 0) return;
    const selected = api.getSelectedNodes();
    let currentIdx = selected[0]?.rowIndex ?? -1;
    if (currentIdx == null || currentIdx < 0) {
      currentIdx = delta === 1 ? -1 : count; // no selection yet: Down -> first, Up -> last
    }
    const nextIdx = Math.min(Math.max(0, currentIdx + delta), count - 1);
    if (nextIdx === currentIdx) return; // already at first / last row
    const node = api.getDisplayedRowAtIndex(nextIdx);
    if (!node) return;
    node.setSelected(true);
    api.ensureIndexVisible(nextIdx, "middle");
  }

  function handleGridKeyDown(e: React.KeyboardEvent) {
    const target = e.target as HTMLElement | null;
    //  Inside any filter / menu / popup — let it handle the key, not the grid
    if (
      target &&
      (target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.closest(".ag-filter, .ag-menu, .ag-popup, .ag-select, .ag-picker-field, .ag-list"))
    ) {
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      moveSelection(1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      moveSelection(-1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const selected = gridApi.current?.getSelectedRows();
      if (selected?.[0]?.id) openEdit(selected[0].id);
    }
  }

  // ONLY exit back to list - Cancel. Save stays in the form.
  // Sync once here, so Cancel also picks up other users' changes made while form was open.
  // On sync failure, toast - no upsert fallback: one saved row cannot represent many accounts.
  async function handleBack() {
    setEditing(null);
    onTitle?.("Accounts");
    mountLabel.current = "back-from-form";
    mountT0.current = performance.now();
    setView("list");
    refreshFromCache();
    try {
      await syncAccounts(storenumber);
      syncDoneT.current = performance.now();
      refreshFromCache();
    } catch (e) {
      onToast(getApiErrorMessage(e), "error");
      if (getApiErrorStatus(e) === 401) onSessionExpired();
    }
  }

  if (view === "new" || view === "edit") {
    return (
      <AccountForm
        key={view === "edit" ? `edit-${editing?.id}` : "new"}
        initialAccount={view === "edit" ? (editing ?? undefined) : undefined}
        onCancel={handleBack}
        onToast={onToast}
        storenumber={storenumber}
        onSessionExpired={onSessionExpired}
      />
    );
  }

  return (
    <div className="accounts-query">
      <div className="accounts-query-bar">
        <button type="button" className="primary-button" onClick={handleNew}>
          New Account
        </button>
        <button type="button" className="secondary-button" onClick={openList} disabled={loading}>
          {"Refresh"}
        </button>
        <button type="button" className="secondary-button" onClick={handleResetColumns}>
          Reset Columns
        </button>
        <span className="accounts-query-count">{rows.length} accounts</span>
      </div>
      <div className="accounts-grid" ref={gridWrapRef} tabIndex={0} onKeyDown={handleGridKeyDown}>
        <AgGridReact<AccountRow>
          theme={mytheme}
          rowData={rows}
          columnDefs={COLS}
          defaultColDef={DEFAULT_COL_DEF}
          rowHeight={30}
          loading={loading}
          headerHeight={35}
          getRowId={(p) => String(p.data.id)}
          suppressCellFocus={true} //  No cell border, no cell-to-cell movement, no header highlight
          suppressHeaderFocus={true}
          suppressDragLeaveHidesColumns={true} // drag header outside does NOT hide column
          suppressRowHoverHighlight={true}
          suppressColumnMoveAnimation={true}
          initialState={savedGridState ?? undefined}
          onGridReady={(e) => {
            gridApi.current = e.api;
            gridReadyT.current = performance.now();
          }}
          onStateUpdated={(e) => {
            savedGridState = e.state;
          }}
          onGridPreDestroyed={(e) => {
            savedGridState = e.state;
          }}
          onFirstDataRendered={(e) => {
            ensureFirstRowSelected(e.api);
            gridWrapRef.current?.focus();
            const total = performance.now() - mountT0.current;
            console.log(
              "case:",
              mountLabel.current,
              "total:",
              total.toFixed(0),
              "ms",
              "| mount->gridReady:",
              (gridReadyT.current - mountT0.current).toFixed(0),
              "| gridReady->firstData:",
              (performance.now() - gridReadyT.current).toFixed(0),
              "| mount->syncDone:",
              (syncDoneT.current - mountT0.current).toFixed(0),
              "| rows:",
              e.api.getDisplayedRowCount(),
            );
          }}
          onRowDataUpdated={(e) => {
            ensureFirstRowSelected(e.api);
          }}
          animateRows={false} // no slide-up animation on filter - rows snap like old system
          onRowDoubleClicked={handleRowDoubleClick}
          onFilterChanged={() => {
            // Filter itself is saved by onStateUpdated.
            // Recalculate serials after filter
            //gridApi.current?.refreshCells({ columns: ["serial"], force: true });
          }}
          onSortChanged={(e) => {
            // Sort itself is saved by onStateUpdated.
            //  Recalculate serials after sort
            //e.api.refreshCells({ columns: ["serial"], force: true });
            //  Scroll follows the selected row after sort
            const selected = e.api.getSelectedNodes();
            const idx = selected[0]?.rowIndex;
            if (idx != null) e.api.ensureIndexVisible(idx, "middle");
          }}
          rowSelection={{
            mode: "singleRow",
            checkboxes: false, // no checkbox in rows
            enableClickSelection: "enableSelection", // click row = select
          }}
        />
      </div>
    </div>
  );
}
