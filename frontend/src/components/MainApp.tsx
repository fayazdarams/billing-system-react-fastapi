import { useState, useRef, useCallback, useEffect, useMemo } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import type { ToastVariant } from "../types";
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
  faBars,
  faXmark,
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
  faUserShield,
} from "@fortawesome/free-solid-svg-icons";
import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import Dashboard from "./Queries/Dashboard";
import AccountTable from "./Queries/AccountsTable";
import SettingsTabs from "./Forms/Settings/SettingsTabs";
import AdminTabs from "./Forms/Admin/AdminTabs";
import { getUserModulesCache, syncUserModules, type UserModule } from "../lib/cache/userModulesCache";
import { getApiErrorMessage, getApiErrorStatus } from "../lib/api";
import "./MainApp.css";

type MenuItem = UserModule & { children?: MenuItem[] };

const MENU_COLLAPSED_WIDTH = 56;

// DB stores 'faUsers' as string. This map is the ONLY hardcoding left.
// Label, order, parent, route, permission, key — all come from DB.
const ICONS: Record<string, IconDefinition> = {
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
  faUserShield,
};

// Flat list from /user_modules -> tree by parent_id, sorted by sort_order
function buildTree(rows: UserModule[]): MenuItem[] {
  const byId = new Map<string, MenuItem>();
  const roots: MenuItem[] = [];
  for (const r of rows) {
    if (r.module_type !== "menu") continue; // left menu only
    byId.set(r.id, { ...r, children: [] });
  }
  for (const m of byId.values()) {
    if (m.parent_id && byId.has(m.parent_id)) {
      byId.get(m.parent_id)!.children!.push(m);
    } else {
      roots.push(m);
    }
  }
  const sortFn = (a: MenuItem, b: MenuItem) => {
    const pa = a.sort_order.split(".").map(Number);
    const pb = b.sort_order.split(".").map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] ?? 0) - (pb[i] ?? 0);
      if (d !== 0) return d;
    }
    return 0;
  };
  const sortRec = (list: MenuItem[]) => {
    list.sort(sortFn);
    for (const m of list) if (m.children?.length) sortRec(m.children);
  };
  sortRec(roots);
  // Remove empty children arrays so hasChildren check stays same as before
  const clean = (list: MenuItem[]): MenuItem[] =>
    list.map((m) => ({
      ...m,
      children: m.children?.length ? clean(m.children) : undefined,
    }));
  return clean(roots);
}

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
  const [contentTitle, setContentTitle] = useState("Dashboard");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [menuOpen, setMenuOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [menuWidth, setMenuWidth] = useState<number | null>(null);

  const [modules, setModules] = useState<UserModule[]>(() => getUserModulesCache() ?? []);

  const MENUS = useMemo(() => buildTree(modules), [modules]);

  const [dragWidth, setDragWidth] = useState(180);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const dragWidthRef = useRef(180);

  const menuRef = useRef<HTMLElement | null>(null);

  const [saverOn, setSaverOn] = useState(false);
  const saverOnRef = useRef(false);

  const onResizeDown = useCallback((e: React.PointerEvent) => {
    e.preventDefault();
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    if (!menuRef.current) return;
    const start = menuRef.current.offsetWidth;
    dragRef.current = { startX: e.clientX, startWidth: start };
    dragWidthRef.current = start;
    setDragWidth(start);
    setDragging(true);
  }, []);

  const [query, setQuery] = useState("");
  const isCollapsedVisual = dragging ? dragWidth <= MENU_COLLAPSED_WIDTH : collapsed;
  const crumbs = findPath(MENUS, active) ?? [];
  const visible = filterMenus(MENUS, query.trim().toLowerCase());

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      if (!dragRef.current) return;
      const dx = e.clientX - dragRef.current.startX;
      const isRight = document.documentElement.dataset.menuPosition === "1";
      const w = dragRef.current.startWidth + (isRight ? -dx : dx);
      const clamped = Math.max(MENU_COLLAPSED_WIDTH, w);
      dragWidthRef.current = clamped;
      setDragWidth(clamped);
    };
    const onUp = () => {
      const w = dragWidthRef.current;
      dragRef.current = null;
      setDragging(false);
      setCollapsed(w <= MENU_COLLAPSED_WIDTH);
      setMenuWidth(w);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [dragging]);

  // Screen saver: greetings after screenTime mins (from DB, via dataset) of no activity
  useEffect(() => {
    let last = Date.now();
    const activity = (e: Event) => {
      if (saverOnRef.current) {
        if (e.type === "keydown") {
          e.preventDefault();
          e.stopPropagation();
        }
        saverOnRef.current = false;
        setSaverOn(false);
      }
      last = Date.now();
    };

    const onVisibility = () => {
      if (document.hidden) return;
      last = Date.now();
      if (saverOnRef.current) {
        saverOnRef.current = false;
        setSaverOn(false);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);

    const tick = window.setInterval(() => {
      const mins = Number(document.documentElement.dataset.screenTime);
      if (!document.hidden && mins > 0 && !saverOnRef.current && Date.now() - last >= mins * 60_000) {
        saverOnRef.current = true;
        setSaverOn(true);
      }
    }, 1000);
    const events = ["mousemove", "pointerdown", "keydown", "wheel", "touchstart"] as const;
    events.forEach((ev) => window.addEventListener(ev, activity, true));
    return () => {
      window.clearInterval(tick);
      document.removeEventListener("visibilitychange", onVisibility);
      events.forEach((ev) => window.removeEventListener(ev, activity, true));
    };
  }, []);

  // Hotkeys: read m.key directly from modules, no FUNCTIONALITY map.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (saverOnRef.current) return; // <-- add
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable))
        return;
      const letter = e.key.length === 1 ? e.key.toUpperCase() : "";
      if (!letter) return;
      const target = modules.find((m) => m.key && m.key.split("+").at(-1)?.trim().toUpperCase() === letter);
      if (!target) return;
      const path = findPath(MENUS, target.id);
      if (!path) return;
      e.preventDefault();
      navigateToMenuId(target.id);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modules, MENUS]);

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

  function navigateToMenuId(id: string) {
    const path = findPath(MENUS, id);
    if (!path) return;
    const leaf = path[path.length - 1];

    // Open all ancestors first — same for leaf and parent.
    const ancestors: Record<string, boolean> = {};
    path.slice(0, -1).forEach((m) => (ancestors[m.id] = true));

    if (leaf.children?.length) {
      setOpen((p) => ({ ...p, ...ancestors, [id]: true }));
      setMenuOpen(false);
      setQuery("");
      return;
    }

    setOpen({});
    setActive(id);
    setContentTitle(leaf.label);
    setMenuOpen(false);
    setQuery("");
  }

  function openFromDashboard(id: string) {
    setActive(id);
    setContentTitle(findPath(MENUS, id)?.at(-1)?.label ?? id);
  }

  // After Key Configuration save: keys changed, menu badges must update.
  // SettingsTabs calls this - we refetch user_modules (which now includes keys)
  // and rebuild menu from new cache.
  async function onKeyConfigurationSaved() {
    try {
      await syncUserModules();
      const modules = getUserModulesCache();
      if (!modules || modules.length === 0) {
        onToast("Unauthorised access — your permissions were revoked. Contact Store Owner.", "error");
        onLogout();
        return;
      }
      setModules(modules); // normal key-swap: menu rebuilds with new badges
    } catch (err) {
      onToast(getApiErrorMessage(err), "error");
      if (getApiErrorStatus(err) === 401) onSessionExpired();
    }
  }

  function renderItems(items: MenuItem[]) {
    return items.map((m) => {
      const hasChildren = !!m.children?.length;
      const isOpen = !!open[m.id];
      const badge = m.key; // menu, submenu, or leaf — if backend gave it a key, show it
      const icon = m.icon ? ICONS[m.icon] : undefined;

      return (
        <li key={m.id} className={isOpen ? "menu-li open" : "menu-li"}>
          <button
            className={active === m.id ? "menu-item active" : "menu-item"}
            onClick={() => select(m.id, hasChildren)}
            aria-expanded={hasChildren ? isOpen : undefined}>
            {icon && <FontAwesomeIcon icon={icon} className="menu-icon" fixedWidth />}
            <span className="menu-label">{m.label}</span>
            {badge && <kbd className="menu-key-badge">{badge}</kbd>}
            {hasChildren && <span className="arrow">{isOpen ? "▾" : "▸"}</span>}
            <span className="tooltip">
              {m.label}
              {badge ? ` — ${badge}` : ""}
            </span>
          </button>
          {hasChildren && <ul className="submenu">{renderItems(m.children!)}</ul>}
        </li>
      );
    });
  }

  function renderContent() {
    switch (active) {
      case "dashboard":
        return <Dashboard onOpen={openFromDashboard} />;
      case "account":
        return <AccountTable onTitle={setContentTitle} onToast={onToast} onSessionExpired={onSessionExpired} />;
      case "settings":
        return (
          <SettingsTabs
            modules={modules}
            onToast={onToast}
            onSessionExpired={onSessionExpired}
            onKeyConfigurationSaved={onKeyConfigurationSaved}
            onCancel={() => {
              setActive("dashboard");
              setContentTitle("Dashboard");
            }}
          />
        );

      case "admin":
        return (
          <AdminTabs
            modules={modules}
            onToast={onToast}
            onSessionExpired={onSessionExpired}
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
    <div className="mainapp">
      <header className="mainapp-header">
        <button
          type="button"
          className={`icon-btn${menuOpen ? " is-open" : ""}`}
          onClick={() => setMenuOpen((v) => !v)}
          aria-label={menuOpen ? "Close menu" : "Open menu"}
          aria-expanded={menuOpen}>
          <span className="toggle-icon toggle-icon--bars">
            <FontAwesomeIcon icon={faBars} />
          </span>
          <span className="toggle-icon toggle-icon--close">
            <FontAwesomeIcon icon={faXmark} />
          </span>
        </button>
        <strong className="store">{storeName}</strong>
        <span className="mainapp-header-title">{contentTitle}</span>
        <span className="user">{username}</span>
        <button className="logout-btn" onClick={onLogout}>
          <FontAwesomeIcon icon={faSignOutAlt} /> Log out
        </button>
      </header>
      <div className="mainapp-body">
        <aside
          ref={menuRef}
          className={`${menuOpen ? "menu open" : "menu"}${isCollapsedVisual ? " collapsed" : ""}${dragging ? " dragging" : ""}`}
          style={
            {
              width: dragging ? dragWidth : (menuWidth ?? undefined),
              "--menu-collapsed-width": `${MENU_COLLAPSED_WIDTH}px`,
            } as React.CSSProperties
          }>
          <nav>
            <ul className="menu-list">{renderItems(visible)}</ul>
          </nav>
          <div className="menu-search">
            <div className="search-box">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search menu..."
                aria-label="Search menu"
              />
            </div>
          </div>
          <div className="menu-spacer" />
          <nav className="menu-crumbs" aria-label="Breadcrumb">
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

      {saverOn && (
        <div className="screensaver" role="presentation">
          <div className="screensaver-message">
            <div className="screensaver-greeting">
              {new Date().getHours() < 12
                ? "Good Morning"
                : new Date().getHours() < 17
                  ? "Good Afternoon"
                  : "Good Evening"}
              , {username}
            </div>
            <div className="screensaver-store">{storeName}</div>
          </div>
        </div>
      )}
    </div>
  );
}
