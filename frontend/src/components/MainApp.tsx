import { useState, useRef, useCallback, useEffect } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { ToastVariant } from "../types";
import { getJson } from "../lib/api";
import {
  faHome,
  faUsers,
  faTable,
  faBox,
  faShoppingCart,
  faFileAlt,
  faRupeeSign,
  faFile,
  faExchangeAlt,
  faUser,
  faWalking,
  faReceipt,
  faCog,
  //faSearch,
  faBars,
  faSignOutAlt,
  faTag,
  faFileInvoice,
  faPercent,
  faGift,
  faChartBar,
  faLink,
  faBookOpen,
  faTrophy,
  faMobileAlt,
  faCalendarDay,
  faCalendarAlt,
  faStar,
} from "@fortawesome/free-solid-svg-icons";
import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import Dashboard from "./Queries/Dashboard";
import AccountTable from "./Queries/AccountsTable";
import SettingsTabs from "./Forms/Settings/SettingsTabs";
import "./MainApp.css";

type MenuItem = { id: string; label: string; icon: IconDefinition; children?: MenuItem[] };
type KeyRow = { key: string; functionality: string };

const MENU_MIN_WIDTH = 56;
const LABEL_HIDE_WIDTH = 56; // labels hide only at fully collapsed (56px)
const MENU_FALLBACK_MAX_WIDTH = 320; // used only before measuring, or if measuring fails
const MENUS: MenuItem[] = [
  { id: "dashboard", label: "Dashboard", icon: faHome },
  { id: "account", label: "Account", icon: faUsers },
  { id: "item", label: "Item", icon: faTable },
  { id: "sales", label: "Sales", icon: faBox },
  { id: "purchase", label: "Purchase", icon: faShoppingCart },
  { id: "receipt", label: "Receipt", icon: faFileAlt },
  { id: "payment", label: "Payment", icon: faRupeeSign },
  {
    id: "reports",
    label: "Reports",
    icon: faFile,
    children: [
      {
        id: "transactions",
        label: "Transactions",
        icon: faExchangeAlt,
        children: [
          { id: "accountWise", label: "Account Wise", icon: faUsers },
          { id: "itemWise", label: "Item Wise", icon: faBox },
          { id: "accountItem", label: "Account-Item", icon: faLink },
          { id: "general", label: "General", icon: faChartBar },
        ],
      },
      {
        id: "repAccount",
        label: "Account",
        icon: faUser,
        children: [
          { id: "accountLedger", label: "Account Ledger", icon: faBookOpen },
          { id: "topAccounts", label: "Top Accounts", icon: faTrophy },
        ],
      },
      {
        id: "repItem",
        label: "Item",
        icon: faBox,
        children: [
          { id: "itemLedger", label: "Item Ledger", icon: faBookOpen },
          { id: "topItems", label: "Top Items", icon: faStar },
          { id: "itemImei", label: "IMEIS", icon: faMobileAlt },
        ],
      },
      {
        id: "footFall",
        label: "FootFall",
        icon: faWalking,
        children: [
          { id: "footFallDaily", label: "Daily", icon: faCalendarDay },
          { id: "footFallMonthly", label: "Monthly", icon: faCalendarAlt },
        ],
      },
    ],
  },
  {
    id: "promos",
    label: "Promos",
    icon: faReceipt,
    children: [
      { id: "promotionItem", label: "Item Promo", icon: faTag },
      {
        id: "groupPromotion",
        label: "Group Promo",
        icon: faGift,
        children: [
          { id: "promotionGroupItems", label: "Group", icon: faUsers },
          { id: "promotionGroup", label: "Promo", icon: faPercent },
        ],
      },
      { id: "promotionReceipt", label: "Rcpt Promo", icon: faFileInvoice },
    ],
  },
  { id: "settings", label: "Settings", icon: faCog },
];

// Functionality (from Key Configuration) -> menu id (from MENUS).
// This is the ONLY place the two vocabularies meet.
const FUNCTIONALITY_TO_MENU_ID: Record<string, string> = {
  Dashboard: "dashboard",
  Account: "account",
  Item: "item",
  Sales: "sales",
  Purchase: "purchase",
  Receipt: "receipt",
  Payment: "payment",
  Settings: "settings",
  Transactions: "transactions",
  "Account Ledger": "accountLedger",
  "Item Ledger": "itemLedger",
};

