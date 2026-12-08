import { useState } from "react";
import type { FormEvent } from "react";
import Field from "../shared/Field";
import RegisterModal from "./RegisterModal";
import ForgotPasswordModal from "./ForgotPasswordModal";
import { getJson, postJson, getApiErrorMessage } from "../../lib/api";
import { handleEnterAsTab } from "../../lib/enterAsTab";
import { isDirty } from "../../lib/isDirty";
import { getLoginPasswordError, getLoginUsernameError } from "../../lib/validation";
import type { ToastVariant } from "../../types";
import "./LoginCard.css";

export interface LoggedInUser {
  username: string;
  storenumber: number;
  storeName: string;
}

export interface LoginCardProps {
  onToast: (message: string, variant: ToastVariant) => void;
  onLoginSuccess: (user: LoggedInUser) => void;
}

interface LoginFormState {
  uname: string;
  pswd: string;
}

interface LoginErrors {
  uname: string;
  pswd: string;
}

const emptyForm: LoginFormState = { uname: "", pswd: "" };
const emptyErrors: LoginErrors = { uname: "", pswd: "" };

export default function LoginCard({ onToast, onLoginSuccess }: LoginCardProps) {
  // Single-object pattern, same as AccountForm / ContactInfoForm / ChangePasswordForm / OptionsForm.
  // base is always emptyForm here — no edit mode, no loaded record — but keeping it
  // means isDirty / reset work the same way as in the settings forms.
  const [form, setForm] = useState<LoginFormState>(emptyForm);
  const [base] = useState<LoginFormState>(emptyForm);
  const [errors, setErrors] = useState<LoginErrors>(emptyErrors);
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showRegister, setShowRegister] = useState(false);
  const [showForgot, setShowForgot] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const dirty = isDirty(form, base);
  const shown = (msg: string) => (submitted ? msg : "");

  function validateAll(next: LoginFormState): LoginErrors {
    return {
      uname: getLoginUsernameError(next.uname),
      pswd: getLoginPasswordError(next.pswd),
    };
  }

  function handleChange(field: keyof LoginFormState, value: string) {
    const next = { ...form, [field]: value };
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
      setTimeout(() => formEl.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(), 0);
      return;
    }
    setLoading(true);
    try {
      await postJson("/login", { username: form.uname.trim(), password: form.pswd });
      const me = (await getJson("/me")) as LoggedInUser;
      onLoginSuccess(me);
    } catch (error) {
      onToast(getApiErrorMessage(error), "error");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      <section className="login-card">
        <form className="login-form" onSubmit={handleSubmit} onKeyDown={handleEnterAsTab} noValidate>
          <Field
            id="login-username"
            label="User Name"
            value={form.uname}
            onChange={(value) => handleChange("uname", value)}
            error={shown(errors.uname)}
            required
            autoFocus
            autoComplete="username"
            submitted={submitted}
          />
          <Field
            id="login-password"
            label="Password"
            type="password"
            value={form.pswd}
            onChange={(value) => handleChange("pswd", value)}
            error={shown(errors.pswd)}
            required
            autoComplete="current-password"
            showEye
            eyeOpen={showPassword}
            onToggleEye={() => setShowPassword((current) => !current)}
            submitted={submitted}
          />
          <button type="submit" className="primary-button login-only-button" disabled={loading || !dirty}>
            Login
          </button>
        </form>
        <div className="login-card-actions">
          <button type="button" className="login-secondary-button" onClick={() => setShowRegister(true)}>
            Register
          </button>
          <button type="button" className="login-secondary-button" onClick={() => setShowForgot(true)}>
            Forgot password
          </button>
        </div>
        <ProgressBar active={loading} />
      </section>
      <RegisterModal open={showRegister} onClose={() => setShowRegister(false)} onToast={onToast} />
      <ForgotPasswordModal
        key={form.uname}
        open={showForgot}
        onClose={() => setShowForgot(false)}
        onToast={onToast}
        initialUsername={form.uname}
      />
    </>
  );
}

function ProgressBar({ active }: { active: boolean }) {
  return (
    <div
      className={active ? "progress-wrap" : "progress-wrap progress-hidden"}
      role={active ? "progressbar" : undefined}
      aria-hidden={!active}>
      <div className="progress-bar" />
    </div>
  );
}
