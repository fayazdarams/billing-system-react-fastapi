import { useState, useEffect, useRef } from "react";
import type { FormEvent } from "react";
import ConfirmDialog from "../../shared/ConfirmDialog";
import Field from "../../shared/Field";
import { handleEnterAsTab } from "../../../lib/enterAsTab";
import { isDirty } from "../../../lib/isDirty";
import {
  API_URL,
  getJson,
  postForm,
  putForm,
  deleteJson,
  getApiErrorStatus,
  getApiErrorMessage,
} from "../../../lib/api";
import type { ToastVariant } from "../../../types";
import "../../shared/FormLayout.css";
import "./DisplayMessagesForm.css";

type Props = {
  onCancel: () => void;
  onToast: (message: string, variant: ToastVariant) => void;
  onSessionExpired: () => void;
};

interface MessageRow {
  id: number;
  messageText: string | null;
  messageFile: string | null;
  fileUrl: string | null;
  sourceType: string | null;
  sourceId: number | null;
  promotionDescription: string | null;
  validFrom: string | null;
  validTo: string | null;
  effectiveFrom: string | null;
  effectiveTo: string | null;
  status: string;
  showOnCashier: boolean;
  showOnCustomer: boolean;
}

interface FormState {
  sourceType: string; // "" = General, else item/group/receipt
  sourceId: string;
  validFrom: string;
  validTo: string;
  mode: string; // "text" | "image"
  messageText: string;
  imageKey: string; // existing fileUrl, "__new__", or ""
  showOnCashier: string; // "1" / "0", Field checkbox shape
  showOnCustomer: string;
}

const emptyForm: FormState = {
  sourceType: "",
  sourceId: "",
  validFrom: "",
  validTo: "",
  mode: "text",
  messageText: "",
  imageKey: "",
  showOnCashier: "1",
  showOnCustomer: "0",
};

const SOURCE_LABELS = ["General", "Item Promotion", "Group Promotion", "Receipt Promotion"];
const SOURCE_VALUES = ["", "item", "group", "receipt"];

function fromRow(r: MessageRow): FormState {
  return {
    sourceType: r.sourceType ?? "",
    sourceId: r.sourceId != null ? String(r.sourceId) : "",
    validFrom: r.effectiveFrom ?? "",
    validTo: r.effectiveTo ?? "",
    mode: r.messageFile ? "image" : "text",
    messageText: r.messageText ?? "",
    imageKey: r.fileUrl ?? "",
    showOnCashier: r.showOnCashier ? "1" : "0",
    showOnCustomer: r.showOnCustomer ? "1" : "0",
  };
}

function referenceLabel(r: MessageRow): string {
  if (!r.sourceType) return "General";
  const name = { item: "Item", group: "Group", receipt: "Receipt" }[r.sourceType] ?? r.sourceType;
  return `${name} Promo #${r.sourceId}${r.promotionDescription ? " — " + r.promotionDescription : ""}`;
}

