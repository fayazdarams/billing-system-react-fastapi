import { useState } from "react";
import type { FormEvent } from "react";
import Field from "../shared/Field";
import { postJson, getApiErrorMessage } from "../../lib/api";
import { handleEnterAsTab } from "../../lib/enterAsTab";
import {
  getConfirmPasswordError,
  getLoginUsernameError,
  getPasswordError,
  getVerificationCodeError,
} from "../../lib/validation";
import type { ToastVariant } from "../../types";
import "../shared/Modal.css";
import "./ForgotPasswordModal.css";

export interface ForgotPasswordModalProps {
  open: boolean;
  onClose: () => void;
  onToast: (message: string, variant: ToastVariant) => void;
  initialUsername: string;
}

interface ForgotFormState {
  username: string;
  code: string;
  newPassword: string;
  confirmNewPassword: string;
}

// Factory, not a plain constant: the empty form depends on the
// initialUsername prop, so each call builds a fresh object.
const emptyForm = (initialUsername: string): ForgotFormState => ({
  username: initialUsername,
  code: "",
  newPassword: "",
  confirmNewPassword: "",
});

interface ForgotErrors {
  username: string;
  code: string;
  newPassword: string;
  confirmNewPassword: string;
}

const emptyErrors: ForgotErrors = { username: "", code: "", newPassword: "", confirmNewPassword: "" };
const emptyAttempted = { 1: false, 2: false, 3: false };

