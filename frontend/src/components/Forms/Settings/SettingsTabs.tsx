import { useState, useEffect, useRef, type CSSProperties } from "react";
import OptionsForm from "./OptionsForm";
import ChangePasswordForm from "./ChangePasswordForm";
import "./SettingsTabs.css";
import type { ToastVariant } from "../../../types";
import ContactInfoForm from "./ContactInfoForm";
import FeedbackForm from "./FeedbackForm";
import KeyConfigurationForm from "./KeyConfigurationForm";
import type { UserModule } from "../../../lib/cache/userModulesCache";

type Props = {
  modules: UserModule[]; // <-- NEW: filtered list from MainApp (/user_modules)
  onCancel: () => void;
  onToast: (message: string, variant: ToastVariant) => void;
  onSessionExpired: () => void;
  onKeyConfigurationSaved?: () => void | Promise<void>;
};

// Layout only — NOT permission. Permission is: is this tab in `modules`?
// If a tab is not in modules, it is not rendered at all.
type TabMode = "left" | "center";
const TAB_LAYOUT: Record<string, { mode: TabMode; formWidth: string }> = {
  settingsOptions: { mode: "left", formWidth: "100%" },
  settingsChangePassword: { mode: "center", formWidth: "350px" },
  settingsKeys: { mode: "center", formWidth: "450px" },
  settingsBackup: { mode: "center", formWidth: "500px" },
  settingsContact: { mode: "center", formWidth: "380px" },
  settingsFeedback: { mode: "center", formWidth: "450px" },
};

function ComingSoon({ label }: { label: string }) {
  return (
    <div className="settings-coming-soon">
      <p>{label} — coming soon.</p>
    </div>
  );
}

function Panel({
  index,
  mode,
  formWidth,
  tabCount,
  active,
  children,
}: {
  index: number;
  mode: TabMode;
  formWidth: string;
  tabCount: number;
  active: boolean;
  children: React.ReactNode;
}) {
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
      className={active ? "settings-tab-panel" : "settings-tab-panel settings-tab-panel-hidden"}
      data-mode={mode}
      style={{ "--tab-index": index, "--form-width": formWidth, "--tab-count": tabCount } as CSSProperties}>
      {children}
    </div>
  );
}

export default function SettingsTabs({ modules, onCancel, onToast, onSessionExpired, onKeyConfigurationSaved }: Props) {
  // VISIBLE TABS = only tabs backend returned.
  // No role for Backups -> no Backups tab. No role for Feedback -> no Feedback tab.
  // Always-allowed (change-password, key-configuration, options) are always in modules, so always shown.
  const visibleTabs = modules
    .filter((m) => m.module_type === "tab" && m.parent_id === "settings" && TAB_LAYOUT[m.id])
    .sort((a, b) => {
      const pa = a.sort_order.split(".").map(Number);
      const pb = b.sort_order.split(".").map(Number);
      for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const d = (pa[i] ?? 0) - (pb[i] ?? 0);
        if (d !== 0) return d;
      }
      return 0;
    });

  // Active tab = first visible tab, not hardcoded "options".
  // If user has no "options" permission, "options" must not be the default.
  const [tab, setTab] = useState<string>(() => visibleTabs[0]?.id ?? "");
  useEffect(() => {
    // If current tab is no longer visible (permissions revoked while open),
    // fall back to first visible tab.
    if (!visibleTabs.some((t) => t.id === tab)) {
      setTab(visibleTabs[0]?.id ?? "");
    }
  }, [visibleTabs, tab]);

  function renderTabContent(id: string) {
    switch (id) {
      case "settingsOptions":
        return (
          <OptionsForm
            modules={modules} // <-- ADD THIS, modules is already in SettingsTabs Props
            onCancel={onCancel}
            onToast={onToast}
            onSessionExpired={onSessionExpired}
          />
        );
      case "settingsChangePassword":
        return <ChangePasswordForm onToast={onToast} onSessionExpired={onSessionExpired} onCancel={onCancel} />;
      case "settingsKeys":
        return (
          <KeyConfigurationForm
            modules={modules}
            onToast={onToast}
            onSessionExpired={onSessionExpired}
            onCancel={onCancel}
            onKeyConfigurationSaved={onKeyConfigurationSaved}
          />
        );
      case "settingsBackup":
        return <ComingSoon label="Backups" />;
      case "settingsContact":
        return <ContactInfoForm onToast={onToast} onSessionExpired={onSessionExpired} onCancel={onCancel} />;
      case "settingsFeedback":
        return <FeedbackForm onToast={onToast} onSessionExpired={onSessionExpired} onCancel={onCancel} />;
      default:
        return null;
    }
  }

  if (visibleTabs.length === 0) {
    return (
      <div className="settings-coming-soon">
        <p>No Settings access.</p>
      </div>
    );
  }

  return (
    <div className="settings-tabs-page" style={{ "--tab-count": visibleTabs.length } as CSSProperties}>
      <div className="settings-tabs" role="tablist" aria-label="Settings">
        {visibleTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={tab === t.id ? "settings-tab settings-tab-active" : "settings-tab"}
            onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {visibleTabs.map((t, i) => {
        const layout = TAB_LAYOUT[t.id];
        return (
          <Panel
            key={t.id}
            index={i}
            mode={layout.mode}
            tabCount={visibleTabs.length}
            formWidth={layout.formWidth}
            active={tab === t.id}>
            {renderTabContent(t.id)}
          </Panel>
        );
      })}
    </div>
  );
}
