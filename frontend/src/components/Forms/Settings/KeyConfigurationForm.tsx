import { useState, useRef, useEffect } from "react";
import ConfirmDialog from "../../shared/ConfirmDialog";
import type { FormEvent } from "react";
import { handleEnterAsTab } from "../../../lib/enterAsTab";
import { putJson, getApiErrorStatus, getApiErrorMessage } from "../../../lib/api";
import "../../shared/FormLayout.css";
import "./KeyConfigurationForm.css";
import type { ToastVariant } from "../../../types";
import type { UserModule } from "../../../lib/cache/userModulesCache";

type Props = {
  modules: UserModule[]; // <-- SOURCE OF TRUTH. Already visible-only, each with .key
  onCancel: () => void;
  onToast: (message: string, variant: ToastVariant) => void;
  onSessionExpired: () => void;
  onKeyConfigurationSaved?: () => void | Promise<void>;
};
interface KeyRow {
  key: string;
  functionality: string; // display only — never sent to backend
  module_id: string; // <-- what the backend stores
}

// Modules -> rows. Only modules that have a key get a row.
// No filtering — modules is already visible-only.
function rowsFromModules(modules: UserModule[]): KeyRow[] {
  const rows = modules
    .filter((m) => m.key)
    .map((m) => ({ key: m.key as string, functionality: m.label, module_id: m.id }))
    .sort((a, b) => a.key.localeCompare(b.key));

  return rows;
}

export default function KeyConfigurationForm({
  modules,
  onCancel,
  onToast,
  onSessionExpired,
  onKeyConfigurationSaved,
}: Props) {
  const [rows, setRows] = useState<KeyRow[]>(() => rowsFromModules(modules));
  const [base, setBase] = useState<KeyRow[]>(() => rowsFromModules(modules));
  const [saving, setSaving] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [overIndex, setOverIndex] = useState<number | null>(null);
  const dragIndexRef = useRef<number | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  // Compare by module_id, not label — two modules can both be "Account".
  const isDirty = rows.some((r, i) => r.module_id !== base[i]?.module_id);

  // If modules change from outside (e.g. after save + refetch in MainApp),
  // rebuild — but don't clobber unsaved drags.
  useEffect(() => {
    if (!isDirty) {
      const next = rowsFromModules(modules);
      setRows(next);
      setBase(next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modules]);

  function handleDragStart(index: number) {
    dragIndexRef.current = index;
    setDragIndex(index);
  }
  function handleDragOver(e: React.DragEvent, index: number) {
    e.preventDefault();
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
    setRows((prev) => {
      const next = [...prev];
      // Swap the MODULE (module_id + label) together. Key stays in place.
      const a = next[from];
      const b = next[index];
      next[from] = { ...a, functionality: b.functionality, module_id: b.module_id };
      next[index] = { ...b, functionality: a.functionality, module_id: a.module_id };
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
      // Send only what the table has: key + module_id. No functionality.
      await putJson("/key_configuration", {
        rows: rows.map((r) => ({ key: r.key, module_id: r.module_id })),
      });
      onToast("Key configuration saved successfully", "success");
      setBase(rows);
      // MainApp refetches /user_modules -> new modules -> rows rebuild via useEffect.
      // No GET /key_configuration needed anywhere.
      await onKeyConfigurationSaved?.();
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
          <fieldset className="form-column key-config-column">
            <div className="key-config-table" role="grid" aria-label="Key Configuration">
              <div className="key-config-header" role="row">
                <div role="columnheader">Keys</div>
                <div role="columnheader">Functionality</div>
              </div>
              {rows.map((row, i) => (
                <div key={row.key} className="key-config-row" role="row">
                  <div className="key-config-key" role="gridcell">
                    <kbd>{row.key}</kbd>
                  </div>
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
                    <span className="key-config-grip" aria-hidden="true">
                      ⠿
                    </span>
                    {row.functionality}
                  </div>
                </div>
              ))}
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
