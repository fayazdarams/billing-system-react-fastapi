import { useState, useRef, useEffect } from "react";
import ConfirmDialog from "../../shared/ConfirmDialog";
import type { FormEvent } from "react";
import Field from "../../shared/Field";
import { handleEnterAsTab } from "../../../lib/enterAsTab";
import { isDirty } from "../../../lib/isDirty";
import { getJson, putJson, getApiErrorStatus, getApiErrorMessage } from "../../../lib/api";
import "../../shared/FormLayout.css";
import type { ToastVariant } from "../../../types";
import { getStoreNameError, getEmailError, getMobileError } from "../../../lib/validation";
import { getIsStoreAdmin } from "../../../lib/cache/userModulesCache";
type Props = {
  onCancel: () => void;
  onToast: (message: string, variant: ToastVariant) => void;
  onSessionExpired: () => void;
};
interface ContactInfo {
  storename: string;
  mobile: string;
  whatsapp: string;
  email: string;
}

const emptyForm: ContactInfo = { storename: "", mobile: "", whatsapp: "", email: "" };

interface ContactErrors {
  storename: string;
  mobile: string;
  whatsapp: string;
  email: string;
}

const emptyErrors: ContactErrors = {
  storename: "",
  mobile: "",
  whatsapp: "",
  email: "",
};

function fromApi(d: Record<string, string | null>): ContactInfo {
  return {
    storename: d.storename ?? "",
    mobile: d.mobile ?? "",
    whatsapp: d.whatsapp ?? "",
    email: d.email ?? "",
  };
}

export default function ContactInfoForm({ onCancel, onToast, onSessionExpired }: Props) {
  const [form, setForm] = useState<ContactInfo>(emptyForm);
  const [base, setBase] = useState<ContactInfo>(emptyForm);
  const [errors, setErrors] = useState<ContactErrors>(emptyErrors);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const dirty = isDirty(form, base);
  const shown = (msg: string) => (submitted ? msg : "");
  const is_store_admin = getIsStoreAdmin();

  useEffect(() => {
    getJson("/contact-info")
      .then((d) => {
        const next = fromApi(d as Record<string, string | null>);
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

  function validateAll(next: ContactInfo): ContactErrors {
    return {
      storename: getStoreNameError(next.storename),
      mobile: getMobileError(next.mobile, "Mobile"),
      whatsapp: getMobileError(next.whatsapp, "WhatsApp"),
      email: getEmailError(next.email),
    };
  }

  function handleChange(field: keyof ContactInfo, value: string) {
    // Mobile / WhatsApp: digits only, same rule as AccountForm. Store Name / Email: as typed.
    if (field === "mobile" || field === "whatsapp") value = value.replace(/[^0-9]/g, "");
    // WhatsApp auto-fill: kept, same as AccountForm. Typing Mobile also fills WhatsApp.
    const next = { ...form, [field]: value };
    if (field === "mobile") next.whatsapp = value;
    setForm(next);
    if (submitted) setErrors(validateAll(next));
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
    // Null handling: same rule as AccountForm.
    // Empty optional field = null. Required fields are sent trimmed.
    // (Email is required here, so its || null never fires on a valid submit —
    // it is here so the payload rule is identical in both forms.)
    const payload = {
      storename: form.storename.trim(),
      mobile: form.mobile.trim(),
      whatsapp: form.whatsapp.trim(),
      email: form.email.trim() || null,
    };
    setSaving(true);
    try {
      const d = (await putJson("/contact-info", payload)) as Record<string, string | null>;
      onToast("Contact information saved successfully", "success");
      // Trust server response, not local values — same guard as AccountForm.
      const next = typeof d?.storename === "string" ? fromApi(d) : { ...form };
      setForm(next);
      setBase(next);
      setErrors(emptyErrors);
      setSubmitted(false);
      setTimeout(() => {
        formEl.querySelector<HTMLElement>(is_store_admin ? "#ci-storename" : "#ci-mobile")?.focus();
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
        <div className="form-grid">
          <fieldset className="form-column">
            <legend className="form-legend"></legend>
            {is_store_admin && (
              <Field
                id="ci-storename"
                label="Store Name"
                type="text"
                value={form.storename}
                onChange={(v) => handleChange("storename", v)}
                error={shown(errors.storename)}
                required
                autoFocus
                submitted={submitted}
                maxLength={100}
              />
            )}
            <Field
              id="ci-mobile"
              label="Mobile Number"
              type="tel"
              value={form.mobile}
              onChange={(v) => handleChange("mobile", v)}
              error={shown(errors.mobile)}
              required
              autoFocus={!is_store_admin}
              submitted={submitted}
              maxLength={10}
              inputMode="numeric"
            />
            <Field
              id="ci-whatsapp"
              label="WhatsApp Number"
              type="tel"
              value={form.whatsapp}
              onChange={(v) => handleChange("whatsapp", v)}
              error={shown(errors.whatsapp)}
              required
              submitted={submitted}
              maxLength={10}
              inputMode="numeric"
            />
            <Field
              id="ci-email"
              label="Email Address"
              type="email"
              value={form.email}
              onChange={(v) => handleChange("email", v)}
              error={shown(errors.email)}
              required
              submitted={submitted}
              autoComplete="email"
            />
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
