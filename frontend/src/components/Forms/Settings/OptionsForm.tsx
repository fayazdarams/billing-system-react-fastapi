import { useState, useRef, useEffect } from "react";
import ConfirmDialog from "../../shared/ConfirmDialog";
import type { FormEvent } from "react";
import Field from "../../shared/Field";
import { handleEnterAsTab } from "../../../lib/enterAsTab";
import { getJson, putJson, getApiErrorStatus, getApiErrorMessage } from "../../../lib/api";
import type { ToastVariant } from "../../../types";
import "../../shared/FormLayout.css";
import "../../shared/FormLayout.css";

type Props = {
  onCancel: () => void;
  onToast: (message: string, variant: ToastVariant) => void;
  storenumber: number;
  onSessionExpired: () => void;
};
interface SettingsErrors {
  billHeader: string;
  specialMessage: string;
  backupHistory: string;
  cashHistory: string;
  screenTime: string;
  fontSize: string;
  menuPosition: string;
}
const emptyErrors: SettingsErrors = {
  billHeader: "",
  specialMessage: "",
  backupHistory: "",
  cashHistory: "",
  screenTime: "",
  fontSize: "",
  menuPosition: "",
};

function fromApi(o: Record<string, string | null>) {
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
const CHECKS: { key: string; label: string }[] = [
  { key: "autoApplyGst", label: "Apply Gst automatically" },
  { key: "autoApplyDiscount", label: "Apply Discount automatically" },
  { key: "overridePrice", label: "Allow Override price" },
  { key: "stockAlerts", label: "Check Stock Level" },
  { key: "showCurrencyNotes", label: "Show Currency Notes" },
  { key: "recordImei", label: "IMEI Entry Mandatory" },
];

export default function OptionsForm({ onCancel, onToast, storenumber, onSessionExpired }: Props) {
  const [billHeader, setBillHeader] = useState("");
  const [specialMessage, setSpecialMessage] = useState("");
  const [autoPrint, setAutoPrint] = useState(true);
  const [printQRcode, setPrintQRcode] = useState(true);
  const [autoApplyGst, setAutoApplyGst] = useState(true);
  const [autoApplyDiscount, setAutoApplyDiscount] = useState(true);
  const [overridePrice, setOverridePrice] = useState(true);
  const [stockAlerts, setStockAlerts] = useState(true);
  const [showCurrencyNotes, setShowCurrencyNotes] = useState(false);
  const [recordImei, setRecordImei] = useState(true);
  const [fontSize, setFontSize] = useState("1.1");
  const [menuPosition, setMenuPosition] = useState("0");
  const [backupHistory, setBackupHistory] = useState("");
  const [cashHistory, setCashHistory] = useState("");
  const [screenTime, setScreenTime] = useState("");
  const [errors, setErrors] = useState<SettingsErrors>(emptyErrors);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const shown = (msg: string) => (submitted ? msg : "");
  const [showConfirm, setShowConfirm] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const [base, setBase] = useState(() => fromApi({}));
  const setters: Record<string, (v: never) => void> = {
    billHeader: setBillHeader as never,
    specialMessage: setSpecialMessage as never,
    autoPrint: setAutoPrint as never,
    printQRcode: setPrintQRcode as never,
    autoApplyGst: setAutoApplyGst as never,
    autoApplyDiscount: setAutoApplyDiscount as never,
    overridePrice: setOverridePrice as never,
    stockAlerts: setStockAlerts as never,
    showCurrencyNotes: setShowCurrencyNotes as never,
    recordImei: setRecordImei as never,
    fontSize: setFontSize as never,
    menuPosition: setMenuPosition as never,
    backupHistory: setBackupHistory as never,
    cashHistory: setCashHistory as never,
    screenTime: setScreenTime as never,
  };
  const current = {
    billHeader,
    specialMessage,
    autoPrint,
    printQRcode,
    autoApplyGst,
    autoApplyDiscount,
    overridePrice,
    stockAlerts,
    showCurrencyNotes,
    recordImei,
    fontSize,
    menuPosition,
    backupHistory,
    cashHistory,
    screenTime,
  };
  const isDirty = Object.keys(base).some((k) => (base as never)[k] !== (current as never)[k]);
  function apply(next: ReturnType<typeof fromApi>) {
    (Object.keys(next) as (keyof typeof next)[]).forEach((k) => setters[k](next[k] as never));
    setBase(next);
  }
  useEffect(() => {
    getJson(`/settings?storenumber=${storenumber}`)
      .then((d) => apply(fromApi((d as { options: Record<string, string | null> }).options ?? {})))
      .catch((err) => {
        onToast(getApiErrorMessage(err), "error");
        if (getApiErrorStatus(err) === 401) onSessionExpired();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storenumber]);
  function handleCancelClick() {
    if (!isDirty) {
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
  function resetForm() {
    apply(base);
    setErrors(emptyErrors);
    setSubmitted(false);
  }
  function validateAll(next: typeof current): SettingsErrors {
    const num = (v: string, min: number, max: number, label: string) => {
      if (v === "") return "";
      const n = Number(v);
      return !Number.isInteger(n) || n < min || n > max ? `${label} must be between ${min} and ${max}` : "";
    };
    return {
      billHeader: next.billHeader.trim() ? "" : "Please enter Bill Header",
      specialMessage: next.specialMessage.trim() ? "" : "Please enter Special Message",
      backupHistory: num(next.backupHistory, 1, 30, "Delete Backup History"),
      cashHistory: num(next.cashHistory, 1, 30, "Delete Cash Bills"),
      screenTime: num(next.screenTime, 1, 300, "Screen Timer"),
      fontSize:
        Number(next.fontSize) >= 0.7 && Number(next.fontSize) <= 1.25 ? "" : "Font Size must be between 0.7 and 1.25",
      menuPosition: next.menuPosition === "0" || next.menuPosition === "1" ? "" : "Menu Position must be Left or Right",
    };
  }
  function handleCheck(field: string, value: boolean) {
    setters[field](value as never);
    if (submitted) setErrors(validateAll({ ...current, [field]: value }));
  }
  function handleChange(field: string, value: string) {
    if (field === "backupHistory" || field === "cashHistory" || field === "screenTime")
      value = value.replace(/[^0-9]/g, "");
    if (field === "fontSize") value = value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1");
    setters[field](value as never);
    if (submitted) setErrors(validateAll({ ...current, [field]: value }));
  }
  function handleToggleNullable(field: "backupHistory" | "cashHistory" | "screenTime", on: boolean, def: string) {
    handleChange(field, on ? def : "");
  }
  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    if (!isDirty) {
      onToast("No changes to update", "info");
      return;
    }
    const form = e.currentTarget;
    const nextErrors = validateAll(current);
    setErrors(nextErrors);
    setSubmitted(true);
    if (Object.values(nextErrors).some(Boolean)) {
      setTimeout(() => {
        form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      }, 0);
      return;
    }
    const payload = {
      billHeader: billHeader.trim(),
      specialMessage: specialMessage.trim(),
      autoPrint,
      printQRcode,
      autoApplyGst,
      autoApplyDiscount,
      overridePrice,
      stockAlerts,
      showCurrencyNotes,
      recordImei,
      fontSize: fontSize.trim(),
      menuPosition: Number(menuPosition),
      backupHistory: backupHistory === "" ? null : Number(backupHistory),
      cashHistory: cashHistory === "" ? null : Number(cashHistory),
      screenTime: screenTime === "" ? null : Number(screenTime),
      storenumber,
    };
    setSaving(true);
    try {
      const d = (await putJson("/settings", payload)) as { options: Record<string, string | null> };
      onToast("Settings saved successfully", "success");
      apply(fromApi(d.options ?? {}));
      setTimeout(() => {
        form.querySelector<HTMLElement>("#set-billHeader")?.focus();
      }, 0);
    } catch (err) {
      onToast(getApiErrorMessage(err), "error");
      if (getApiErrorStatus(err) === 401) onSessionExpired();
    } finally {
      setSaving(false);
    }
  }
  const checkRow = (key: string, label: string) => (
    <Field
      key={key}
      id={`set-${key}`}
      label={label}
      value={(current as never)[key] ? "1" : "0"}
      onChange={(v) => handleCheck(key, v === "1")}
      as="checkbox"
      submitted={submitted}
    />
  );
  // Old form: Backup / Cash = plain checkbox, Screen Saver = switch. Keep that distinction.
  const nullableRow = (
    key: "backupHistory" | "cashHistory" | "screenTime",
    label: string,
    unit: string,
    def: string,
  ) => (
    <div key={key}>
      <Field
        id={`set-${key}-enable`}
        label={label}
        value={current[key] !== "" ? "1" : "0"}
        onChange={(v) => handleToggleNullable(key, v === "1", def)}
        as={key === "screenTime" ? "switch" : "checkbox"}
        submitted={submitted}
      />
      {current[key] !== "" && (
        <Field
          id={`set-${key}`}
          label={`${label} (${unit})`}
          value={current[key]}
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
              value={billHeader}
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
              value={specialMessage}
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
              value={fontSize}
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
              value={menuPosition}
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
        <div className="actions">
          <button type="submit" className={`primary-button ${saving ? "is-saving" : ""}`} disabled={saving || !isDirty}>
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