export default function ForgotPasswordModal({ open, onClose, onToast, initialUsername }: ForgotPasswordModalProps) {
  const [step, setStep] = useState(1);
  // Single-object pattern, same as the other forms.
  // base = the initial username from Login — reset goes back to it, not to "".
  const [form, setForm] = useState<ForgotFormState>(() => emptyForm(initialUsername));
  const [base] = useState<ForgotFormState>(() => emptyForm(initialUsername));
  const [errors, setErrors] = useState<ForgotErrors>(emptyErrors);
  // Per-step attempted, not one global submitted: error only after Next for that step. No onBlur.
  const [attempted, setAttempted] = useState(emptyAttempted);
  const [loading, setLoading] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  if (!open) return null;

  // Reset on EXIT, not on entry. No useEffect on `open` - that caused flash of old errors.
  // Success/failure is shown in Toast, not in form.
  function resetForm() {
    setStep(1);
    setForm(base);
    setErrors(emptyErrors);
    setAttempted(emptyAttempted);
    setLoading(false);
    setShowNewPassword(false);
    setShowConfirmPassword(false);
  }

  function handleCancel() {
    resetForm();
    onClose();
  }

  // Validate only the current step's fields — same validators as before,
  // now in one function instead of three inline blocks in handleNext.
  function validateStep(stepNo: number, next: ForgotFormState): ForgotErrors {
    if (stepNo === 1) return { ...emptyErrors, username: getLoginUsernameError(next.username) };
    if (stepNo === 2) return { ...emptyErrors, code: getVerificationCodeError(next.code) };
    return {
      ...emptyErrors,
      newPassword: getPasswordError(next.newPassword),
      confirmNewPassword: getConfirmPasswordError(next.newPassword, next.confirmNewPassword),
    };
  }

  function handleChange(field: keyof ForgotFormState, value: string) {
    const next = { ...form, [field]: value };
    setForm(next);
    if (attempted[step as 1 | 2 | 3]) setErrors(validateStep(step, next));
  }

  async function handleNext(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    const formEl = event.currentTarget; // capture before setTimeout - event goes null after handler
    setAttempted((p) => ({ ...p, [step]: true }));
    const nextErrors = validateStep(step, form);
    setErrors(nextErrors);
    if (step === 1) {
      if (nextErrors.username) {
        setTimeout(() => formEl.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0);
        return;
      }
      setLoading(true);
      try {
        const data = await postJson("/forgot-password", { username: form.username.trim() });
        onToast(data.message, "success");
        setStep(2);
      } catch (e) {
        onToast(getApiErrorMessage(e), "error");
        // API error - focus username so user can retype (like code step).
        setTimeout(() => {
          const el = document.getElementById("forgot-username") as HTMLInputElement | null;
          el?.focus();
          el?.select();
        }, 0);
      } finally {
        setLoading(false);
      }
      return;
    }
    if (step === 2) {
      if (nextErrors.code) {
        setTimeout(() => formEl.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0);
        return;
      }
      setLoading(true);
      try {
        await postJson("/verify-code", { username: form.username.trim(), code: form.code });
        setStep(3);
      } catch (e) {
        onToast(getApiErrorMessage(e), "error");
        setTimeout(() => {
          const el = document.getElementById("forgot-code") as HTMLInputElement | null;
          el?.focus();
          el?.select();
        }, 0);
      } finally {
        setLoading(false);
      }
      return;
    }
    // Step 3
    if (nextErrors.newPassword || nextErrors.confirmNewPassword) {
      setTimeout(() => formEl.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0);
      return;
    }
    setLoading(true);
    try {
      const data = await postJson("/reset-password", {
        username: form.username.trim(),
        code: form.code,
        newPassword: form.newPassword,
        confirmPassword: form.confirmNewPassword,
      });
      // Success in Toast, not in form. No forgot-success, no 1s timer.
      onToast(data.message, "success");
      resetForm();
      onClose();
    } catch (e) {
      onToast(getApiErrorMessage(e), "error");
      // Stay on Step 3 on failure, focus first invalid / new password.
      setTimeout(() => document.getElementById("forgot-new")?.focus(), 0);
    } finally {
      setLoading(false);
    }
  }

  const shown = (stepNo: 1 | 2 | 3, msg: string) => (attempted[stepNo] ? msg : "");

  return (
    <div className="modal-backdrop" role="presentation">
      <div className="modal-dialog forgot-dialog" role="dialog" aria-modal="true" aria-labelledby="forgot-title">
        <h2 className="modal-title" id="forgot-title">
          Forgot Password Form
        </h2>
        <p className="forgot-step">Step {step} of 3</p>
        <form onSubmit={handleNext} onKeyDown={handleEnterAsTab} noValidate>
          {step === 1 && (
            <Field
              id="forgot-username"
              label="User Name"
              value={form.username}
              onChange={(v) => handleChange("username", v)}
              error={shown(1, errors.username)}
              required
              autoFocus
              autoComplete="username"
            />
          )}
          {step === 2 && (
            <>
              <Field id="forgot-username-locked" label="User Name" value={form.username} onChange={() => {}} disabled />
              <Field
                id="forgot-code"
                label="Verification Code"
                value={form.code}
                onChange={(v) => handleChange("code", v)}
                error={shown(2, errors.code)}
                required
                autoFocus
                inputMode="numeric"
                maxLength={6}
              />
            </>
          )}
          {step === 3 && (
            <>
              <Field
                id="forgot-new"
                label="New Password"
                type="password"
                value={form.newPassword}
                onChange={(v) => handleChange("newPassword", v)}
                error={shown(3, errors.newPassword)}
                required
                autoComplete="new-password"
                autoFocus
                showEye
                eyeOpen={showNewPassword}
                onToggleEye={() => setShowNewPassword((c) => !c)}
                maxLength={8}
              />
              <Field
                id="forgot-confirm"
                label="Confirm New Password"
                type="password"
                value={form.confirmNewPassword}
                onChange={(v) => handleChange("confirmNewPassword", v)}
                error={shown(3, errors.confirmNewPassword)}
                required
                autoComplete="new-password"
                showEye
                eyeOpen={showConfirmPassword}
                onToggleEye={() => setShowConfirmPassword((c) => !c)}
                maxLength={8}
              />
            </>
          )}
          <p className={step === 2 ? "forgot-note forgot-note-visible" : "forgot-note"} aria-hidden={step !== 2}>
            Enter the 6-digit code sent to your registered mobile number.
          </p>

          <div className="form-actions">
            <button type="submit" className="primary-button" disabled={loading}>
              Next
            </button>
            <button type="button" className="secondary-button" onClick={handleCancel} disabled={loading}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
