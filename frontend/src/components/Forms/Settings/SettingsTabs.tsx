import { useState } from "react";
import OptionsForm from "./OptionsForm";
import ChangePasswordForm from "./ChangePasswordForm";
import "./SettingsTabs.css";
import type { ToastVariant } from "../../../types";

type Props = {
  onCancel: () => void;
  onToast: (message: string, variant: ToastVariant) => void;
  storenumber: number;
  onSessionExpired: () => void;
};

// One Settings menu item, tabs inside it. No separate menu item per mini-module.
// All tabs stay mounted, inactive ones hidden — so unsaved text in one tab
// is NOT lost when you click another tab and come back.
type TabKey = "options" | "change-password" | "key-configuration" | "backups" | "contact-info" | "feedback";
const TABS: { key: TabKey; label: string }[] = [
  { key: "options", label: "Options" },
  { key: "change-password", label: "Change Password" },
  { key: "key-configuration", label: "Key Configuration" },
  { key: "backups", label: "Backups" },
  { key: "contact-info", label: "Contact-Info" },
  { key: "feedback", label: "Feedback" },
];

function ComingSoon({ label }: { label: string }) {
  return (
    <div className="account-page settings-coming-soon">
      <p>{label} — coming soon.</p>
    </div>
  );
}

export default function SettingsTabs({ onCancel, onToast, storenumber, onSessionExpired }: Props) {
  const [tab, setTab] = useState<TabKey>("options");
  return (
    <div className="settings-tabs-page">
      <div className="settings-tabs" role="tablist" aria-label="Settings">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            className={tab === t.key ? "settings-tab settings-tab-active" : "settings-tab"}
            onClick={() => setTab(t.key)}>
            {t.label}
          </button>
        ))}
      </div>
      {/* Keep mounted, hide with CSS — preserves each tab's unsaved state. */}
      <div className={tab === "options" ? "settings-tab-panel" : "settings-tab-panel settings-tab-panel-hidden"}>
        <OptionsForm
          onCancel={onCancel}
          onToast={onToast}
          storenumber={storenumber}
          onSessionExpired={onSessionExpired}
        />
      </div>
      <div
        className={tab === "change-password" ? "settings-tab-panel" : "settings-tab-panel settings-tab-panel-hidden"}>
        <ChangePasswordForm onToast={onToast} onSessionExpired={onSessionExpired} onCancel={onCancel} />
      </div>
      <div
        className={tab === "key-configuration" ? "settings-tab-panel" : "settings-tab-panel settings-tab-panel-hidden"}>
        <ComingSoon label="Key Configuration" />
      </div>
      <div className={tab === "backups" ? "settings-tab-panel" : "settings-tab-panel settings-tab-panel-hidden"}>
        <ComingSoon label="Backups" />
      </div>
      <div className={tab === "contact-info" ? "settings-tab-panel" : "settings-tab-panel settings-tab-panel-hidden"}>
        <ComingSoon label="Contact-Info" />
      </div>
      <div className={tab === "feedback" ? "settings-tab-panel" : "settings-tab-panel settings-tab-panel-hidden"}>
        <ComingSoon label="Feedback" />
      </div>
    </div>
  );
}
