import { useState, useEffect, useRef, useMemo, Fragment } from "react";
import ConfirmDialog from "../../shared/ConfirmDialog";
import type { FormEvent } from "react";
import Field from "../../shared/Field";
import { handleEnterAsTab } from "../../../lib/enterAsTab";
import { isDirty } from "../../../lib/isDirty";
import {
  getConfirmPasswordError,
  getEmailError,
  getMobileError,
  getPasswordError,
  getUsernameError,
} from "../../../lib/validation";
import { getJson, postJson, putJson, getApiErrorStatus, getApiErrorMessage } from "../../../lib/api";
import type { ToastVariant } from "../../../types";
import type { UserModule } from "../../../lib/cache/userModulesCache";
import "../../shared/FormLayout.css";
import "./UsersForm.css";

type Props = {
  modules: UserModule[];
  onCancel: () => void;
  onToast: (message: string, variant: ToastVariant) => void;
  onSessionExpired: () => void;
};

interface UserRow {
  userid: number;
  username: string;
  mobile: string | null;
  whatsapp: string | null;
  email: string | null;
  is_active: boolean;
  is_store_admin: boolean;
}

interface UserFormState {
  username: string;
  password: string;
  confirmPassword: string;
  mobile: string;
  whatsapp: string;
  email: string;
}

interface UserErrors {
  username: string;
  password: string;
  confirmPassword: string;
  mobile: string;
  whatsapp: string;
  email: string;
}

interface Group {
  key: string;
  label: string;
  rows: UserModule[];
}

const COLUMNS = ["view", "create", "edit", "delete"] as const;
const NEW_USER = "— New User —";
const NO_COPY = "— None —";

const emptyForm: UserFormState = {
  username: "",
  password: "",
  confirmPassword: "",
  mobile: "",
  whatsapp: "",
  email: "",
};

const emptyErrors: UserErrors = {
  username: "",
  password: "",
  confirmPassword: "",
  mobile: "",
  whatsapp: "",
  email: "",
};

// UserRow (nullable optionals) -> form state (all strings).
// Same job as AccountForm.fromInitial: null -> "".
function fromUser(u: UserRow): UserFormState {
  return {
    username: u.username,
    password: "",
    confirmPassword: "",
    mobile: u.mobile ?? "",
    whatsapp: u.whatsapp ?? "",
    email: u.email ?? "",
  };
}

function setsEqual(a: Set<string>, b: Set<string>) {
  return a.size === b.size && [...a].every((x) => b.has(x));
}

function compareSort(a: string, b: string) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

// Matrix from modules cache: admin has all permissions a module can have.
// Columns = bundles by top-level menu, split whole bundles, balanced.
function buildColumns(modules: UserModule[]): Group[][][] {
  const byId = new Map(modules.map((m) => [m.id, m]));
  const leaves = modules
    .filter((m) => m.permission_codes.length > 0)
    .sort((a, b) => compareSort(a.sort_order, b.sort_order));

  const groups: Group[] = [];
  const groupByKey = new Map<string, Group>();
  const topKeyOf = new Map<string, string>();
  for (const leaf of leaves) {
    const ancestors: UserModule[] = [];
    let cur = leaf.parent_id ? byId.get(leaf.parent_id) : undefined;
    while (cur) {
      ancestors.unshift(cur);
      cur = cur.parent_id ? byId.get(cur.parent_id) : undefined;
    }
    const key = ancestors.length ? ancestors.map((a) => a.id).join("/") : "__main";
    const label = ancestors.length ? ancestors.map((a) => a.label).join(" > ") : "Main";
    let group = groupByKey.get(key);
    if (!group) {
      group = { key, label, rows: [] };
      groupByKey.set(key, group);
      groups.push(group);
      topKeyOf.set(key, ancestors.length ? ancestors[0].id : "__main");
    }
    group.rows.push(leaf);
  }

  const bundles: Group[][] = [];
  const bundleByTop = new Map<string, Group[]>();
  for (const group of groups) {
    const top = topKeyOf.get(group.key)!;
    let bundle = bundleByTop.get(top);
    if (!bundle) {
      bundle = [];
      bundleByTop.set(top, bundle);
      bundles.push(bundle);
    }
    bundle.push(group);
  }

  const size = (bundle: Group[]) => bundle.reduce((s, g) => s + g.rows.length + 1, 0);
  const total = bundles.reduce((s, b) => s + size(b), 0);
  let bestSplit = bundles.length;
  let bestDiff = Infinity;
  let running = 0;
  for (let i = 0; i < bundles.length; i++) {
    running += size(bundles[i]);
    const diff = Math.abs(total - 2 * running);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestSplit = i + 1;
    }
  }
  return [bundles.slice(0, bestSplit), bundles.slice(bestSplit)];
}

