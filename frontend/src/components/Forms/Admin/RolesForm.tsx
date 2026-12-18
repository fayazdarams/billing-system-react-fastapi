import { useState, useEffect, useRef, useMemo, Fragment } from "react";
import type { FormEvent } from "react";
import Field from "../../shared/Field";
import ConfirmDialog from "../../shared/ConfirmDialog";
import { handleEnterAsTab } from "../../../lib/enterAsTab";
import { isDirty } from "../../../lib/isDirty";
import { getJson, postJson, putJson, deleteJson, getApiErrorStatus, getApiErrorMessage } from "../../../lib/api";
import type { ToastVariant } from "../../../types";
import type { UserModule } from "../../../lib/cache/userModulesCache";
import "../../shared/FormLayout.css";
import "./RolesForm.css";

type Props = {
  modules: UserModule[];
  onToast: (message: string, variant: ToastVariant) => void;
  onSessionExpired: () => void;
  onCancel: () => void;
};

interface Role {
  roleid: number;
  name: string;
  description: string | null;
  user_count: number;
  permission_count: number;
}

interface Group {
  key: string;
  label: string;
  rows: UserModule[];
}

const COLUMNS = ["view", "create", "edit", "delete"] as const;
const NEW_ROLE = "— New Role —";
const emptyForm = { name: "", description: "" };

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

