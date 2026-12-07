import { useState, useRef } from "react";
import ConfirmDialog from "../shared/ConfirmDialog";
import type { FormEvent } from "react";
import Field from "../shared/Field";
import { handleEnterAsTab } from "../../lib/enterAsTab";
import { isDirty } from "../../lib/isDirty";
import type { AccountRow } from "../../lib/accountsCache";
import {
  getAccountAadharError,
  getAccountAddressError,
  getAccountGstError,
  getAccountNameError,
  getAccountOpeningBalanceError,
  getAccountPanError,
  getAccountTypeError,
  getEmailError,
  getMobileError,
} from "../../lib/validation";
import { postJson, putJson, getApiErrorStatus, getApiErrorMessage } from "../../lib/api";
import type { ToastVariant } from "../../types";

type Props = {
  initialAccount?: AccountRow;
  onCancel: () => void;
  onToast: (message: string, variant: ToastVariant) => void;
  onSessionExpired: () => void;
};

interface AccountFormState {
  name: string;
  address: string;
  mobile: string;
  whatsapp: string;
  email: string;
  aadhar: string;
  gstin: string;
  pan: string;
  openingBalance: string;
  openingBalanceType: string;
}

interface AccountErrors {
  name: string;
  address: string;
  mobile: string;
  whatsapp: string;
  email: string;
  aadhar: string;
  gstin: string;
  pan: string;
  openingBalance: string;
  openingBalanceType: string;
}

const emptyForm: AccountFormState = {
  name: "",
  address: "",
  mobile: "",
  whatsapp: "",
  email: "",
  aadhar: "",
  gstin: "",
  pan: "",
  openingBalance: "0",
  openingBalanceType: "Dr",
};

const emptyErrors: AccountErrors = {
  name: "",
  address: "",
  mobile: "",
  whatsapp: "",
  email: "",
  aadhar: "",
  gstin: "",
  pan: "",
  openingBalance: "",
  openingBalanceType: "",
};

// initialAccount (camelCase, nullable optionals) -> form state (all strings).
// Same job as ContactInfoForm.fromApi: null -> "".
function fromInitial(a: AccountRow | undefined): AccountFormState {
  if (!a) return { ...emptyForm };
  return {
    name: a.name ?? "",
    address: a.address ?? "",
    mobile: a.mobile ?? "",
    whatsapp: a.whatsapp ?? "",
    email: a.email ?? "",
    aadhar: a.aadhar ?? "",
    gstin: a.gstin ?? "",
    pan: a.pan ?? "",
    openingBalance: a.openingBalance ?? "0",
    openingBalanceType: a.openingBalanceType ?? "Dr",
  };
}

// Server response after POST/PUT -> form state. Trust server, not local values.
function fromApi(d: Record<string, string | number | null>): AccountFormState {
  return {
    name: String(d.name ?? ""),
    address: String(d.address ?? ""),
    mobile: String(d.mobile ?? ""),
    whatsapp: String(d.whatsapp ?? ""),
    email: String(d.email ?? ""),
    aadhar: String(d.aadhar ?? ""),
    gstin: String(d.gstin ?? ""),
    pan: String(d.pan ?? ""),
    openingBalance: String(d.openingBalance ?? d.opening_balance ?? "0"),
    openingBalanceType: String(d.openingBalanceType ?? d.opening_balance_type ?? "Dr"),
  };
}

