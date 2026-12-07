import { useState, useRef } from "react";
import type { FormEvent } from "react";
import Field from "../../shared/Field";
import { handleEnterAsTab } from "../../../lib/enterAsTab";
import { isDirty } from "../../../lib/isDirty";
import { postJson, getApiErrorStatus, getApiErrorMessage } from "../../../lib/api";
import type { ToastVariant } from "../../../types";
import "../../shared/FormLayout.css";
import { getPasswordError, getConfirmPasswordError } from "../../../lib/validation";

// Change Password — user is INSIDE the app. Different from Forgot Password:
// Forgot = outside the app, no old password, PIN proves identity.
// Change = inside the app, session already proves identity, so old password
// must be checked + new + confirm. Backend deletes ALL sessions on success
// (same rule as before), so the user is logged out and logs in with the new one.
// Width: 380px, set by the tab in SettingsTabs.tsx (TABS[].formWidth) —
// NOT by this file. The panel centers the tab over this form.
type Props = {
  onToast: (message: string, variant: ToastVariant) => void;
  onSessionExpired: () => void;
  onCancel: () => void;
};

interface ChangePasswordFormState {
  oldPassword: string;
  newPassword: string;
  confirmPassword: string;
}

interface Errors {
  oldPassword: string;
  newPassword: string;
  confirmPassword: string;
}

const emptyForm: ChangePasswordFormState = { oldPassword: "", newPassword: "", confirmPassword: "" };
const emptyErrors: Errors = { oldPassword: "", newPassword: "", confirmPassword: "" };

export default function ChangePasswordForm({ onToast, onSessionExpired, onCancel }: Props) {
  // Single-object pattern, same as AccountForm / ContactInfoForm.
  // base is always emptyForm here — there is no edit mode — but keeping it
  // means isDirty / resetForm work the same way in all three forms.
  const [form, setForm] = useState<ChangePasswordFormState>(emptyForm);
  const [base] = useState<ChangePasswordFormState>(emptyForm);
  const [showOld, setShowOld] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [errors, setErrors] = useState<Errors>(emptyErrors);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const shown = (m: string) => (submitted ? m : "");
  const dirty = isDirty(form, base);

  function resetForm() {
    setForm(base);
    setErrors(emptyErrors);
    setSubmitted(false);
  }

  function validateAll(next: ChangePasswordFormState): Errors {
    return {
      oldPassword: next.oldPassword ? "" : "Please enter Old Password",
      newPassword:
        getPasswordError(next.newPassword) ||
        (next.newPassword && next.newPassword === next.oldPassword
          ? "New Password must be different from Old Password"
          : ""),
      confirmPassword: getConfirmPasswordError(next.confirmPassword, next.newPassword),
    };
  }

  function handleChange(field: keyof ChangePasswordFormState, v: string) {
    const next = { ...form, [field]: v };
    setForm(next);
    if (submitted) setErrors(validateAll(next));
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    const nextErrors = validateAll(form);
    setErrors(nextErrors);
    setSubmitted(true);
    if (Object.values(nextErrors).some(Boolean)) {
      setTimeout(() => {
        e.currentTarget.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
      }, 0);
      return;
    }
    setSaving(true);
    try {
      await postJson("/auth/change-password", { oldPassword: form.oldPassword, newPassword: form.newPassword });
      onToast("Password changed. Please login with your new password.", "success");
      // Backend deleted all sessions (incl. this one) — same as before. Log out.
      onSessionExpired();
    } catch (err) {
      const status = getApiErrorStatus(err);
      if (status === 401) {
        onSessionExpired();
        return;
      }
      // Backend returns 400 with "Old Password is incorrect" when the old one fails.
      // Put it on the Old Password field, not in a toast — user fixes that one field.
      if (status === 400) {
        setErrors({ ...emptyErrors, oldPassword: getApiErrorMessage(err) || "Old Password is incorrect" });
        setTimeout(() => {
          formRef.current?.querySelector<HTMLElement>("#cp-oldPassword")?.focus();
        }, 0);
        return;
      }
      onToast(getApiErrorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  }

  function handleCancel() {
    resetForm();
    onCancel();
  }

  return (
    <div className="form-page">
      <form ref={formRef} onSubmit={handleSubmit} onKeyDown={handleEnterAsTab} noValidate>
        <div className="form-grid">
          <fieldset className="form-column">
            <legend className="form-legend">Change Password</legend>
            <Field
              id="cp-oldPassword"
              label="Old Password"
              type="password"
              value={form.oldPassword}
              onChange={(v) => handleChange("oldPassword", v)}
              error={shown(errors.oldPassword)}
              required
              autoFocus
              submitted={submitted}
              showEye
              eyeOpen={showOld}
              onToggleEye={() => setShowOld((s) => !s)}
              autoComplete="current-password"
            />
            <Field
              id="cp-newPassword"
              label="New Password"
              type="password"
              value={form.newPassword}
              onChange={(v) => handleChange("newPassword", v)}
              error={shown(errors.newPassword)}
              required
              submitted={submitted}
              showEye
              eyeOpen={showNew}
              onToggleEye={() => setShowNew((s) => !s)}
              autoComplete="new-password"
            />
            <Field
              id="cp-confirmPassword"
              label="Confirm Password"
              type="password"
              value={form.confirmPassword}
              onChange={(v) => handleChange("confirmPassword", v)}
              error={shown(errors.confirmPassword)}
              required
              submitted={submitted}
              showEye
              eyeOpen={showConfirmPassword}
              onToggleEye={() => setShowConfirmPassword((s) => !s)}
              autoComplete="new-password"
            />
          </fieldset>
          <div className="form-actions">
            <button type="submit" className={`primary-button ${saving ? "is-saving" : ""}`} disabled={saving || !dirty}>
              Change Password
            </button>
            <button
              type="button"
              className={`secondary-button ${saving ? "is-saving" : ""}`}
              onClick={handleCancel}
              disabled={saving}>
              Cancel
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