export default function DisplayMessagesForm({ onCancel, onToast, onSessionExpired }: Props) {
  const [rows, setRows] = useState<MessageRow[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [base, setBase] = useState<FormState>(emptyForm);
  const [promotionDesc, setPromotionDesc] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [confirm, setConfirm] = useState<"delete" | "cancel" | "switch" | null>(null);
  const [pendingId, setPendingId] = useState<number | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const generalDatesRef = useRef({ validFrom: "", validTo: "" });

  const dirty = isDirty(form, base);
  const isEditing = selectedId !== null;
  const linked = form.sourceType !== "";
  const previewUrl = selectedFile
    ? URL.createObjectURL(selectedFile)
    : form.imageKey && form.imageKey !== "__new__"
      ? `${API_URL}${form.imageKey}`
      : "";

  useEffect(() => {
    return () => {
      if (selectedFile) URL.revokeObjectURL(previewUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedFile]);

  function handleErr(err: unknown) {
    onToast(getApiErrorMessage(err), "error");
    if (getApiErrorStatus(err) === 401) onSessionExpired();
  }

  function resetForm(next: FormState, desc: string) {
    setForm(next);
    setBase(next);
    setPromotionDesc(desc);
    generalDatesRef.current =
      next.sourceType === "" ? { validFrom: next.validFrom, validTo: next.validTo } : { validFrom: "", validTo: "" };
    setSelectedFile(null);
    setSubmitted(false);
    if (fileRef.current) fileRef.current.value = "";
  }

  async function loadRows() {
    const data = await getJson("/display-messages");
    setRows(data.messages);
    return data.messages as MessageRow[];
  }

  useEffect(() => {
    (async () => {
      try {
        const data = await loadRows();
        if (data[0]) selectRow(data[0]);
      } catch (err) {
        handleErr(err);
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function selectRow(r: MessageRow) {
    setSelectedId(r.id);
    resetForm(fromRow(r), r.promotionDescription ?? "");
  }

  function newMessage() {
    setSelectedId(null);
    resetForm(emptyForm, "");
  }

  function requestSwitch(id: number | null) {
    if (id === selectedId) return;
    if (!dirty) {
      if (id === null) newMessage();
      else {
        const r = rows.find((x) => x.id === id);
        if (r) selectRow(r);
      }
      return;
    }
    setPendingId(id);
    setConfirm("switch");
  }

  function handleChange(field: keyof FormState, value: string) {
    if (field === "sourceId") value = value.replace(/[^0-9]/g, "");
    const next = { ...form, [field]: value };
    if (field === "sourceType") {
      if (form.sourceType === "" && value !== "") {
        // Leaving General: remember its dates
        generalDatesRef.current = { validFrom: form.validFrom, validTo: form.validTo };
        next.validFrom = "";
        next.validTo = "";
      } else if (value === "") {
        // Returning to General: restore its dates
        next.validFrom = generalDatesRef.current.validFrom;
        next.validTo = generalDatesRef.current.validTo;
      } else {
        next.validFrom = "";
        next.validTo = "";
      }
      next.sourceId = "";
      setPromotionDesc("");
    }
    setForm(next);
  }

  async function lookupPromotion() {
    if (!linked || !form.sourceId) return;
    try {
      const p = await getJson(`/display-messages/promotion/${form.sourceType}/${form.sourceId}`);
      setPromotionDesc(p.description);
      setForm((f) => ({ ...f, validFrom: p.validFrom, validTo: p.validTo ?? "" }));
    } catch (err) {
      setPromotionDesc("");
      setForm((f) => ({ ...f, validFrom: "", validTo: "" }));
      handleErr(err);
    }
  }

  function handleFile(file: File | null) {
    setSelectedFile(file);
    setForm((f) => ({ ...f, imageKey: file ? "__new__" : "" }));
  }

  function validate(): string {
    if (linked && !form.sourceId) return "Please enter Promotion Number";
    if (linked && !promotionDesc) return "Promotion not found. Check the number.";
    if (!linked && !form.validFrom) return "Please enter Valid From";
    if (!linked && form.validTo && form.validTo < form.validFrom) return "Valid To cannot be before Valid From";
    if (form.mode === "text" && !form.messageText.trim()) return "Please enter Message Text";
    if (form.mode === "image" && !form.imageKey) return "Please upload an image";
    if (form.showOnCashier === "0" && form.showOnCustomer === "0") return "Select Cashier, Customer, or both";
    return "";
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    if (isEditing && !dirty) {
      onToast("No changes to update", "info");
      return;
    }
    setSubmitted(true);
    const error = validate();
    if (error) {
      onToast(error, "error");
      return;
    }
    const fd = new FormData();
    if (linked) {
      fd.append("source_type", form.sourceType);
      fd.append("source_id", form.sourceId);
    } else {
      fd.append("valid_from", form.validFrom);
      if (form.validTo) fd.append("valid_to", form.validTo);
    }
    if (form.mode === "text") fd.append("message_text", form.messageText.trim());
    if (form.mode === "image" && selectedFile) fd.append("file", selectedFile);
    fd.append("show_on_cashier", form.showOnCashier === "1" ? "true" : "false");
    fd.append("show_on_customer", form.showOnCustomer === "1" ? "true" : "false");

    setSaving(true);
    try {
      const saved = isEditing
        ? await putForm(`/display-messages/${selectedId}`, fd)
        : await postForm("/display-messages", fd);
      const data = await loadRows();
      const row = data.find((r) => r.id === saved.id);
      if (row) selectRow(row);
      onToast(isEditing ? "Message updated successfully" : "Message saved successfully", "success");
    } catch (err) {
      handleErr(err);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (selectedId === null) return;
    setSaving(true);
    try {
      await deleteJson(`/display-messages/${selectedId}`);
      const data = await loadRows();
      if (data[0]) selectRow(data[0]);
      else newMessage();
      onToast("Message deleted.", "success");
    } catch (err) {
      handleErr(err);
    } finally {
      setSaving(false);
    }
  }

  function handleCancelClick() {
    if (!dirty) {
      onCancel();
      return;
    }
    setConfirm("cancel");
  }

  function handleConfirmYes() {
    const kind = confirm;
    setConfirm(null);
    if (kind === "cancel") formRef.current?.requestSubmit();
    else if (kind === "delete") handleDelete();
    else if (kind === "switch") {
      if (pendingId === null) newMessage();
      else {
        const r = rows.find((x) => x.id === pendingId);
        if (r) selectRow(r);
      }
    }
  }

  function handleConfirmNo() {
    const kind = confirm;
    setConfirm(null);
    if (kind === "cancel") onCancel();
  }

  const confirmDialog = confirm
    ? {
        delete: { title: "Delete Message", message: "Delete this message? Its image file will also be deleted." },
        cancel: { title: "Save Changes", message: "Do you want to save changes?" },
        switch: { title: "Discard Changes", message: "Unsaved changes will be lost. Continue?" },
      }[confirm]
    : null;

  if (loading) return <div className="form-page dm-page dm-loading">Loading...</div>;

  return (
    <div className="form-page dm-page">
      <form ref={formRef} onSubmit={handleSubmit} onKeyDown={handleEnterAsTab} noValidate>
        <div className="dm-columns">
          <fieldset className="dm-list-column">
            <legend className="form-legend">Messages</legend>
            <button
              type="button"
              className="secondary-button dm-new"
              onClick={() => requestSwitch(null)}
              disabled={saving}>
              New Message
            </button>
            <div className="dm-table-wrap">
              <table className="dm-table">
                <thead>
                  <tr>
                    <th>Message</th>
                    <th>Reference</th>
                    <th>Valid</th>
                    <th>Status</th>
                    <th>Cashier</th>
                    <th>Customer</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr
                      key={r.id}
                      className={r.id === selectedId ? "dm-row-selected" : ""}
                      onClick={() => requestSwitch(r.id)}>
                      <td>
                        {r.fileUrl ? (
                          <img className="dm-thumb" src={`${API_URL}${r.fileUrl}`} alt="" />
                        ) : (
                          <span className="dm-text-cell">{r.messageText}</span>
                        )}
                      </td>
                      <td>{referenceLabel(r)}</td>
                      <td>
                        {r.effectiveFrom ?? "—"} to {r.effectiveTo ?? "—"}
                      </td>
                      <td>
                        <span className={`dm-status dm-status-${r.status}`}>{r.status}</span>
                      </td>
                      <td className="dm-check">{r.showOnCashier ? "✓" : "—"}</td>
                      <td className="dm-check">{r.showOnCustomer ? "✓" : "—"}</td>
                    </tr>
                  ))}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={6} className="dm-empty">
                        No messages. Click New Message.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </fieldset>

          <fieldset className="dm-details-column">
            <legend className="form-legend">Message Details</legend>

            <Field
              id="dm-source"
              label="Source"
              as="select"
              options={SOURCE_LABELS}
              optionValues={SOURCE_VALUES}
              value={form.sourceType}
              onChange={(v) => handleChange("sourceType", v)}
              submitted={submitted}
            />
            {linked && (
              <>
                <Field
                  id="dm-source-id"
                  label="Promotion Number"
                  value={form.sourceId}
                  onChange={(v) => handleChange("sourceId", v)}
                  inputMode="numeric"
                  required
                  autoComplete="off"
                  submitted={submitted}
                />
                <button
                  type="button"
                  className="secondary-button dm-lookup"
                  onClick={lookupPromotion}
                  disabled={!form.sourceId || saving}>
                  Fetch Promotion
                </button>
                {promotionDesc && <div className="dm-promo-desc">{promotionDesc}</div>}
              </>
            )}
            <div className="form-inline-row">
              <Field
                id="dm-valid-from"
                label="Valid From"
                type="date"
                value={form.validFrom}
                onChange={(v) => handleChange("validFrom", v)}
                disabled={linked}
                required={!linked}
                submitted={submitted}
              />
              <Field
                id="dm-valid-to"
                label="Valid To"
                type="date"
                value={form.validTo}
                onChange={(v) => handleChange("validTo", v)}
                disabled={linked}
                hint={linked && !form.validTo ? "No end date" : undefined}
                submitted={submitted}
              />
            </div>

            <Field
              id="dm-mode"
              label="Message Type"
              as="radio"
              name="dm-mode"
              options={["Text", "Image"]}
              optionValues={["text", "image"]}
              value={form.mode}
              onChange={(v) => handleChange("mode", v)}
              submitted={submitted}
            />
            {form.mode === "text" ? (
              <Field
                id="dm-text"
                label="Message Text"
                as="textarea"
                rows={4}
                value={form.messageText}
                onChange={(v) => handleChange("messageText", v)}
                required
                submitted={submitted}
              />
            ) : (
              <div className="dm-image-box">
                {previewUrl ? (
                  <img className="dm-preview" src={previewUrl} alt="Message" />
                ) : (
                  <div className="dm-preview-empty">No image</div>
                )}
                <div className="dm-image-actions">
                  <button
                    type="button"
                    className="secondary-button"
                    onClick={() => fileRef.current?.click()}
                    disabled={saving}>
                    {previewUrl ? "Replace" : "Upload"}
                  </button>
                  {previewUrl && (
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={() => handleFile(null)}
                      disabled={saving}>
                      Remove
                    </button>
                  )}
                </div>
                <input
                  ref={fileRef}
                  type="file"
                  accept=".png,.jpg,.jpeg,.webp"
                  className="dm-file-input"
                  onChange={(e) => handleFile(e.target.files?.[0] ?? null)}
                />
              </div>
            )}

            <div className="form-inline-row">
              <Field
                id="dm-cashier"
                label="Cashier Screen"
                as="checkbox"
                value={form.showOnCashier}
                onChange={(v) => handleChange("showOnCashier", v)}
                submitted={submitted}
              />
              <Field
                id="dm-customer"
                label="Customer Screen"
                as="checkbox"
                value={form.showOnCustomer}
                onChange={(v) => handleChange("showOnCustomer", v)}
                submitted={submitted}
              />
            </div>
          </fieldset>
        </div>

        <div className="form-actions dm-actions">
          <div className="dm-actions-left">
            {isEditing && (
              <button
                type="button"
                className={`secondary-button ${saving ? "is-saving" : ""}`}
                onClick={() => setConfirm("delete")}
                disabled={saving}>
                Delete
              </button>
            )}
          </div>
          <div className="dm-actions-center">
            <button
              type="submit"
              className={`primary-button ${saving ? "is-saving" : ""}`}
              disabled={saving || (isEditing && !dirty)}>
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
        </div>
      </form>

      {confirmDialog && (
        <ConfirmDialog
          title={confirmDialog.title}
          message={confirmDialog.message}
          yesLabel="YES"
          noLabel="NO"
          onYes={handleConfirmYes}
          onNo={handleConfirmNo}
        />
      )}
    </div>
  );
}
