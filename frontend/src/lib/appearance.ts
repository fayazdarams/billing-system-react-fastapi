export function applyFontSize(value: string) {
  const n = Number(value);
  if (!Number.isFinite(n)) return;
  document.documentElement.style.fontSize = `${n * 100}%`;
}

export const FONT_OPTIONS = [
  { value: "poppins", label: "Poppins" },
  { value: "segoe", label: "Segoe UI" },
  { value: "arial", label: "Arial" },
  { value: "calibri", label: "Calibri" },
  { value: "tahoma", label: "Tahoma" },
  { value: "verdana", label: "Verdana" },
  { value: "georgia", label: "Georgia" },
  { value: "consolas", label: "Consolas" },
] as const;

export function applyFontFamily(value: string) {
  const i = FONT_OPTIONS.findIndex((f) => f.value === value);
  if (i < 0) return;
  const chain = FONT_OPTIONS.slice(i)
    .map((f) => (f.label.includes(" ") ? `'${f.label}'` : f.label))
    .join(", ");
  const stack = `${chain}, sans-serif`; // NEW
  document.documentElement.style.fontFamily = stack; // changed: was `${chain}, sans-serif`
  document.documentElement.style.setProperty("--app-font-family", stack); // NEW
}

export function applyMenuPosition(value: string) {
  document.documentElement.dataset.menuPosition = value === "1" ? "1" : "0";
}

export function resetAppearance() {
  applyFontSize("1");
  document.documentElement.style.fontFamily = "";
  document.documentElement.style.removeProperty("--app-font-family");
  delete document.documentElement.dataset.menuPosition;
}

export function applyScreenTime(mins: string | number | null) {
  const n = mins == null || mins === "" ? null : Number(mins);
  if (n && n > 0) document.documentElement.dataset.screenTime = String(n);
  else delete document.documentElement.dataset.screenTime;
}
