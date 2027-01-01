import { useState, useEffect, useRef, type CSSProperties } from "react";
import UsersForm from "./UsersForm";
import DisplayMessagesForm from "./DisplayMessagesForm";
import "./AdminTabs.css";
import type { ToastVariant } from "../../../types";
import type { UserModule } from "../../../lib/cache/userModulesCache";

type Props = {
  modules: UserModule[];
  onCancel: () => void;
  onToast: (message: string, variant: ToastVariant) => void;
  onSessionExpired: () => void;
};

// Layout only — NOT permission. Permission is: is this tab in `modules`?
const TAB_IDS = ["adminUsers", "adminDisplayMessages"];

function Panel({ active, children }: { active: boolean; children: React.ReactNode }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const lastFocusedId = useRef<string>("");

  useEffect(() => {
    if (!active) return;
    const t = setTimeout(() => {
      const root = panelRef.current;
      if (!root) return;
      const target =
        (lastFocusedId.current ? root.querySelector<HTMLElement>(`#${CSS.escape(lastFocusedId.current)}`) : null) ??
        root.querySelector<HTMLElement>("[autofocus]") ??
        root.querySelector<HTMLElement>("textarea:not([disabled])") ??
        root.querySelector<HTMLElement>(
          'input:not([type="hidden"]):not([type="radio"]):not([type="checkbox"]):not([disabled]), select:not([disabled])',
        ) ??
        root.querySelector<HTMLElement>("input:not([disabled])");
      target?.focus();
    }, 0);
    return () => clearTimeout(t);
  }, [active]);

  return (
    <div
      ref={panelRef}
      onFocus={(e) => {
        if ((e.target as HTMLElement).id) {
          lastFocusedId.current = (e.target as HTMLElement).id;
        }
      }}
      className={active ? "admin-tab-panel" : "admin-tab-panel admin-tab-panel-hidden"}>
      {children}
    </div>
  );
}

export default function AdminTabs({ modules, onCancel, onToast, onSessionExpired }: Props) {
  const visibleTabs = modules
    .filter((m) => m.module_type === "tab" && m.parent_id === "admin" && TAB_IDS.includes(m.id))
    .sort((a, b) => {
      const pa = a.sort_order.split(".").map(Number);
      const pb = b.sort_order.split(".").map(Number);
      for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const d = (pa[i] ?? 0) - (pb[i] ?? 0);
        if (d !== 0) return d;
      }
      return 0;
    });

  const [tab, setTab] = useState<string>(() => visibleTabs[0]?.id ?? "");
  useEffect(() => {
    if (!visibleTabs.some((t) => t.id === tab)) {
      setTab(visibleTabs[0]?.id ?? "");
    }
  }, [visibleTabs, tab]);

  function renderTabContent(id: string) {
    switch (id) {
      case "adminUsers":
        return (
          <UsersForm modules={modules} onToast={onToast} onSessionExpired={onSessionExpired} onCancel={onCancel} />
        );
      case "adminDisplayMessages":
        return <DisplayMessagesForm onToast={onToast} onSessionExpired={onSessionExpired} onCancel={onCancel} />;
      default:
        return null;
    }
  }

  if (visibleTabs.length === 0) {
    return (
      <div className="admin-coming-soon">
        <p>No Admin access.</p>
      </div>
    );
  }

  return (
    <div className="admin-tabs-page">
      <div className="admin-tabs" role="tablist" aria-orientation="vertical" aria-label="Admin">
        {visibleTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id ? "admin-tab admin-tab-active" : "admin-tab"}
            onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      <div className="admin-tab-panels">
        {visibleTabs.map((t) => (
          <Panel key={t.id} active={tab === t.id}>
            {renderTabContent(t.id)}
          </Panel>
        ))}
      </div>
    </div>
  );
}
