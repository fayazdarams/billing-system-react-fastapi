import { useState, useRef } from "react";
import ConfirmDialog from "../../shared/ConfirmDialog";
import type { FormEvent } from "react";
import Field from "../../shared/Field";
import { handleEnterAsTab } from "../../../lib/enterAsTab";
import { isDirty } from "../../../lib/isDirty";
import { postJson, getApiErrorStatus, getApiErrorMessage } from "../../../lib/api";
import "../../shared/FormLayout.css";
import type { ToastVariant } from "../../../types";
import { getFeedbackCategoryError, getFeedbackMessageError } from "../../../lib/validation";

type Props = {
  onCancel: () => void;
  onToast: (message: string, variant: ToastVariant) => void;
  onSessionExpired: () => void;
};

interface FeedbackFormState {
  category: string;
  message: string;
}

interface FeedbackErrors {
  category: string;
  message: string;
}

const emptyForm: FeedbackFormState = { category: "question", message: "" };
const emptyErrors: FeedbackErrors = { category: "", message: "" };

export default function FeedbackForm({ onCancel, onToast, onSessionExpired }: Props) {
  // Single-object pattern, same as ChangePasswordForm — submit-only, no edit mode,
  // no GET. base is always emptyForm, but keeping it means isDirty / resetForm
  // work the same way as in the other forms.
  const [form, setForm] = useState<FeedbackFormState>(emptyForm);
  const [base] = useState<FeedbackFormState>(emptyForm);
  const [errors, setErrors] = useState<FeedbackErrors>(emptyErrors);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const dirty = isDirty(form, base);
  const shown = (msg: string) => (submitted ? msg : "");
  const messageLabel =
    form.category === "bug" ? "Describe the Bug" : form.category === "question" ? "Your Question" : "Your Suggestion";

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

  function validateAll(next: FeedbackFormState): FeedbackErrors {
    return {
      category: getFeedbackCategoryError(next.category),
      message: getFeedbackMessageError(next.message),
    };
  }

  function handleChange(field: keyof FeedbackFormState, value: string) {
    const next = { ...form, [field]: value };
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
    // Payload: only what the user typed. storenumber / username come from
    // the session on the backend — never from here, same rule as every form.
    const payload = { category: form.category, message: form.message.trim() };
    setSaving(true);
    try {
      const d = (await postJson("/feedback", payload)) as { message: string };
      onToast(d.message || "Feedback sent. Thank you.", "success");
      // Submit-only form: back to empty, same as ChangePassword after success.
      resetForm();
      setTimeout(() => {
        formEl.querySelector<HTMLElement>("#fb-message")?.focus();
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
            <legend className="form-legend">Feedback</legend>
            <Field
              id="fb-category"
              label="Type"
              value={form.category}
              onChange={(v) => handleChange("category", v)}
              error={shown(errors.category)}
              as="radio"
              name="feedbackCategory"
              options={["Question", "Suggestion", "Bug"]}
              optionValues={["question", "suggestion", "bug"]}
              submitted={submitted}
            />
            <Field
              id="fb-message"
              label={messageLabel}
              as="textarea"
              rows={6}
              value={form.message}
              onChange={(v) => handleChange("message", v)}
              error={shown(errors.message)}
              required
              autoFocus
              submitted={submitted}
              maxLength={2000}
            />
          </fieldset>
        </div>
        <div className="form-actions">
          <button type="submit" className={`primary-button ${saving ? "is-saving" : ""}`} disabled={saving || !dirty}>
            Send Feedback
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
