import { useState, useRef, useEffect } from "react";
import ConfirmDialog from "../../shared/ConfirmDialog";
import type { FormEvent } from "react";
import Field from "../../shared/Field";
import { handleEnterAsTab } from "../../../lib/enterAsTab";
import { isDirty } from "../../../lib/isDirty";
import { getJson, putJson, getApiErrorStatus, getApiErrorMessage } from "../../../lib/api";

import {
  applyMenuPosition,
  applyFontFamily,
  FONT_OPTIONS,
  applyFontSize,
  applyScreenTime,
} from "../../../lib/appearance";

import {
  getOptionsBillHeaderError,
  getOptionsSpecialMessageError,
  getOptionsBackupHistoryError,
  getOptionsCashHistoryError,
  getOptionsScreenTimeError,
} from "../../../lib/validation";
import type { ToastVariant } from "../../../types";
import type { UserModule } from "../../../lib/cache/userModulesCache";
import "../../shared/FormLayout.css";

type Props = {
  modules: UserModule[]; // <-- NEW: filtered list from SettingsTabs
  onCancel: () => void;
  onToast: (message: string, variant: ToastVariant) => void;
  onSessionExpired: () => void;
};

interface OptionsFormState {
  billHeader: string;
  specialMessage: string;
  autoPrint: boolean;
  printQRcode: boolean;
  autoApplyGst: boolean;
  autoApplyDiscount: boolean;
  overridePrice: boolean;
  stockAlerts: boolean;
  showCurrencyNotes: boolean;
  recordImei: boolean;
  fontFamily: string;
  fontSize: string;
  menuPosition: string;
  backupHistory: string;
  cashHistory: string;
  screenTime: string;
}
interface SettingsErrors {
  billHeader: string;
  specialMessage: string;
  backupHistory: string;
  cashHistory: string;
  screenTime: string;
}
const emptyForm: OptionsFormState = {
  billHeader: "",
  specialMessage: "",
  autoPrint: true,
  printQRcode: true,
  autoApplyGst: true,
  autoApplyDiscount: true,
  overridePrice: true,
  stockAlerts: true,
  showCurrencyNotes: false,
  recordImei: true,
  fontFamily: "poppins",
  fontSize: "1.1",
  menuPosition: "0",
  backupHistory: "",
  cashHistory: "",
  screenTime: "",
};
const emptyErrors: SettingsErrors = {
  billHeader: "",
  specialMessage: "",
  backupHistory: "",
  cashHistory: "",
  screenTime: "",
};
function fromApi(o: Record<string, string | null>): OptionsFormState {
  const b = (k: string) => o[k] === "1";
  const n = (k: string) => (o[k] == null || o[k] === "" ? "" : String(Number(o[k])));
  return {
    billHeader: o.billHeader ?? "",
    specialMessage: o.specialMessage ?? "",
    autoPrint: b("autoPrint"),
    printQRcode: b("printQRcode"),
    autoApplyGst: b("autoApplyGst"),
    autoApplyDiscount: b("autoApplyDiscount"),
    overridePrice: b("overridePrice"),
    stockAlerts: b("stockAlerts"),
    showCurrencyNotes: b("showCurrencyNotes"),
    recordImei: b("recordImei"),
    fontFamily: o.fontFamily ?? "poppins",
    fontSize: String(Number(o.fontSize ?? 1.1)),
    menuPosition: String(Number(o.menuPosition ?? 0)),
    backupHistory: n("backupHistory"),
    cashHistory: n("cashHistory"),
    screenTime: n("screenTime"),
  };
}
function toStorePayload(f: OptionsFormState) {
  return {
    billHeader: f.billHeader.trim(),
    specialMessage: f.specialMessage.trim(),
    autoPrint: f.autoPrint,
    printQRcode: f.printQRcode,
    autoApplyGst: f.autoApplyGst,
    autoApplyDiscount: f.autoApplyDiscount,
    overridePrice: f.overridePrice,
    stockAlerts: f.stockAlerts,
    showCurrencyNotes: f.showCurrencyNotes,
    recordImei: f.recordImei,
    backupHistory: f.backupHistory === "" ? null : Number(f.backupHistory),
    cashHistory: f.cashHistory === "" ? null : Number(f.cashHistory),
  };
}
function toUserPayload(f: OptionsFormState) {
  return {
    fontFamily: f.fontFamily.trim(),
    fontSize: f.fontSize.trim(),
    menuPosition: Number(f.menuPosition),
    screenTime: f.screenTime === "" ? null : Number(f.screenTime),
  };
}