export default function UsersForm({ modules, onCancel, onToast, onSessionExpired }: Props) {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [form, setForm] = useState<UserFormState>(emptyForm);
  const [base, setBase] = useState<UserFormState>(emptyForm);
  const [errors, setErrors] = useState<UserErrors>(emptyErrors);
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const shown = (msg: string) => (submitted ? msg : "");
  const [confirm, setConfirm] = useState<"deactivate" | "activate" | "cancel" | "switch" | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [baseChecked, setBaseChecked] = useState<Set<string>>(new Set());
  const [copyFrom, setCopyFrom] = useState(NO_COPY);
  const [loading, setLoading] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [pendingId, setPendingId] = useState<number | null>(null);

  const dirty = isDirty(form, base) || !setsEqual(checked, baseChecked);
  const selectedUser = users.find((u) => u.userid === selectedId) ?? null;
  const isStoreAdmin = selectedUser?.is_store_admin ?? false;
  const isEditing = selectedId !== null;

  const allKeys = useMemo(() => {
    const set = new Set<string>();
    for (const m of modules) {
      for (const code of m.permission_codes) set.add(`${m.id}:${code}`);
    }
    return set;
  }, [modules]);

  const basicKeys = useMemo(() => {
    const set = new Set<string>();
    for (const m of modules) {
      for (const code of m.basic_permission_codes ?? []) set.add(`${m.id}:${code}`);
    }
    return set;
  }, [modules]);

  const columns = useMemo(() => buildColumns(modules), [modules]);

  function handleErr(err: unknown) {
    onToast(getApiErrorMessage(err), "error");
    if (getApiErrorStatus(err) === 401) onSessionExpired();
  }

  function focusField(id: string) {
    setTimeout(() => document.getElementById(id)?.focus(), 0);
  }

  function firstDirtyFieldId(): string {
    const order: [keyof UserFormState, string][] = [
      ["username", "user-username"],
      ["mobile", "user-mobile"],
      ["whatsapp", "user-whatsapp"],
      ["email", "user-email"],
      ["password", "user-password"],
      ["confirmPassword", "user-confirm"],
    ];
    for (const [field, id] of order) {
      if (form[field] !== base[field]) return id;
    }
    return "user-select"; // only permissions dirty, no text field
  }

  // Common reset for selectUser / newUser, like AccountForm.resetForm.
  function resetForm(next: UserFormState, set: Set<string>) {
    setForm(next);
    setBase(next);
    setChecked(set);
    setBaseChecked(new Set(set));
    setCopyFrom(NO_COPY);
    setErrors(emptyErrors);
    setSubmitted(false);
    setShowPassword(false);
    setShowConfirmPassword(false);
  }

  async function loadUsers() {
    const data: UserRow[] = await getJson("/admin/users");
    setUsers(data);
    return data;
  }

  useEffect(() => {
    (async () => {
      try {
        console.log("Start loadUsers:", new Date().toISOString());
        const data = await loadUsers();
        const first = data.find((u) => u.is_store_admin) ?? data[0];
        if (first) await selectUser(first);
        console.log("End loadUsers:", new Date().toISOString());
      } catch (err) {
        handleErr(err);
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function fetchPermissions(userid: number) {
    const perms: { module_id: string; permission_code: string }[] = await getJson(`/admin/users/${userid}/permissions`);
    return new Set(perms.map((p) => `${p.module_id}:${p.permission_code}`));
  }

  async function selectUser(user: UserRow) {
    try {
      console.log("Select User:", new Date().toISOString());
      const set = user.is_store_admin ? new Set(allKeys) : await fetchPermissions(user.userid);
      setSelectedId(user.userid);
      resetForm(fromUser(user), set);
      console.log("End User:", new Date().toISOString());
    } catch (err) {
      handleErr(err);
    }
  }

  function newUser() {
    setSelectedId(null);
    resetForm(emptyForm, new Set(basicKeys));
  }

  function requestSwitch(id: number | null) {
    if (id === selectedId) return;
    if (!dirty) {
      if (id === null) newUser();
      else {
        const user = users.find((u) => u.userid === id);
        if (user) selectUser(user);
      }
      return;
    }
    setPendingId(id);
    setConfirm("switch");
  }

  function handleSelectChange(value: string) {
    if (value === NEW_USER) {
      requestSwitch(null);
    } else {
      const user = users.find((u) => u.username === value);
      if (user) requestSwitch(user.userid);
    }
    if (!dirty) focusField(value === NEW_USER ? "user-username" : "user-mobile");
  }

  async function handleCopyFrom(username: string) {
    setCopyFrom(username);
    if (username === NO_COPY) return;
    const source = users.find((u) => u.username === username);
    if (!source) return;
    try {
      setChecked(await fetchPermissions(source.userid));
    } catch (err) {
      handleErr(err);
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
    if (kind === "cancel") {
      formRef.current?.requestSubmit();
    } else if (kind === "switch") {
      if (pendingId === null) newUser();
      else {
        const user = users.find((u) => u.userid === pendingId);
        if (user) selectUser(user);
      }
      focusField(pendingId === null ? "user-username" : "user-mobile");
    } else if (kind === "deactivate" || kind === "activate") {
      handleToggleActive();
    }
  }

  function handleConfirmNo() {
    const kind = confirm;
    setConfirm(null);
    if (kind === "cancel") {
      onCancel();
    } else if (kind === "switch") {
      focusField(firstDirtyFieldId());
    }
  }

  function validateAll(next: UserFormState): UserErrors {
    return {
      username: getUsernameError(next.username),
      password: selectedId === null ? getPasswordError(next.password) : "",
      confirmPassword: selectedId === null ? getConfirmPasswordError(next.password, next.confirmPassword) : "",
      mobile: getMobileError(next.mobile, "Mobile"),
      whatsapp: getMobileError(next.whatsapp, "WhatsApp"),
      email: getEmailError(next.email),
    };
  }

  function handleChange(field: keyof UserFormState, value: string) {
    if (field === "mobile" || field === "whatsapp") value = value.replace(/[^0-9]/g, "");

    const next: UserFormState = { ...form, [field]: value };
    // WhatsApp auto-fill only for new user, same as RegisterModal.
    // Editing existing user, changing Mobile must not overwrite WhatsApp.
    if (field === "mobile" && selectedId === null) next.whatsapp = value;
    setForm(next);

    if (submitted) setErrors(validateAll(next));
  }

  function toggle(moduleId: string, code: string) {
    const key = `${moduleId}:${code}`;
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function groupEligible(group: Group, code: string) {
    return group.rows.filter((r) => r.permission_codes.includes(code));
  }

  function toggleGroup(group: Group, code: string) {
    const eligible = groupEligible(group, code);
    const allChecked = eligible.every((r) => checked.has(`${r.id}:${code}`));
    setChecked((prev) => {
      const next = new Set(prev);
      for (const r of eligible) {
        const key = `${r.id}:${code}`;
        if (allChecked) next.delete(key);
        else next.add(key);
      }
      return next;
    });
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    if (isEditing && !dirty) {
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
    if (!isStoreAdmin && checked.size === 0) {
      onToast("Select at least one permission", "error");
      return;
    }

    setSaving(true);

    try {
      let userid = selectedId;
      const contact = {
        mobile: form.mobile.trim() || null,
        whatsapp: form.whatsapp.trim() || null,
        email: form.email.trim() || null,
      };
      if (userid === null) {
        const created = await postJson("/admin/users", {
          username: form.username.trim(),
          password: form.password,
          ...contact,
        });
        userid = created.userid;
      } else if (isDirty(form, base)) {
        await putJson(`/admin/users/${userid}`, contact);
      }
      let loggedOut = 0;
      if (!isStoreAdmin && (selectedId === null || !setsEqual(checked, baseChecked))) {
        const permissions = [...checked].map((key) => {
          const i = key.lastIndexOf(":");
          return { module_id: key.slice(0, i), permission_code: key.slice(i + 1) };
        });
        const res = await putJson(`/admin/users/${userid}/permissions`, { permissions });
        loggedOut = res.logged_out ?? 0;
      }
      const data = await loadUsers();
      const saved = data.find((u) => u.userid === userid);
      if (saved) await selectUser(saved);
      onToast(
        loggedOut > 0
          ? `User saved. ${loggedOut} session(s) logged out.`
          : isEditing
            ? "User updated successfully"
            : "User saved successfully",
        "success",
      );
      focusField("user-mobile");
    } catch (err) {
      handleErr(err);
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive() {
    if (selectedId === null || !selectedUser) return;
    setSaving(true);
    try {
      await putJson(`/admin/users/${selectedId}/active`, { is_active: !selectedUser.is_active });
      const data = await loadUsers();
      const updated = data.find((u) => u.userid === selectedId);
      if (updated) await selectUser(updated);
      onToast(selectedUser.is_active ? "User deactivated." : "User activated.", "success");
      focusField("user-mobile");
    } catch (err) {
      handleErr(err);
    } finally {
      setSaving(false);
    }
  }

  const confirmDialog = confirm
    ? {
        deactivate: {
          title: "Deactivate User",
          message: `Deactivate "${form.username}"? He will be logged out.`,
        },
        activate: {
          title: "Activate User",
          message: `Activate "${form.username}"?`,
        },
        cancel: {
          title: "Save Changes",
          message: "Do you want to save changes?",
        },
        switch: {
          title: "Discard Changes",
          message: "Unsaved changes will be lost. Continue?",
        },
      }[confirm]
    : null;

  if (loading) return <div className="form-page users-page users-loading">Loading...</div>;

  return (
    <div className="form-page users-page">
      <form ref={formRef} onSubmit={handleSubmit} onKeyDown={handleEnterAsTab} noValidate>
        <div className="users-columns">
          <fieldset className="users-user-column">
            <legend className="form-legend">User Details</legend>

            <select
              id="user-select"
              className="users-simple-select"
              aria-label="User"
              autoFocus
              value={selectedUser?.username ?? NEW_USER}
              onChange={(e) => handleSelectChange(e.target.value)}>
              {[NEW_USER, ...users.map((u) => u.username)].map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>

            <Field
              id="user-username"
              label="UserName"
              value={form.username}
              onChange={(value) => handleChange("username", value)}
              error={shown(errors.username)}
              required
              autoComplete="off"
              maxLength={10}
              disabled={isEditing}
              submitted={submitted}
            />
            <Field
              id="user-mobile"
              label="Mobile"
              value={form.mobile}
              onChange={(value) => handleChange("mobile", value)}
              error={shown(errors.mobile)}
              required
              autoComplete="tel"
              inputMode="numeric"
              maxLength={10}
              submitted={submitted}
            />
            <Field
              id="user-whatsapp"
              label="WhatsApp"
              value={form.whatsapp}
              onChange={(value) => handleChange("whatsapp", value)}
              error={shown(errors.whatsapp)}
              required
              autoComplete="tel"
              inputMode="numeric"
              maxLength={10}
              submitted={submitted}
            />
            <Field
              id="user-email"
              label="Email"
              type="email"
              value={form.email}
              onChange={(value) => handleChange("email", value)}
              error={shown(errors.email)}
              autoComplete="email"
              submitted={submitted}
            />
            {!isEditing ? (
              <>
                <Field
                  id="user-password"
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
                  submitted={submitted}
                />
                <Field
                  id="user-confirm"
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
                  submitted={submitted}
                />
              </>
            ) : (
              <div className="users-status">
                {isStoreAdmin ? "Store Admin" : selectedUser?.is_active ? "Active" : "Inactive"}
              </div>
            )}
            {!isStoreAdmin && (
              <Field
                id="user-copyFrom"
                label="Copy Permissions From"
                as="select"
                options={[
                  NO_COPY,
                  ...users.filter((u) => !u.is_store_admin && u.userid !== selectedId).map((u) => u.username),
                ]}
                value={copyFrom}
                onChange={handleCopyFrom}
                submitted={submitted}
              />
            )}
          </fieldset>

          <fieldset className="users-permissions-column">
            <legend className="form-legend">User Permissions</legend>
            <div className="users-matrix-columns">
              {columns.map((bundles, colIndex) => (
                <div key={colIndex} className="users-matrix-column">
                  <table className="users-matrix">
                    <thead>
                      <tr>
                        <th>Module</th>
                        {COLUMNS.map((c) => (
                          <th key={c}>{c[0].toUpperCase() + c.slice(1)}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {bundles.map((bundle) =>
                        bundle.map((group) => (
                          <Fragment key={group.key}>
                            <tr className="users-group-row">
                              <td>{group.label}</td>
                              {COLUMNS.map((code) => {
                                const eligible = groupEligible(group, code);
                                const checkedCount = eligible.filter((r) => checked.has(`${r.id}:${code}`)).length;
                                return (
                                  <td key={code} className="users-check">
                                    {eligible.length > 0 && (
                                      <input
                                        type="checkbox"
                                        checked={checkedCount === eligible.length}
                                        ref={(el) => {
                                          if (el) el.indeterminate = checkedCount > 0 && checkedCount < eligible.length;
                                        }}
                                        onChange={() => toggleGroup(group, code)}
                                        disabled={saving || isStoreAdmin}
                                        aria-label={`${group.label} ${code} all`}
                                      />
                                    )}
                                  </td>
                                );
                              })}
                            </tr>
                            {group.rows.map((row) => (
                              <tr key={row.id}>
                                <td>{row.label}</td>
                                {COLUMNS.map((code) => (
                                  <td key={code} className="users-check">
                                    {row.permission_codes.includes(code) ? (
                                      <input
                                        type="checkbox"
                                        checked={checked.has(`${row.id}:${code}`)}
                                        onChange={() => toggle(row.id, code)}
                                        disabled={saving || isStoreAdmin}
                                        aria-label={`${row.label} ${code}`}
                                      />
                                    ) : (
                                      "—"
                                    )}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </Fragment>
                        )),
                      )}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          </fieldset>
        </div>

        <div className="form-actions">
          <div className="users-actions-left">
            {isEditing && !isStoreAdmin && (
              <button
                type="button"
                className={`secondary-button ${saving ? "is-saving" : ""}`}
                onClick={() => setConfirm(selectedUser?.is_active ? "deactivate" : "activate")}
                disabled={saving}>
                {selectedUser?.is_active ? "Deactivate" : "Activate"}
              </button>
            )}
          </div>
          <div className="users-actions-center">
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
          <div />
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