function findPath(items: MenuItem[], id: string, trail: MenuItem[] = []): MenuItem[] | null {
  for (const m of items) {
    const next = [...trail, m];
    if (m.id === id) return next;
    if (m.children) {
      const r = findPath(m.children, id, next);
      if (r) return r;
    }
  }
  return null;
}
function filterMenus(items: MenuItem[], q: string): MenuItem[] {
  if (!q) return items;
  const out: MenuItem[] = [];
  for (const m of items) {
    const kids = m.children ? filterMenus(m.children, q) : [];
    if (m.label.toLowerCase().includes(q) || kids.length) out.push({ ...m, children: kids.length ? kids : m.children });
  }
  return out;
}

export default function MainApp({
  username,
  storeName,
  onLogout,
  onToast,
  onSessionExpired,
}: {
  username: string;
  storeName: string;
  onLogout: () => void;
  onToast: (message: string, variant: ToastVariant) => void;
  onSessionExpired: () => void;
}) {
  const [active, setActive] = useState("dashboard");
  // CHANGE 1: Title lives here, in MainApp — not in crumbs, not in AccountForm.
  // Menu sets the default, child (AccountTable) overrides it for New / Edit / List.
  const [contentTitle, setContentTitle] = useState("Dashboard");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [menuWidth, setMenuWidth] = useState(180);
  const [menuMaxWidth, setMenuMaxWidth] = useState(MENU_FALLBACK_MAX_WIDTH);

  // Key Configuration — the single source of truth for menu badges + hotkeys.
  // Loaded once here. Settings save pushes new rows up via onKeyConfigurationSaved
  // (see renderContent) — no refetch, no refresh.
  const [keyRows, setKeyRows] = useState<KeyRow[]>([]);
  useEffect(() => {
    getJson("/key_configuration")
      .then((d) => setKeyRows((d as { rows: KeyRow[] }).rows ?? []))
      .catch(() => setKeyRows([])); // menu still works, just without badges
  }, []);

  // Functionality label -> "Alt + A", for the badge. Null = no shortcut for this item.
  const keyFor = useCallback((label: string) => keyRows.find((r) => r.functionality === label)?.key ?? null, [keyRows]);

  // Max drag = longest menu label + icon + gap + padding + arrow + badge + 2px.
  // The badge MUST be in this math: it was measured without it, so the badge
  // stole ~70px from the label and "Account" came out as "Accou...".
  // Re-runs when keyRows load, because the real badge texts only exist then.
  useEffect(() => {
    const labels: string[] = [];
    const collect = (items: MenuItem[]) => {
      for (const m of items) {
        labels.push(m.label);
        if (m.children) collect(m.children);
      }
    };
    collect(MENUS);
    const probe = document.createElement("span");
    probe.style.cssText =
      "position:absolute;visibility:hidden;white-space:nowrap;font:500 14.72px Inter, system-ui, sans-serif;letter-spacing:-0.01em";
    document.body.appendChild(probe);
    let longest = 0;
    for (const l of labels) {
      probe.textContent = l;
      longest = Math.max(longest, probe.offsetWidth);
    }
    // Badge width: longest key text in the badge's own font (0.72em),
    // + 10px padding (5+5) + 2px border + 10px gap before the badge.
    // Fallback "Alt + A" covers the first paint, before keyRows have loaded.
    // LEAF-ONLY RULE: only rows whose menu id is a leaf ever render a badge.
    const badgeTexts = keyRows.length
      ? keyRows
          .filter((r) => {
            const id = FUNCTIONALITY_TO_MENU_ID[r.functionality];
            const leaf = id ? findPath(MENUS, id)?.at(-1) : undefined;
            return !!leaf && !leaf.children?.length;
          })
          .map((r) => r.key)
      : ["Alt + A"];
    probe.style.font = "500 10.6px Poppins, system-ui, sans-serif";
    let longestBadge = 0;
    for (const b of badgeTexts) {
      probe.textContent = b;
      longestBadge = Math.max(longestBadge, probe.offsetWidth);
    }
    probe.remove();
    // 18 icon + 10 gap + 20 button padding (10+10) + 12 arrow + 16 menu padding (8+8)
    // + badge (text + padding + border + gap)
    const max = Math.ceil(longest + 18 + 10 + 20 + 12 + 16 + 10);
    setMenuMaxWidth(max);
    setMenuWidth(max); // load width = same as max drag width, not hardcoded 180
  }, [keyRows]);
  const [dragWidth, setDragWidth] = useState(180);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const dragWidthRef = useRef(180); // live width, no stale state in onUp
  const maxWidthRef = useRef(MENU_FALLBACK_MAX_WIDTH);
  useEffect(() => {
    maxWidthRef.current = menuMaxWidth;
  }, [menuMaxWidth]);

  const onResizeDown = useCallback(
    (e: React.PointerEvent) => {
      e.preventDefault();
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      const start = menuWidth; // menuWidth already holds exact width (70 stays 70), never force 56
      dragRef.current = { startX: e.clientX, startWidth: start };
      dragWidthRef.current = start;
      setDragWidth(start);
      setDragging(true);
    },
    [menuWidth],
  );

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      if (!dragRef.current) return;
      const w = dragRef.current.startWidth + (e.clientX - dragRef.current.startX);
      const clamped = Math.min(maxWidthRef.current, Math.max(MENU_MIN_WIDTH, w));
      dragWidthRef.current = clamped; // keep ref in sync
      setDragWidth(clamped); // smooth, no snap mid-drag
    };
    const onUp = () => {
      const w = dragWidthRef.current; // read live ref, no updater side-effects
      dragRef.current = null;
      setDragging(false);
      setCollapsed(w <= LABEL_HIDE_WIDTH);
      setMenuWidth(w); // 70 stays 70, no jump to 56
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [dragging]);
  const [query, setQuery] = useState("");

  const isCollapsedVisual = dragging ? dragWidth <= LABEL_HIDE_WIDTH : collapsed;
  const crumbs = findPath(MENUS, active) ?? [];
  const visible = filterMenus(MENUS, query.trim().toLowerCase());

  // CHANGE 2: select() sets title from menu — this is the DEFAULT title.
  // Child can override it later via onTitle (e.g. AccountTable → "New Account").
  function select(id: string, hasChildren: boolean) {
    if (hasChildren) {
      setOpen((p) => ({ ...p, [id]: !p[id] }));
      return;
    }
    setActive(id);
    setContentTitle(findPath(MENUS, id)?.at(-1)?.label ?? id);
    setMenuOpen(false);
    setOpen({});
    setQuery("");
  }

  // Same navigation as select(), but for hotkeys — it also opens ancestors,
  // so Alt + L lands on a nested item instead of a closed submenu.
  // Parent items (e.g. Transactions) just toggle open, never navigate away.
  function navigateToMenuId(id: string) {
    const path = findPath(MENUS, id);
    if (!path) return;
    const leaf = path[path.length - 1];
    if (leaf.children?.length) {
      setOpen((p) => ({ ...p, [id]: !p[id] }));
      return;
    }
    const ancestors: Record<string, boolean> = {};
    path.slice(0, -1).forEach((m) => (ancestors[m.id] = true));
    setOpen(ancestors);
    setActive(id);
    setContentTitle(leaf.label);
    setMenuOpen(false);
    setQuery("");
  }

  // Hotkeys: one listener, always reads the latest keyRows.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      // Never steal keys while the user is typing in a field.
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable))
        return;
      const letter = e.key.length === 1 ? e.key.toUpperCase() : "";
      if (!letter) return;
      const row = keyRows.find((r) => r.key.split("+").at(-1)?.trim().toUpperCase() === letter);
      if (!row) return;
      const menuId = FUNCTIONALITY_TO_MENU_ID[row.functionality];
      if (!menuId) return;
      // LEAF-ONLY RULE, same as the badge: a parent (submenu) has no shortcut.
      const target = findPath(MENUS, menuId)?.at(-1);
      if (!target || target.children?.length) return;
      e.preventDefault();
      navigateToMenuId(menuId);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyRows]);

  // Dashboard tiles call onOpen(id) directly — they must go through same title logic.
  // Otherwise clicking a Dashboard tile would change content but leave old header title.
  function openFromDashboard(id: string) {
    setActive(id);
    setContentTitle(findPath(MENUS, id)?.at(-1)?.label ?? id);
  }

  function renderItems(items: MenuItem[]) {
    return items.map((m) => {
      const hasChildren = !!m.children?.length;
      const isOpen = !!open[m.id];
      // LEAF-ONLY RULE: only a node with no submenu shows a shortcut badge.
      // Top-level Account is a leaf -> shows Alt + A. Reports > Account has a
      // submenu, so it is NOT a leaf -> no badge, even though its label is
      // also "Account" and would otherwise match the same key row.
      const badge = hasChildren ? null : keyFor(m.label);
      return (
        <li key={m.id} className={isOpen ? "menu-li open" : "menu-li"}>
          <button
            className={active === m.id ? "menu-item active" : "menu-item"}
            onClick={() => select(m.id, hasChildren)}
            aria-expanded={hasChildren ? isOpen : undefined}>
            <span className="menu-item-left">
              <FontAwesomeIcon icon={m.icon} className="menu-icon" fixedWidth />{" "}
              <span className="menu-label">{m.label}</span>
              {badge && <kbd className="menu-key-badge menu-label">{badge}</kbd>}
              <span className="tooltip">
                {m.label}
                {badge ? ` — ${badge}` : ""}
              </span>
            </span>
            {hasChildren && <span className="arrow menu-label">{isOpen ? "▾" : "▸"}</span>}
          </button>
          {hasChildren && <ul className="submenu">{renderItems(m.children!)}</ul>}
        </li>
      );
    });
  }

  function renderContent() {
    console.log("active:", active);
    switch (active) {
      case "dashboard":
        return <Dashboard onOpen={openFromDashboard} />;
      case "account":
        // CHANGE 4: AccountTable owns List vs New vs Edit — it pushes title up.
        return <AccountTable onTitle={setContentTitle} onToast={onToast} onSessionExpired={onSessionExpired} />;

      case "settings":
        return (
          <SettingsTabs
            onToast={onToast}
            onSessionExpired={onSessionExpired}
            onKeyConfigurationSaved={setKeyRows}
            onCancel={() => {
              setActive("dashboard");
              setContentTitle("Dashboard");
            }}
          />
        );

      default:
        return (
          <div className="placeholder">
            <h1>{contentTitle}</h1>
            <p>Comming Soon!!</p>
          </div>
        );
    }
  }

  return (
    <div className="app">
      <header className="app-header">
        <button className="icon-btn" onClick={() => setMenuOpen((v) => !v)} aria-label="Toggle menu">
          <FontAwesomeIcon icon={faBars} />
        </button>
        <strong className="store">{storeName}</strong>
        {/* CHANGE 3: Center title — info-only, not clickable */}
        <span className="app-header-title">{contentTitle}</span>
        <span className="user">{username}</span>
        <button className="logout-btn" onClick={onLogout}>
          <FontAwesomeIcon icon={faSignOutAlt} /> Log out
        </button>
      </header>
      <div className="app-body">
        <aside
          className={`${menuOpen ? "menu open" : "menu"}${isCollapsedVisual ? " collapsed" : ""}${dragging ? " dragging" : ""}`}
          style={{ width: dragging ? dragWidth : menuWidth }}>
          <nav>
            <ul className="menu-list">{renderItems(visible)}</ul>
          </nav>

          {/* Search — just below menu-list, fixed here. Never moves. */}
          <div className="menu-search">
            <div className="search-box">
              {/*
      <FontAwesomeIcon icon={faSearch} className="search-icon" />
      */}
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search menu..."
                aria-label="Search menu"
              />
            </div>
          </div>

          {/* Spacer — takes all blank space, shrinks when crumbs wrap */}
          <div className="menu-spacer" />

          {/* Crumbs — fixed at very bottom. Plain text, no button. */}
          <nav className="crumbs menu-crumbs" aria-label="Breadcrumb">
            {crumbs.map((c, i) => (
              <span key={c.id}>
                {i > 0 && <span className="crumb-sep"> / </span>}
                <span className={i === crumbs.length - 1 ? "crumb current" : "crumb"}>{c.label}</span>
              </span>
            ))}
          </nav>

          <div className="resize-handle" onPointerDown={onResizeDown} title="Drag to resize menu" />
        </aside>
        {menuOpen && <div className="backdrop" onClick={() => setMenuOpen(false)} />}
        <main className="content">{renderContent()}</main>
      </div>
    </div>
  );
}
