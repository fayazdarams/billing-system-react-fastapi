import { useState, useRef, useEffect } from "react";
import ConfirmDialog from "../../shared/ConfirmDialog";
import type { FormEvent } from "react";
import Field from "../../shared/Field";
import { handleEnterAsTab } from "../../../lib/enterAsTab";
import { isDirty } from "../../../lib/isDirty";
import { getJson, putJson, getApiErrorStatus, getApiErrorMessage } from "../../../lib/api";
import type { ToastVariant } from "../../../types";
import "../../shared/FormLayout.css";
import {
  getOptionsBillHeaderError,
  getOptionsSpecialMessageError,
  getOptionsBackupHistoryError,
  getOptionsCashHistoryError,
  getOptionsScreenTimeError,
  getOptionsFontSizeError,
  getOptionsMenuPositionError,
} from "../../../lib/validation";

type Props = {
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
  fontSize: string;
  menuPosition: string;
  backupHistory: string;
  cashHistory: string;
  screenTime: string;
}

interface OptionsErrors {
  billHeader: string;
  specialMessage: string;
  backupHistory: string;
  cashHistory: string;
  screenTime: string;
  fontSize: string;
  menuPosition: string;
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
  fontSize: "1.1",
  menuPosition: "0",
  backupHistory: "",
  cashHistory: "",
  screenTime: "",
};

const emptyErrors: OptionsErrors = {
  billHeader: "",
  specialMessage: "",
  backupHistory: "",
  cashHistory: "",
  screenTime: "",
  fontSize: "",
  menuPosition: "",
};

// API shape: booleans come back as "1"/"0", numbers as strings.
// fromApi converts them once, so the form only ever deals with
// booleans for checks and strings for text/number fields.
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
    fontSize: String(Number(o.fontSize ?? 1.1)),
    menuPosition: String(Number(o.menuPosition ?? 0)),
    backupHistory: n("backupHistory"),
    cashHistory: n("cashHistory"),
    screenTime: n("screenTime"),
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
type StringKey = "billHeader" | "specialMessage" | "fontSize" | "menuPosition" | NullableKey;

const CHECKS: { key: CheckKey; label: string }[] = [
  { key: "autoApplyGst", label: "Apply Gst automatically" },
  { key: "autoApplyDiscount", label: "Apply Discount automatically" },
  { key: "overridePrice", label: "Allow Override price" },
  { key: "stockAlerts", label: "Check Stock Level" },
  { key: "showCurrencyNotes", label: "Show Currency Notes" },
  { key: "recordImei", label: "IMEI Entry Mandatory" },
];

export default function OptionsForm({ onCancel, onToast, onSessionExpired }: Props) {
  // Single-object pattern, same as AccountForm / ContactInfoForm / ChangePasswordForm.
  const [form, setForm] = useState<OptionsFormState>(emptyForm);
  const [base, setBase] = useState<OptionsFormState>(emptyForm);
  const [errors, setErrors] = useState<OptionsErrors>(emptyErrors);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const dirty = isDirty(form, base);
  const shown = (msg: string) => (submitted ? msg : "");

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

  function validateAll(next: OptionsFormState): OptionsErrors {
    return {
      billHeader: getOptionsBillHeaderError(next.billHeader),
      specialMessage: getOptionsSpecialMessageError(next.specialMessage),
      backupHistory: getOptionsBackupHistoryError(next.backupHistory),
      cashHistory: getOptionsCashHistoryError(next.cashHistory),
      screenTime: getOptionsScreenTimeError(next.screenTime),
      fontSize: getOptionsFontSizeError(next.fontSize),
      menuPosition: getOptionsMenuPositionError(next.menuPosition),
    };
  }

  function handleCheck(field: CheckKey | "autoPrint" | "printQRcode", value: boolean) {
    const next = { ...form, [field]: value };
    setForm(next);
    if (submitted) setErrors(validateAll(next));
  }

  function handleChange(field: StringKey, value: string) {
    if (field === "backupHistory" || field === "cashHistory" || field === "screenTime")
      value = value.replace(/[^0-9]/g, "");
    if (field === "fontSize") value = value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1");
    const next = { ...form, [field]: value };
    setForm(next);
    if (submitted) setErrors(validateAll(next));
  }

  function handleToggleNullable(field: NullableKey, on: boolean, def: string) {
    handleChange(field, on ? def : "");
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    if (!dirty) {
      onToast("No changes to update", "info");
      return;
    }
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
    // Null handling: same rule as the other forms.
    // Empty optional field = null. Required fields are sent trimmed.
    const payload = {
      billHeader: form.billHeader.trim(),
      specialMessage: form.specialMessage.trim(),
      autoPrint: form.autoPrint,
      printQRcode: form.printQRcode,
      autoApplyGst: form.autoApplyGst,
      autoApplyDiscount: form.autoApplyDiscount,
      overridePrice: form.overridePrice,
      stockAlerts: form.stockAlerts,
      showCurrencyNotes: form.showCurrencyNotes,
      recordImei: form.recordImei,
      fontSize: form.fontSize.trim(),
      menuPosition: Number(form.menuPosition),
      backupHistory: form.backupHistory === "" ? null : Number(form.backupHistory),
      cashHistory: form.cashHistory === "" ? null : Number(form.cashHistory),
      screenTime: form.screenTime === "" ? null : Number(form.screenTime),
    };
    setSaving(true);
    try {
      const d = (await putJson("/options", payload)) as { options: Record<string, string | null> };
      onToast("Settings saved successfully", "success");
      // Trust server response, not local values — same as the other forms.
      const next = fromApi(d.options ?? {});
      setForm(next);
      setBase(next);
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

  // Old form: Backup / Cash = plain checkbox, Screen Saver = switch. Keep that distinction.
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
              //hint="Shift+Enter : Next line"
              submitted={submitted}
            />
            {checkRow("autoPrint", "Auto Bill Print")}
            {checkRow("printQRcode", "Print QR code in bills")}
          </fieldset>
          <fieldset className="form-column">
            <legend className="form-legend">Billing Options</legend>
            {CHECKS.map((c) => checkRow(c.key, c.label))}
            {nullableRow("backupHistory", "Delete Backup History", "days", "10")}
            {nullableRow("cashHistory", "Delete Cash Bills", "days", "10")}
          </fieldset>
          <fieldset className="form-column">
            <legend className="form-legend">Appearance</legend>
            <Field
              id="set-fontSize"
              label="Font Size"
              value={form.fontSize}
              onChange={(v) => handleChange("fontSize", v)}
              as="range"
              min={0.7}
              max={1.25}
              step={0.05}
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
