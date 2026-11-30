//AG Grid client-side filtering on cache.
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
  RenderApiModule,
  themeQuartz,
} from "ag-grid-community";

import type { ColDef, GridApi, GridState, RowDoubleClickedEvent } from "ag-grid-community";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faPrint } from "@fortawesome/free-solid-svg-icons";

ModuleRegistry.registerModules([
  ValidationModule,
  RowSelectionModule,
  RowApiModule,
  CellStyleModule,
  TextFilterModule,
  NumberFilterModule,
  ScrollApiModule,
  GridStateModule,
  RenderApiModule,
]);
import AccountForm from "../Forms/AccountForm";
import type { ToastVariant } from "../../types";
import { getApiErrorStatus, getApiErrorMessage } from "../../lib/api";
import { getAccountCache, getFreshAccountForEdit, syncAccounts, type AccountRow } from "../../lib/accountsCache";
import "./AccountsTable.css";

type Props = {
  onTitle?: (t: string) => void;
  onToast: (message: string, variant: ToastVariant) => void;
  storenumber: number;
  onSessionExpired: () => void;
};

let savedGridState: GridState | null = null;

const DEFAULT_COL_DEF = { sortable: true, resizable: false, filterParams: { debounceMs: 0 } };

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
  const [loading, setLoading] = useState(() => getAccountCache().length === 0);
  const opened = useRef(false);
  const gridApi = useRef<GridApi | null>(null);
  const gridWrapRef = useRef<HTMLDivElement | null>(null);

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
      {
        headerName: "#",
        colId: "serial",
        width: 40,
        pinned: "left",
        suppressMovable: true,
        sortable: false,
        filter: false,
        cellStyle: { textAlign: "right" },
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

  const openList = useCallback(async () => {
    const needsLoading = getAccountCache().length === 0; // check BEFORE
    if (needsLoading) setLoading(true);
    try {
      await syncAccounts(storenumber);
      refreshFromCache();
    } catch (e) {
      onToast(getApiErrorMessage(e), "error");
      if (getApiErrorStatus(e) === 401) onSessionExpired();
    } finally {
      if (needsLoading) setLoading(false);
    }
  }, [storenumber, onToast, onSessionExpired, refreshFromCache]);

  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    openList();
  }, [openList]);

  useEffect(() => {
    if (view === "list") onTitle?.("Accounts");
  }, [view, onTitle]);

  function ensureFirstRowSelected(api: GridApi) {
    //if (api.getSelectedNodes().length > 0) return;
    //Commented above line - Following one is faster - no nodes travelling
    if (Array.isArray(savedGridState?.rowSelection) && savedGridState.rowSelection.length > 0) return;
    if (api.getDisplayedRowCount() === 0) return;
    api.getDisplayedRowAtIndex(0)?.setSelected(true);
  }

  function handleNew() {
    setEditing(null);
    onTitle?.("New Account");
    setView("new");
  }

  async function openEdit(id: number) {
    try {
      const fresh = await getFreshAccountForEdit(storenumber, id);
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
    setView("list");
    refreshFromCache(); //Show existing data (Instant)
    try {
      await syncAccounts(storenumber);
      refreshFromCache(); //Show updated Data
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
          }}
          onRowDataUpdated={(e) => {
            ensureFirstRowSelected(e.api);
            gridApi.current?.refreshCells({ columns: ["serial"], force: true });
          }}
          animateRows={false} // no slide-up animation on filter - rows snap like old system
          onRowDoubleClicked={handleRowDoubleClick}
          onFilterChanged={() => {
            gridApi.current?.refreshCells({ columns: ["serial"], force: true });
          }}
          onSortChanged={(e) => {
            e.api.refreshCells({ columns: ["serial"], force: true });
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