type CheckKey =
  | "autoApplyGst"
  | "autoApplyDiscount"
  | "overridePrice"
  | "stockAlerts"
  | "showCurrencyNotes"
  | "recordImei";
type NullableKey = "backupHistory" | "cashHistory" | "screenTime";
type StringKey = "billHeader" | "specialMessage" | "fontFamily" | "fontSize" | "menuPosition" | NullableKey;
const CHECKS: { key: CheckKey; label: string }[] = [
  { key: "autoApplyGst", label: "Apply Gst automatically" },
  { key: "autoApplyDiscount", label: "Apply Discount automatically" },
  { key: "overridePrice", label: "Allow Override price" },
  { key: "stockAlerts", label: "Check Stock Level" },
  { key: "showCurrencyNotes", label: "Show Currency Notes" },
  { key: "recordImei", label: "IMEI Entry Mandatory" },
];

export default function OptionsForm({ modules, onCancel, onToast, onSessionExpired }: Props) {
  const [form, setForm] = useState<OptionsFormState>(emptyForm);
  const [base, setBase] = useState<OptionsFormState>(emptyForm);
  const [errors, setErrors] = useState<SettingsErrors>(emptyErrors);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const dirty = isDirty(form, base);
  const shown = (msg: string) => (submitted ? msg : "");

  const visibleSections = new Set(
    modules.filter((m) => m.module_type === "section" && m.parent_id === "settingsOptions").map((m) => m.id),
  );

  const showBillPrinting = visibleSections.has("optionsPrinting");
  const showBillingOptions = visibleSections.has("optionsBill");
  const showAppearance = visibleSections.has("optionsAppearance");

  useEffect(() => {
    getJson(`/options`)
      .then((d) => {
        const next = fromApi((d as { options: Record<string, string | null> }).options ?? {});
        setForm(next);
        setBase(next);
      })
      .catch((err) => {
        onToast(getApiErrorMessage(err), "error");
        if (getApiErrorStatus(err) === 401) onSessionExpired();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function resetForm() {
    setForm(base);
    setErrors(emptyErrors);
    setSubmitted(false);
  }
  function handleCancelClick() {
    if (!dirty) {
      onCancel();
      return;
    }
    setShowConfirm(true);
  }
  function handleConfirmYes() {
    setShowConfirm(false);
    formRef.current?.requestSubmit();
  }
  function handleConfirmNo() {
    setShowConfirm(false);
    resetForm();
    onCancel();
  }
  function validateAll(next: OptionsFormState): SettingsErrors {
    return {
      billHeader: getOptionsBillHeaderError(next.billHeader),
      specialMessage: getOptionsSpecialMessageError(next.specialMessage),
      backupHistory: getOptionsBackupHistoryError(next.backupHistory),
      cashHistory: getOptionsCashHistoryError(next.cashHistory),
      screenTime: getOptionsScreenTimeError(next.screenTime),
    };
  }
  function handleCheck(field: CheckKey | "autoPrint" | "printQRcode", value: boolean) {
    const next = { ...form, [field]: value };
    setForm(next);
    if (submitted) setErrors(validateAll(next));
  }
  function handleChange(field: StringKey, value: string) {
    if (field === "backupHistory" || field === "cashHistory" || field === "screenTime")
      value = value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1");
    const next = { ...form, [field]: value };
    setForm(next);
    if (submitted) setErrors(validateAll(next));
  }
  function handleToggleNullable(key: NullableKey, on: boolean, def: string) {
    const next = { ...form, [key]: on ? def : "" };
    setForm(next);
    if (submitted) setErrors(validateAll(next));
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    const formEl = e.currentTarget;
    const nextErrors = validateAll(form);
    setErrors(nextErrors);
    setSubmitted(true);
    if (Object.values(nextErrors).some(Boolean)) {
      setTimeout(() => {
        formEl.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      }, 0);
      return;
    }
    setSaving(true);
    try {
      const d = (await putJson("/options", { ...toStorePayload(form), ...toUserPayload(form) })) as {
        options: Record<string, string | null>;
      };
      onToast("Settings saved successfully", "success");
      const next = fromApi(d.options ?? {});
      setForm(next);
      setBase(next);
      applyMenuPosition(next.menuPosition);
      applyFontSize(next.fontSize);
      applyFontFamily(next.fontFamily);
      applyScreenTime(next.screenTime);
      setErrors(emptyErrors);
      setSubmitted(false);
      setTimeout(() => {
        formEl.querySelector<HTMLElement>("#set-billHeader")?.focus();
      }, 0);
    } catch (err) {
      onToast(getApiErrorMessage(err), "error");
      if (getApiErrorStatus(err) === 401) onSessionExpired();
    } finally {
      setSaving(false);
    }
  }

  const checkRow = (key: CheckKey | "autoPrint" | "printQRcode", label: string) => (
    <Field
      key={key}
      id={`set-${key}`}
      label={label}
      value={form[key] ? "1" : "0"}
      onChange={(v) => handleCheck(key, v === "1")}
      as="checkbox"
      submitted={submitted}
    />
  );
  const nullableRow = (key: NullableKey, label: string, unit: string, def: string) => (
    <div key={key}>
      <Field
        id={`set-${key}-enable`}
        label={label}
        value={form[key] !== "" ? "1" : "0"}
        onChange={(v) => handleToggleNullable(key, v === "1", def)}
        as={key === "screenTime" ? "switch" : "checkbox"}
        submitted={submitted}
      />
      {form[key] !== "" && (
        <Field
          id={`set-${key}`}
          label={`${label} (${unit})`}
          value={form[key]}
          onChange={(v) => handleChange(key, v)}
          error={shown(errors[key])}
          inputMode="numeric"
          required
          submitted={submitted}
        />
      )}
    </div>
  );

  return (
    <div className="form-page">
      <form ref={formRef} onSubmit={handleSubmit} onKeyDown={handleEnterAsTab} noValidate>
        <div className="form-grid form-grid--3">
          {showBillPrinting && (
            <fieldset className="form-column">
              <legend className="form-legend">Bill Printing</legend>
              <Field
                id="set-billHeader"
                label="Bill Header"
                value={form.billHeader}
                onChange={(v) => handleChange("billHeader", v)}
                error={shown(errors.billHeader)}
                required
                autoFocus
                submitted={submitted}
              />
              <Field
                id="set-specialMessage"
                label="Special Message"
                as="textarea"
                rows={2}
                value={form.specialMessage}
                onChange={(v) => handleChange("specialMessage", v)}
                error={shown(errors.specialMessage)}
                required
                submitted={submitted}
              />
              {checkRow("autoPrint", "Auto Bill Print")}
              {checkRow("printQRcode", "Print QR code in bills")}
            </fieldset>
          )}
          {showBillingOptions && (
            <fieldset className="form-column">
              <legend className="form-legend">Billing Options</legend>
              {CHECKS.map((c) => checkRow(c.key, c.label))}
              {nullableRow("backupHistory", "Delete Backup History", "days", "10")}
              {nullableRow("cashHistory", "Delete Cash Bills", "days", "10")}
            </fieldset>
          )}
          {showAppearance && (
            <fieldset className="form-column">
              <legend className="form-legend">Appearance</legend>

              <Field
                id="set-fontFamily"
                label="Font Family"
                value={form.fontFamily}
                onChange={(v) => handleChange("fontFamily", v)}
                as="select"
                options={FONT_OPTIONS.map((f) => f.label)}
                optionValues={FONT_OPTIONS.map((f) => f.value)}
                submitted={submitted}
              />

              <Field
                id="set-fontSize"
                label="Font Size"
                value={form.fontSize}
                onChange={(v) => handleChange("fontSize", v)}
                as="range"
                min={0.8}
                max={1.1}
                step={0.01}
                submitted={submitted}
              />
              <Field
                id="set-menuPosition"
                label="Menu Position"
                value={form.menuPosition}
                onChange={(v) => handleChange("menuPosition", v)}
                as="radio"
                name="menuPosition"
                options={["Left", "Right"]}
                optionValues={["0", "1"]}
                submitted={submitted}
              />
              {nullableRow("screenTime", "Screen Saver", "mins.", "30")}
            </fieldset>
          )}
        </div>
        <div className="form-actions">
          <button type="submit" className={`primary-button ${saving ? "is-saving" : ""}`} disabled={saving || !dirty}>
            Save
          </button>
          <button
            type="button"
            className={`secondary-button ${saving ? "is-saving" : ""}`}
            onClick={handleCancelClick}
            disabled={saving}>
            Cancel
          </button>
        </div>
      </form>
      {showConfirm && (
        <ConfirmDialog
          title="Save Changes"
          message="Do you want to save changes?"
          yesLabel="YES"
          noLabel="NO"
          onYes={handleConfirmYes}
          onNo={handleConfirmNo}
        />
      )}
    </div>
  );
}
