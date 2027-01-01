import { useRef } from "react";
import type { RefObject } from "react";
import "./Field.css";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faEye, faEyeSlash } from "@fortawesome/free-regular-svg-icons";

export interface FieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: "text" | "password" | "email" | "tel" | "number" | "date";
  required?: boolean;
  error?: string;
  hint?: string;
  autoComplete?: string;
  showEye?: boolean;
  onToggleEye?: () => void;
  eyeOpen?: boolean;
  autoFocus?: boolean;
  maxLength?: number;
  inputMode?: "text" | "numeric" | "email" | "tel";
  disabled?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
  as?: "input" | "textarea" | "select" | "checkbox" | "switch" | "radio" | "range";
  options?: string[];
  rows?: number;
  // checkbox / switch: value is "1" = on, "0" = off. Same string onChange as every other Field.
  // radio: one Field per option, checked when value === optionValue.
  // range: numeric string value, shows value + suffix on the right.
  name?: string;
  optionValue?: string;
  // radio group: options = visible labels, optionValues = values sent onChange (same index). Omit optionValues to use the label itself as the value.
  optionValues?: string[];
  min?: number;
  max?: number;
  step?: number;
  suffix?: string;
  selectOnFocus?: boolean;
  submitted?: boolean;
}

export default function Field({
  id,
  label,
  value,
  onChange,
  type = "text",
  required = false,
  error = "",
  hint,
  autoComplete,
  showEye = false,
  onToggleEye,
  eyeOpen = false,
  autoFocus = false,
  maxLength,
  inputMode,
  disabled = false,
  inputRef,
  as = "input",
  options,
  rows,
  name,
  optionValue,
  optionValues,
  min,
  max,
  step,
  suffix,
  selectOnFocus = false,
  submitted = false,
}: FieldProps) {
  const internalRef = useRef<HTMLInputElement>(null);
  const refToUse = inputRef ?? internalRef;
  const resolvedType = type === "password" && showEye && eyeOpen ? "text" : type;

  const showValid = !error && submitted;

  const fieldClass = error ? "field field-invalid" : showValid ? "field field-valid" : "field";

  // Custom resize grip for textarea — replaces browser corner grip
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Choice + range variants: same .field box, same label/error slot as text/select.
  // No new component, no new onChange shape: value stays a string.
  const isChoice = as === "checkbox" || as === "switch" || as === "radio" || as === "range";
  if (isChoice) {
    return (
      <div className="field-wrap">
        <label className={`${fieldClass} field-choice`} htmlFor={id}>
          <span className="field-label">
            {label}
            {required ? "*" : ""}
          </span>
          <span className="field-row field-row-choice">
            {as === "checkbox" && (
              <input
                id={id}
                type="checkbox"
                className="field-check"
                checked={value === "1"}
                onChange={(e) => onChange(e.target.checked ? "1" : "0")}
                autoFocus={autoFocus}
                disabled={disabled}
                aria-invalid={Boolean(error)}
                aria-describedby={`${id}-error`}
              />
            )}
            {as === "switch" && (
              <input
                id={id}
                type="checkbox"
                role="switch"
                className="field-switch"
                checked={value === "1"}
                onChange={(e) => onChange(e.target.checked ? "1" : "0")}
                autoFocus={autoFocus}
                disabled={disabled}
                aria-checked={value === "1"}
                aria-invalid={Boolean(error)}
                aria-describedby={`${id}-error`}
              />
            )}
            {as === "radio" && options?.length ? (
              <span className="field-radio-group">
                {options.map((opt, i) => {
                  const v = optionValues?.[i] ?? opt;
                  return (
                    <label className="field-radio-option" key={v}>
                      <input
                        type="radio"
                        name={name ?? id}
                        className="field-check"
                        checked={value === v}
                        onChange={() => onChange(v)}
                        disabled={disabled}
                        aria-invalid={Boolean(error)}
                        aria-describedby={`${id}-error`}
                      />
                      {opt}
                    </label>
                  );
                })}
              </span>
            ) : as === "radio" ? (
              <input
                id={id}
                type="radio"
                name={name}
                className="field-check"
                checked={value === optionValue}
                onChange={() => onChange(optionValue ?? "")}
                autoFocus={autoFocus}
                disabled={disabled}
                aria-invalid={Boolean(error)}
                aria-describedby={`${id}-error`}
              />
            ) : null}
            {as === "range" && (
              <>
                <input
                  id={id}
                  type="range"
                  className="field-range"
                  min={min}
                  max={max}
                  step={step}
                  value={value}
                  onChange={(e) => onChange(e.target.value)}
                  autoFocus={autoFocus}
                  disabled={disabled}
                  aria-invalid={Boolean(error)}
                  aria-describedby={`${id}-error`}
                />
                <span className="field-range-value">
                  {value}
                  {suffix ?? ""}
                </span>
              </>
            )}
          </span>
        </label>
        {hint ? <div className="field-hint">{hint}</div> : null}
        <div
          className={error ? "field-error field-error-visible" : "field-error"}
          id={`${id}-error`}
          role="alert"
          aria-hidden={!error}>
          {error || " "}
        </div>
      </div>
    );
  }

  return (
    <div className="field-wrap">
      <label className={fieldClass} htmlFor={id}>
        <span className="field-label">
          {label}
          {required ? "*" : ""}
        </span>
        <span className="field-row">
          {as === "textarea" ? (
            <textarea
              ref={textareaRef}
              id={id}
              className="field-input"
              rows={rows ?? 3}
              value={value}
              onChange={(event) => onChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && event.shiftKey) {
                  event.stopPropagation();
                }
              }}
              autoFocus={autoFocus}
              autoComplete={autoComplete}
              maxLength={maxLength}
              disabled={disabled}
              aria-invalid={Boolean(error)}
              aria-describedby={`${id}-error`}
            />
          ) : as === "select" ? (
            <select
              id={id}
              className="field-input field-select"
              value={value}
              onChange={(event) => onChange(event.target.value)}
              autoFocus={autoFocus}
              disabled={disabled}
              aria-invalid={Boolean(error)}
              aria-describedby={`${id}-error`}>
              {options?.map((o, i) => (
                <option key={o} value={optionValues?.[i] ?? o}>
                  {o}
                </option>
              ))}
            </select>
          ) : (
            <input
              id={id}
              ref={refToUse}
              className={showEye ? "field-input field-input-with-eye" : "field-input"}
              type={resolvedType}
              value={value}
              onChange={(event) => onChange(event.target.value)}
              onFocus={(event) => {
                // Select-all only if value is "0" — so typing replaces it.
                // "12" / "120" etc. are left alone, cursor goes where user clicked.
                if (selectOnFocus && event.target.value === "0") event.target.select();
              }}
              required={required}
              autoFocus={autoFocus}
              autoComplete={autoComplete}
              maxLength={maxLength}
              inputMode={inputMode}
              disabled={disabled}
              aria-invalid={Boolean(error)}
              aria-describedby={`${id}-error`}
            />
          )}
          {showEye && as === "input" && (
            <button
              className="field-eye"
              type="button"
              aria-label={eyeOpen ? "Hide password" : "Show password"}
              aria-pressed={eyeOpen}
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                onToggleEye?.();
                setTimeout(() => refToUse.current?.focus(), 0);
              }}>
              <FontAwesomeIcon icon={eyeOpen ? faEye : faEyeSlash} />
            </button>
          )}
        </span>
        {/* Custom resize grip — only for textarea, full-width bottom border 
        {as === "textarea" && <span className="field-resize" onMouseDown={onGripMouseDown} aria-hidden="true" />}
        */}
      </label>
      {/* Hint: between box and error, always in this order */}
      {hint ? <div className="field-hint">{hint}</div> : null}
      <div
        className={error ? "field-error field-error-visible" : "field-error"}
        id={`${id}-error`}
        role="alert"
        aria-hidden={!error}>
        {error || " "}
      </div>
    </div>
  );
}
