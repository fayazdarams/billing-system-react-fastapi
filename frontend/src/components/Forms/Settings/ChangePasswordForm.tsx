import { useState, useRef } from "react";
import type { FormEvent } from "react";
import Field from "../../shared/Field";
import { handleEnterAsTab } from "../../../lib/enterAsTab";
import { postJson, getApiErrorStatus, getApiErrorMessage } from "../../../lib/api";
import type { ToastVariant } from "../../../types";
import "../../shared/FormLayout.css";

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
interface Errors {
  oldPassword: string;
  newPassword: string;
  confirmPassword: string;
}
const emptyErrors: Errors = { oldPassword: "", newPassword: "", confirmPassword: "" };

export default function ChangePasswordForm({ onToast, onSessionExpired, onCancel }: Props) {
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showOld, setShowOld] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [errors, setErrors] = useState<Errors>(emptyErrors);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const shown = (m: string) => (submitted ? m : "");
  const isDirty = oldPassword !== "" || newPassword !== "" || confirmPassword !== "";

  function validateAll(next = { oldPassword, newPassword, confirmPassword }): Errors {
    return {
      oldPassword: next.oldPassword ? "" : "Please enter Old Password",
      // Same minimum as registration. No max-length check on login/change — a max would leak policy.
      newPassword: !next.newPassword
        ? "Please enter New Password"
        : next.newPassword.length < 8
          ? "New Password must be at least 8 characters"
          : next.newPassword === next.oldPassword
            ? "New Password must be different from Old Password"
            : "",
      confirmPassword: !next.confirmPassword
        ? "Please enter Confirm Password"
        : next.confirmPassword !== next.newPassword
          ? "Confirm Password does not match New Password"
          : "",
    };
  }
  function handleChange(field: keyof Errors, v: string) {
    const setters = { oldPassword: setOldPassword, newPassword: setNewPassword, confirmPassword: setConfirmPassword };
    setters[field](v);
    if (submitted) setErrors(validateAll({ oldPassword, newPassword, confirmPassword, [field]: v }));
  }
  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    const nextErrors = validateAll();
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
      await postJson("/auth/change-password", { oldPassword, newPassword });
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
    setOldPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setErrors(emptyErrors);
    setSubmitted(false);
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
              value={oldPassword}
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
              value={newPassword}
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
              value={confirmPassword}
              onChange={(v) => handleChange("confirmPassword", v)}
              error={shown(errors.confirmPassword)}
              required
              submitted={submitted}
              showEye
              eyeOpen={showConfirm}
              onToggleEye={() => setShowConfirm((s) => !s)}
              autoComplete="new-password"
            />
          </fieldset>
          <div className="form-actions">
            <button
              type="submit"
              className={`primary-button ${saving ? "is-saving" : ""}`}
              disabled={saving || !isDirty}>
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
