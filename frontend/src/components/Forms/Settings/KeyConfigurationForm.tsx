import { useState, useRef, useEffect } from "react";
import ConfirmDialog from "../../shared/ConfirmDialog";
import type { FormEvent } from "react";
import { handleEnterAsTab } from "../../../lib/enterAsTab";
import { getJson, putJson, getApiErrorStatus, getApiErrorMessage } from "../../../lib/api";
import "../../shared/FormLayout.css";
import "./KeyConfigurationForm.css";
import type { ToastVariant } from "../../../types";

// Key Configuration — keyboard shortcuts, USER-specific (not store-specific).
// Plain two-column list, like the old Bootstrap version:
//   left column = Keys (fixed), right column = Functionality (draggable).
// Drag a functionality onto another and the two SWAP. Keys never move.
// No pills, no shadows — just a bordered box, one divider,
// and alternate row colours. Save/Cancel: same as the other Settings forms.
type Props = {
  onCancel: () => void;
  onToast: (message: string, variant: ToastVariant) => void;
  onSessionExpired: () => void;
};
interface KeyRow {
  key: string;
  functionality: string;
}

export default function KeyConfigurationForm({ onCancel, onToast, onSessionExpired }: Props) {
  const [rows, setRows] = useState<KeyRow[]>([]);
  const [base, setBase] = useState<KeyRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const dragIndexRef = useRef<number | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const isDirty = rows.some((r, i) => r.functionality !== base[i]?.functionality);

  function apply(next: KeyRow[]) {
    setRows(next);
    setBase(next);
  }
  useEffect(() => {
    getJson("/key_configuration")
      .then((d) => apply((d as { rows: KeyRow[] }).rows ?? []))
      .catch((err) => {
        onToast(getApiErrorMessage(err), "error");
        if (getApiErrorStatus(err) === 401) onSessionExpired();
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- Drag & drop: swap the two functionalities, keys stay put ----
  function handleDragStart(index: number) {
    dragIndexRef.current = index;
    setDragIndex(index);
  }
  function handleDragOver(e: React.DragEvent, index: number) {
    e.preventDefault(); // Required — without it, drop never fires.
    if (dragIndexRef.current !== index) setOverIndex(index);
  }
  function handleDragLeave() {
    setOverIndex(null);
  }
  function handleDrop(index: number) {
    const from = dragIndexRef.current;
    setOverIndex(null);
    setDragIndex(null);
    dragIndexRef.current = null;
    if (from == null || from === index) return;
    // Swap ONLY the functionalities. Keys (rows[i].key) never move.
    setRows((prev) => {
      const next = [...prev];
      const t = next[from].functionality;
      next[from] = { ...next[from], functionality: next[index].functionality };
      next[index] = { ...next[index], functionality: t };
      return next;
    });
  }
  function handleDragEnd() {
    setDragIndex(null);
    setOverIndex(null);
    dragIndexRef.current = null;
  }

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
    setRows(base);
    onCancel();
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    if (!isDirty) {
      onToast("No changes to update", "info");
      return;
    }
    setSaving(true);
    try {
      const d = (await putJson("/key_configuration", { rows })) as { rows: KeyRow[] };
      onToast("Key configuration saved successfully", "success");
      apply(d.rows ?? rows);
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
        <div className="form-grid key-config-grid">
          <fieldset className="form-column key-config-column">
            <legend className="form-legend">Key Configuration</legend>
            <div className="key-config-table" role="grid" aria-label="Key Configuration">
              <div className="key-config-header" role="row">
                <div role="columnheader">Keys</div>
                <div role="columnheader">Functionality</div>
              </div>
              {rows.map((row, i) => {
                const isChanged = row.functionality !== base[i]?.functionality;
                // "Alt+A" -> [Alt] + [A]. Split on "+" so any combo
                // ("Ctrl+Shift+S", "F2") renders the same way.
                const parts = row.key.split("+").map((s) => s.trim());
                return (
                  <div key={row.key} className={"key-config-row" + (isChanged ? " is-changed" : "")} role="row">
                    {/* Keys: fixed — real keycaps, never draggable. */}
                    <div className="key-config-key" role="gridcell">
                      {parts.map((part, j) => (
                        <span key={j} style={{ display: "contents" }}>
                          {j > 0 && (
                            <span className="key-config-key-plus" aria-hidden="true">
                              +
                            </span>
                          )}
                          <kbd>{part}</kbd>
                        </span>
                      ))}
                    </div>
                    {/* Functionality: draggable — this is what swaps. */}
                    <div
                      role="gridcell"
                      className={
                        "key-config-functionality" +
                        (dragIndex === i ? " is-dragging" : "") +
                        (overIndex === i ? " is-drop-target" : "")
                      }
                      draggable
                      onDragStart={() => handleDragStart(i)}
                      onDragOver={(e) => handleDragOver(e, i)}
                      onDragLeave={handleDragLeave}
                      onDrop={() => handleDrop(i)}
                      onDragEnd={handleDragEnd}
                      title={`Drag ${row.functionality} onto another functionality to swap`}>
                      {row.functionality}
                    </div>
                  </div>
                );
              })}
            </div>
          </fieldset>
          <div className="form-actions">
            <button
              type="submit"
              className={`primary-button ${saving ? "is-saving" : ""}`}
              disabled={saving || !isDirty}>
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
