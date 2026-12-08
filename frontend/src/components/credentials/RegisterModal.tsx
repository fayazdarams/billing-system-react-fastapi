import { useState, useRef } from "react";
import type { FormEvent } from "react";
import Field from "../shared/Field";
import ConfirmDialog from "../shared/ConfirmDialog";
import { handleEnterAsTab } from "../../lib/enterAsTab";
import { postJson, getApiErrorMessage } from "../../lib/api";
import { isDirty } from "../../lib/isDirty";
import {
  getConfirmPasswordError,
  getEmailError,
  getMobileError,
  getPasswordError,
  getStoreNameError,
  getUsernameError,
} from "../../lib/validation";
import type { ToastVariant } from "../../types";
import "../shared/Modal.css";
import "./RegisterModal.css";

export interface RegisterModalProps {
  open: boolean;
  onClose: () => void;
  onToast: (message: string, variant: ToastVariant) => void;
}

interface RegisterFormState {
  username: string;
  password: string;
  confirmPassword: string;
  storeName: string;
  mobile: string;
  whatsapp: string;
  email: string;
}

interface RegisterErrors {
  username: string;
  password: string;
  confirmPassword: string;
  storeName: string;
  mobile: string;
  whatsapp: string;
  email: string;
}

const emptyForm: RegisterFormState = {
  username: "",
  password: "",
  confirmPassword: "",
  storeName: "",
  mobile: "",
  whatsapp: "",
  email: "",
};

const emptyErrors: RegisterErrors = {
  username: "",
  password: "",
  confirmPassword: "",
  storeName: "",
  mobile: "",
  whatsapp: "",
  email: "",
};

export default function RegisterModal({ open, onClose, onToast }: RegisterModalProps) {
  // Single-object pattern, same as LoginCard / AccountForm / ContactInfoForm / ChangePasswordForm / OptionsForm.
  // base is always emptyForm here — no edit mode — but keeping it means
  // isDirty / resetForm work the same way as in the other forms.
  const [form, setForm] = useState<RegisterFormState>(emptyForm);
  const [base] = useState<RegisterFormState>(emptyForm);
  const [errors, setErrors] = useState<RegisterErrors>(emptyErrors);
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const dirty = isDirty(form, base);
  const shown = (msg: string) => (submitted ? msg : "");

  function resetForm() {
    setForm(base);
    setErrors(emptyErrors);
    setSubmitted(false);
    setLoading(false);
    setShowPassword(false);
    setShowConfirmPassword(false);
  }

  function handleCancelClick() {
    if (!dirty) {
      resetForm();
      onClose();
      return;
    }
    setShowConfirm(true); // dirty form → blocking dialog
  }

  function handleConfirmYes() {
    setShowConfirm(false);
    // YES = "save it" → submit the form. Validation errors (if any)
    // will show in the form, form stays open.
    formRef.current?.requestSubmit();
  }

  function handleConfirmNo() {
    setShowConfirm(false);
    resetForm();
    onClose();
  }

  function validateAll(next: RegisterFormState): RegisterErrors {
    return {
      username: getUsernameError(next.username),
      password: getPasswordError(next.password),
      confirmPassword: getConfirmPasswordError(next.password, next.confirmPassword),
      storeName: getStoreNameError(next.storeName),
      mobile: getMobileError(next.mobile, "Mobile"),
      whatsapp: getMobileError(next.whatsapp, "WhatsApp"),
      email: getEmailError(next.email),
    };
  }

  function handleChange(field: keyof RegisterFormState, value: string) {
    // WhatsApp auto-fill: kept, same as AccountForm. Typing Mobile also fills WhatsApp.
    const next = { ...form, [field]: value };
    if (field === "mobile") next.whatsapp = value;
    setForm(next);
    if (submitted) setErrors(validateAll(next));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    const formEl = event.currentTarget;
    const nextErrors = validateAll(form);
    setErrors(nextErrors);
    setSubmitted(true);
    if (Object.values(nextErrors).some(Boolean)) {
      setTimeout(() => {
        formEl.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      }, 0);
      return;
    }
    setLoading(true);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000); // 10s
    try {
      const data = await postJson("/register", {
        username: form.username,
        password: form.password,
        confirmPassword: form.confirmPassword,
        storeName: form.storeName,
        mobile: form.mobile,
        whatsapp: form.whatsapp,
        email: form.email,
      });

      onToast(data.message, "success");
      resetForm();
      setTimeout(() => {
        formEl.querySelector<HTMLElement>("#register-username")?.focus();
      }, 0);
    } catch (error) {
      onToast(getApiErrorMessage(error), "error");
    } finally {
      clearTimeout(timeoutId);
      setLoading(false);
    }
  }

  if (!open) return null;

  return (
    <div className="modal-backdrop" role="presentation">
      <div className="modal-dialog register-dialog" role="dialog" aria-modal="true" aria-labelledby="register-title">
        <h2 className="modal-title" id="register-title">
          New User Registration Form
        </h2>
        <form ref={formRef} onSubmit={handleSubmit} onKeyDown={handleEnterAsTab} noValidate>
          <div className="form-grid form-grid--2 form-grid--centered">
            <fieldset className="form-column">
              <legend className="form-legend">Credentials</legend>
              <Field
                id="register-username"
                label="UserName"
                value={form.username}
                onChange={(value) => handleChange("username", value)}
                error={shown(errors.username)}
                required
                autoComplete="username"
                maxLength={10}
                autoFocus
              />
              <Field
                id="register-password"
                label="Password"
                type="password"
                value={form.password}
                onChange={(value) => handleChange("password", value)}
                error={shown(errors.password)}
                required
                autoComplete="new-password"
                showEye
                eyeOpen={showPassword}
                onToggleEye={() => setShowPassword((c) => !c)}
                maxLength={8}
              />
              <Field
                id="register-confirm"
                label="Confirm Password"
                type="password"
                value={form.confirmPassword}
                onChange={(value) => handleChange("confirmPassword", value)}
                error={shown(errors.confirmPassword)}
                required
                autoComplete="new-password"
                showEye
                eyeOpen={showConfirmPassword}
                onToggleEye={() => setShowConfirmPassword((c) => !c)}
                maxLength={8}
              />
            </fieldset>
            <fieldset className="form-column">
              <legend className="form-legend">Contact Details</legend>
              <Field
                id="register-store"
                label="StoreName"
                value={form.storeName}
                onChange={(value) => handleChange("storeName", value)}
                error={shown(errors.storeName)}
                required
                autoComplete="organization"
              />
              <Field
                id="register-mobile"
                label="Mobile"
                value={form.mobile}
                onChange={(value) => handleChange("mobile", value)}
                error={shown(errors.mobile)}
                required
                autoComplete="tel"
                inputMode="numeric"
                maxLength={10}
              />
              <Field
                id="register-whatsapp"
                label="WhatsApp"
                value={form.whatsapp}
                onChange={(value) => handleChange("whatsapp", value)}
                error={shown(errors.whatsapp)}
                required
                autoComplete="tel"
                inputMode="numeric"
                maxLength={10}
              />
              <Field
                id="register-email"
                label="Email"
                type="email"
                value={form.email}
                onChange={(value) => handleChange("email", value)}
                error={shown(errors.email)}
                autoComplete="email"
              />
            </fieldset>
          </div>
          <div className="form-actions">
            <button type="submit" className="primary-button" disabled={loading || !dirty}>
              Submit
            </button>
            <button type="button" className="secondary-button" onClick={handleCancelClick} disabled={loading}>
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
    </div>
  );
}