export default function AccountForm({ initialAccount, onCancel, onToast, onSessionExpired }: Props) {
  const isEditing = Boolean(initialAccount?.id);

  // Single-object pattern, same as ContactInfoForm.
  // useState(() => ...) so fromInitial runs once, not on every render.
  const [form, setForm] = useState<AccountFormState>(() => fromInitial(initialAccount));
  const [base, setBase] = useState<AccountFormState>(() => fromInitial(initialAccount));
  const [errors, setErrors] = useState<AccountErrors>(emptyErrors);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const shown = (msg: string) => (submitted ? msg : "");
  const [showConfirm, setShowConfirm] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);

  const dirty = isDirty(form, base);
  console.log("initialAccount: ", initialAccount);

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

  // Reset goes back to base (initial values in Edit, empty in New),
  // not always to empty. Otherwise Discard in Edit would blank the form.
  function resetForm() {
    setForm(base);
    setErrors(emptyErrors);
    setSubmitted(false);
  }

  function validateAll(next: AccountFormState): AccountErrors {
    return {
      name: getAccountNameError(next.name),
      address: getAccountAddressError(next.address),
      mobile: getMobileError(next.mobile, "Mobile"),
      whatsapp: getMobileError(next.whatsapp, "WhatsApp"),
      email: getEmailError(next.email),
      aadhar: getAccountAadharError(next.aadhar),
      gstin: getAccountGstError(next.gstin),
      pan: getAccountPanError(next.pan),
      openingBalance: getAccountOpeningBalanceError(next.openingBalance),
      openingBalanceType: getAccountTypeError(next.openingBalanceType),
    };
  }

  function handleChange(field: keyof AccountFormState, value: string) {
    if (field === "mobile" || field === "whatsapp") value = value.replace(/[^0-9]/g, "");
    if (field === "aadhar") value = value.replace(/[^0-9]/g, "");
    if (field === "openingBalance") {
      value = value.replace(/[^0-9.]/g, "").replace(/(\..*)\./g, "$1");
      if (value.includes(".")) {
        const [intPart, decPart] = value.split(".");
        value = intPart + "." + decPart.slice(0, 2); // still cap decimals at 2
      }

      if (value !== "" && value !== "." && Number(value) > 9999999999.99) {
        return; // ignore this keystroke / paste, keep previous value
      }
    }
    if (field === "pan") value = value.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (field === "gstin") value = value.toUpperCase().replace(/[^A-Z0-9]/g, "");

    // WhatsApp auto-fill: kept. Typing Mobile also fills WhatsApp.
    const next: AccountFormState = { ...form, [field]: value };
    if (field === "mobile") next.whatsapp = value;
    setForm(next);

    if (submitted) setErrors(validateAll(next));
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
    // Null handling: untouched, exactly as before.
    const payload = {
      name: form.name.trim(),
      address: form.address.trim(),
      mobile: form.mobile.trim(),
      whatsapp: form.whatsapp.trim(),
      email: form.email.trim() || null,
      aadhar: form.aadhar.trim() || null,
      gstin: form.gstin.trim().toUpperCase() || null,
      pan: form.pan.trim().toUpperCase() || null,
      openingBalance: form.openingBalance.trim() === "" ? "0" : form.openingBalance.trim(),
      openingBalanceType: form.openingBalanceType.trim(),
    };

    setSaving(true);

    try {
      const d = (
        isEditing ? await putJson(`/accounts/${initialAccount!.id}`, payload) : await postJson("/accounts", payload)
      ) as Record<string, string | number | null>;
      onToast(isEditing ? "Account updated successfully" : "Account saved successfully", "success");
      if (isEditing) {
        // Trust server response, not local values.
        // Guard: if backend returns only { message } with no row,
        // fall back to the submitted values instead of blanking the form.
        const next = typeof d?.name === "string" ? fromApi(d) : { ...form };
        setForm(next);
        setBase(next);
      } else {
        // New: blank for the next entry. base is already emptyForm here,
        // so resetForm() restores the empty form.
        resetForm();
      }
      setErrors(emptyErrors);
      setSubmitted(false);

      setTimeout(() => {
        formEl.querySelector<HTMLElement>("#acc-name")?.focus();
      }, 0);
    } catch (err) {
      onToast(getApiErrorMessage(err), "error");
      if (getApiErrorStatus(err) === 401) onSessionExpired();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="form-page">
      <form ref={formRef} onSubmit={handleSubmit} onKeyDown={handleEnterAsTab} noValidate>
        <div className="form-grid form-grid--2 form-grid--centered">
          <fieldset className="form-column">
            <legend className="form-legend">General Details</legend>
            <Field
              id="acc-name"
              label="Name"
              value={form.name}
              onChange={(value) => handleChange("name", value)}
              error={shown(errors.name)}
              required
              autoFocus
              submitted={submitted}
            />
            <Field
              id="acc-address"
              label="Address"
              as="textarea"
              rows={4}
              value={form.address}
              onChange={(value) => handleChange("address", value)}
              error={shown(errors.address)}
              required
              hint="Shift+Enter : Next line"
              submitted={submitted}
            />
            <Field
              id="acc-gstin"
              label="GSTIN/UIN Number"
              value={form.gstin}
              onChange={(value) => handleChange("gstin", value)}
              error={shown(errors.gstin)}
              maxLength={15}
              submitted={submitted}
            />
            <Field
              id="acc-pan"
              label="PAN Number"
              value={form.pan}
              onChange={(value) => handleChange("pan", value)}
              error={shown(errors.pan)}
              maxLength={10}
              submitted={submitted}
            />
          </fieldset>
          <fieldset className="form-column">
            <legend className="form-legend">Contact Details</legend>
            <Field
              id="acc-mobile"
              label="Mobile"
              value={form.mobile}
              onChange={(value) => handleChange("mobile", value)}
              error={shown(errors.mobile)}
              required
              autoComplete="tel"
              inputMode="numeric"
              maxLength={10}
              submitted={submitted}
            />
            <Field
              id="acc-whatsapp"
              label="WhatsApp"
              value={form.whatsapp}
              onChange={(value) => handleChange("whatsapp", value)}
              error={shown(errors.whatsapp)}
              required
              autoComplete="tel"
              inputMode="numeric"
              maxLength={10}
              submitted={submitted}
            />
            <Field
              id="acc-email"
              label="Email"
              type="email"
              value={form.email}
              onChange={(value) => handleChange("email", value)}
              error={shown(errors.email)}
              autoComplete="email"
              submitted={submitted}
            />
            <Field
              id="acc-aadhar"
              label="Aadhar No."
              value={form.aadhar}
              onChange={(value) => handleChange("aadhar", value)}
              error={shown(errors.aadhar)}
              inputMode="numeric"
              maxLength={12}
              submitted={submitted}
            />
            <div className="form-inline-row form-inline-row--last-narrow">
              <Field
                id="acc-opening"
                label="Opening Balance"
                value={form.openingBalance}
                onChange={(value) => handleChange("openingBalance", value)}
                error={shown(errors.openingBalance)}
                required
                inputMode="numeric"
                selectOnFocus
                submitted={submitted}
              />
              <Field
                id="acc-type"
                label="Type"
                as="select"
                options={["Dr", "Cr"]}
                value={form.openingBalanceType}
                onChange={(value) => handleChange("openingBalanceType", value)}
                error={shown(errors.openingBalanceType)}
                required
                submitted={submitted}
              />
            </div>
          </fieldset>
        </div>
        <div className="form-actions">
          <button type="submit" className={`primary-button ${saving ? "is-saving" : ""}`} disabled={saving || !dirty}>
            {isEditing ? "Update" : "Save"}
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
