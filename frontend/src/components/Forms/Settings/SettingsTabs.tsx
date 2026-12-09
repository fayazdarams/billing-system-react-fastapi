import { useState, type CSSProperties } from "react";
import OptionsForm from "./OptionsForm";
import ChangePasswordForm from "./ChangePasswordForm";
import "./SettingsTabs.css";
import type { ToastVariant } from "../../../types";
import ContactInfoForm from "./ContactInfoForm";
import FeedbackForm from "./FeedbackForm";
import KeyConfigurationForm from "./KeyConfigurationForm";

type Props = {
  onCancel: () => void;
  onToast: (message: string, variant: ToastVariant) => void;
  onSessionExpired: () => void;
  // Pushed up from KeyConfigurationForm after save, then up to MainApp,
  // so menu badges + hotkeys update immediately — no refetch, no refresh.
  onKeyConfigurationSaved?: (rows: { key: string; functionality: string }[]) => void;
};

// One Settings menu item, tabs inside it. No separate menu item per mini-module.
// All tabs stay mounted, inactive ones hidden — unsaved text in one tab
// is NOT lost when you click another tab and come back.
// ALIGNMENT RULE (locked):
//   - Form ALWAYS appears below its tab.
//   - Options: tab LEFT of form, form = full width.
//   - Every other tab: tab CENTERED over form, form = one column, 300-700px.
//   To change a tab's width, change ONLY its formWidth below. Nothing else moves.
type TabMode = "left" | "center";
type TabKey = "options" | "change-password" | "key-configuration" | "backups" | "contact-info" | "feedback";
const TABS: { key: TabKey; label: string; mode: TabMode; formWidth: string }[] = [
  { key: "options", label: "Options", mode: "left", formWidth: "100%" },
  { key: "change-password", label: "Change Password", mode: "center", formWidth: "350px" },
  { key: "key-configuration", label: "Key Configuration", mode: "center", formWidth: "450px" },
  { key: "backups", label: "Backups", mode: "center", formWidth: "500px" },
  { key: "contact-info", label: "Contact-Info", mode: "center", formWidth: "380px" },
  { key: "feedback", label: "Feedback", mode: "center", formWidth: "450px" },
];

function ComingSoon({ label }: { label: string }) {
  return (
    <div className="settings-coming-soon">
      <p>{label} — coming soon.</p>
    </div>
  );
}

// One panel per tab, each carrying its OWN position + width + mode.
// Hidden panels stay mounted (display: none), so their unsaved state survives.
function Panel({
  index,
  tab,
  active,
  children,
}: {
  index: number;
  tab: (typeof TABS)[number];
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      className={active ? "settings-tab-panel" : "settings-tab-panel settings-tab-panel-hidden"}
      data-mode={tab.mode}
      style={{ "--tab-index": index, "--form-width": tab.formWidth } as CSSProperties}>
      {children}
    </div>
  );
}

export default function SettingsTabs({ onCancel, onToast, onSessionExpired, onKeyConfigurationSaved }: Props) {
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
      <Panel index={0} tab={TABS[0]} active={tab === "options"}>
        <OptionsForm onCancel={onCancel} onToast={onToast} onSessionExpired={onSessionExpired} />
      </Panel>
      <Panel index={1} tab={TABS[1]} active={tab === "change-password"}>
        <ChangePasswordForm onToast={onToast} onSessionExpired={onSessionExpired} onCancel={onCancel} />
      </Panel>
      <Panel index={2} tab={TABS[2]} active={tab === "key-configuration"}>
        <KeyConfigurationForm
          onToast={onToast}
          onSessionExpired={onSessionExpired}
          onCancel={onCancel}
          onSaved={onKeyConfigurationSaved}
        />
      </Panel>
      <Panel index={3} tab={TABS[3]} active={tab === "backups"}>
        <ComingSoon label="Backups" />
      </Panel>
      <Panel index={4} tab={TABS[4]} active={tab === "contact-info"}>
        <ContactInfoForm onToast={onToast} onSessionExpired={onSessionExpired} onCancel={onCancel} />
      </Panel>
      <Panel index={5} tab={TABS[5]} active={tab === "feedback"}>
        <FeedbackForm onToast={onToast} onSessionExpired={onSessionExpired} onCancel={onCancel} />
      </Panel>
    </div>
  );
}