export default function RolesForm({ modules, onToast, onSessionExpired, onCancel }: Props) {
  const [roles, setRoles] = useState<Role[]>([]);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [base, setBase] = useState(emptyForm);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [baseChecked, setBaseChecked] = useState<Set<string>>(new Set());
  const [nameError, setNameError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [confirm, setConfirm] = useState<"delete" | "cancel" | "switch" | null>(null);
  const [pendingId, setPendingId] = useState<number | null>(null);
  const formRef = useRef<HTMLFormElement>(null);

  const dirty = isDirty(form, base) || !setsEqual(checked, baseChecked);
  const selectedRole = roles.find((r) => r.roleid === selectedId) ?? null;

  // Matrix from modules cache: admin has all permissions a module can have.
  // Columns = bundles by top-level menu, split whole bundles, balanced.
  const columns = useMemo<Group[][][]>(() => {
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
      const label = ancestors.map((a) => a.label).join(" > ");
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

    const size = (bundle: Group[]) => bundle.reduce((s, g) => s + g.rows.length + (g.label ? 1 : 0), 0);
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
  }, [modules]);

  function handleErr(err: unknown) {
    if (getApiErrorStatus(err) === 401) onSessionExpired();
    else onToast(getApiErrorMessage(err), "error");
  }

  async function loadRoles() {
    const data: Role[] = await getJson("/admin/roles");
    setRoles(data);
    return data;
  }

  useEffect(() => {
    (async () => {
      try {
        const data = await loadRoles();
        if (data.length > 0) await selectRole(data[0]);
      } catch (err) {
        handleErr(err);
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function selectRole(role: Role) {
    try {
      const perms: { module_id: string; permission_code: string }[] = await getJson(
        `/admin/roles/${role.roleid}/permissions`,
      );
      const set = new Set(perms.map((p) => `${p.module_id}:${p.permission_code}`));
      setSelectedId(role.roleid);
      const f = { name: role.name, description: role.description ?? "" };
      setForm(f);
      setBase(f);
      setChecked(set);
      setBaseChecked(new Set(set));
      setSubmitted(false);
      setNameError("");
    } catch (err) {
      handleErr(err);
    }
  }

  function newRole() {
    setSelectedId(null);
    setForm(emptyForm);
    setBase(emptyForm);
    setChecked(new Set());
    setBaseChecked(new Set());
    setSubmitted(false);
    setNameError("");
  }

  function requestSwitch(id: number | null) {
    if (id === selectedId) return;
    if (!dirty) {
      if (id === null) newRole();
      else {
        const role = roles.find((r) => r.roleid === id);
        if (role) selectRole(role);
      }
      return;
    }
    setPendingId(id);
    setConfirm("switch");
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

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return;
    setSubmitted(true);
    if (!form.name.trim()) {
      setNameError("Role name is required");
      setTimeout(() => formRef.current?.querySelector<HTMLElement>("#role-name")?.focus(), 0);
      return;
    }
    setNameError("");
    setSaving(true);
    try {
      let roleid = selectedId;
      const body = { name: form.name.trim(), description: form.description.trim() || null };
      if (roleid === null) {
        const created = await postJson("/admin/roles", body);
        roleid = created.roleid;
      } else if (isDirty(form, base)) {
        await putJson(`/admin/roles/${roleid}`, body);
      }
      let loggedOut = 0;
      if (selectedId === null || !setsEqual(checked, baseChecked)) {
        const permissions = [...checked].map((key) => {
          const i = key.lastIndexOf(":");
          return { module_id: key.slice(0, i), permission_code: key.slice(i + 1) };
        });
        const res = await putJson(`/admin/roles/${roleid}/permissions`, { permissions });
        loggedOut = res.logged_out ?? 0;
      }
      const data = await loadRoles();
      const saved = data.find((r) => r.roleid === roleid);
      if (saved) await selectRole(saved);
      onToast(loggedOut > 0 ? `Role saved. ${loggedOut} user(s) logged out.` : "Role saved.", "success");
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
      await deleteJson(`/admin/roles/${selectedId}`);
      const data = await loadRoles();
      if (data.length > 0) await selectRole(data[0]);
      else newRole();
      onToast("Role deleted.", "success");
    } catch (err) {
      handleErr(err);
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <div className="form-page roles-page">Loading...</div>;

  return (
    <div className="form-page roles-page">
      <form ref={formRef} onSubmit={handleSubmit} onKeyDown={handleEnterAsTab} noValidate>
        <div className="roles-topbar">
          <Field
            id="role-select"
            label="Role"
            as="select"
            options={[NEW_ROLE, ...roles.map((r) => r.name)]}
            value={selectedRole?.name ?? NEW_ROLE}
            onChange={(value) => {
              if (value === NEW_ROLE) {
                requestSwitch(null);
                return;
              }
              const role = roles.find((r) => r.name === value);
              if (role) requestSwitch(role.roleid);
            }}
            submitted={submitted}
          />
          <div className="roles-fields">
            <Field
              id="role-name"
              label="Role Name"
              value={form.name}
              onChange={(v) => setForm({ ...form, name: v })}
              error={submitted ? nameError : ""}
              required
              submitted={submitted}
            />
            <Field
              id="role-description"
              label="Description"
              value={form.description}
              onChange={(v) => setForm({ ...form, description: v })}
              submitted={submitted}
            />
          </div>
        </div>

        <div className="roles-columns">
          {columns.map((bundles, colIndex) => (
            <div key={colIndex} className="roles-column">
              <table className="roles-matrix">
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
                        {group.label && (
                          <tr className="roles-group-row">
                            <td colSpan={5}>{group.label}</td>
                          </tr>
                        )}
                        {group.rows.map((row) => (
                          <tr key={row.id}>
                            <td>{row.label}</td>
                            {COLUMNS.map((code) => (
                              <td key={code} className="roles-check">
                                {row.permission_codes.includes(code) ? (
                                  <input
                                    type="checkbox"
                                    checked={checked.has(`${row.id}:${code}`)}
                                    onChange={() => toggle(row.id, code)}
                                    disabled={saving}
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

        <div className="form-actions">
          <div className="roles-actions-left">
            <button type="button" className="secondary-button" onClick={() => requestSwitch(null)} disabled={saving}>
              + New Role
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => setConfirm("delete")}
              disabled={saving || selectedId === null || (selectedRole?.user_count ?? 0) > 0}
              title={(selectedRole?.user_count ?? 0) > 0 ? "Revoke this role from all users first" : ""}>
              Delete
            </button>
          </div>

          <div className="roles-actions-center">
            <button
              type="submit"
              className={`primary-button ${saving ? "is-saving" : ""}`}
              disabled={saving || (selectedId !== null && !dirty)}>
              Save
            </button>
            <button
              type="button"
              className="secondary-button"
              onClick={() => (dirty ? setConfirm("cancel") : onCancel())}
              disabled={saving}>
              Cancel
            </button>
          </div>
        </div>
      </form>
      {confirm === "delete" && (
        <ConfirmDialog
          title="Delete Role"
          message={`Delete role "${form.name}"?`}
          yesLabel="YES"
          noLabel="NO"
          onYes={() => {
            setConfirm(null);
            handleDelete();
          }}
          onNo={() => setConfirm(null)}
        />
      )}
      {confirm === "cancel" && (
        <ConfirmDialog
          title="Save Changes"
          message="Do you want to save changes?"
          yesLabel="YES"
          noLabel="NO"
          onYes={() => {
            setConfirm(null);
            formRef.current?.requestSubmit();
          }}
          onNo={() => {
            setConfirm(null);
            onCancel();
          }}
        />
      )}
      {confirm === "switch" && (
        <ConfirmDialog
          title="Discard Changes"
          message="Unsaved changes will be lost. Continue?"
          yesLabel="YES"
          noLabel="NO"
          onYes={() => {
            setConfirm(null);
            if (pendingId === null) newRole();
            else {
              const role = roles.find((r) => r.roleid === pendingId);
              if (role) selectRole(role);
            }
          }}
          onNo={() => setConfirm(null)}
        />
      )}
    </div>
  );
}
