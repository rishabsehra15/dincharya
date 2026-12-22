import { Check, ChevronDown, Minus, Plus } from "lucide-react";
import { type ComponentProps, type ReactNode, useEffect, useId, useState } from "react";
import s from "./Field.module.css";

/** The frame of a field: its label, the control, and under it a hint or what is wrong. */
function Frame({
  id,
  label,
  hint,
  error,
  errorId,
  children,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  error?: string | undefined;
  errorId?: string | undefined;
  children: ReactNode;
}) {
  return (
    <div className={s.field}>
      <label htmlFor={id}>{label}</label>
      {children}
      {error ? (
        <p id={errorId} className={s.error}>
          {error}
        </p>
      ) : (
        hint && <p className={s.hint}>{hint}</p>
      )}
    </div>
  );
}

/** What is common to the fields that can hold a wrong value. */
interface Wrong {
  id?: string | undefined;
  /** The words of what is wrong; the field is marked and tied to them. */
  error?: string | undefined;
  /** The element with the words, when another field shows them. */
  errorId?: string | undefined;
  invalid?: boolean | undefined;
}

const wrong = ({ error, errorId, invalid }: Wrong) => ({
  "aria-invalid": invalid || error ? (true as const) : undefined,
  "aria-describedby": (invalid || error) && errorId ? errorId : undefined,
});

/** How many decimals a number is written with. */
const decimals = (n: number | string) => (String(n).split(".")[1] ?? "").length;

/**
 * A number, large, between a minus and a plus: one tap changes it by one step, and it can be typed.
 * `value` and `onChange` make it controlled; `name` and `defaultValue` leave it to its form.
 */
export function NumberField({
  id,
  label,
  unit,
  hint,
  error,
  errorId: words,
  invalid,
  value,
  defaultValue = "",
  onChange,
  step = 1,
  start,
  min,
  max,
  name,
  required,
  placeholder,
}: Wrong & {
  label: string;
  unit?: string;
  hint?: ReactNode;
  value?: number | string | null;
  defaultValue?: string;
  onChange?: (typed: string) => void;
  step?: number;
  /** Where the first tap on plus or minus starts in an empty field. */
  start?: number;
  min?: number;
  max?: number;
  name?: string;
  required?: boolean;
  placeholder?: string;
}) {
  const auto = useId();
  const at = id ?? auto;
  const errorId = words ?? (error ? `${at}-error` : undefined);
  const [own, setOwn] = useState(defaultValue);
  const shown =
    value === undefined
      ? own
      : value === null || (typeof value === "number" && Number.isNaN(value))
        ? ""
        : value;
  const set = (typed: string) => {
    setOwn(typed);
    onChange?.(typed);
  };
  // A number typed finer than the step keeps its decimals, so that a tap moves it by one step.
  const digits = Math.max(decimals(step), decimals(shown));
  const turn = (by: 1 | -1) => {
    const now = shown === "" ? Number.NaN : Number(shown);
    const next = Number.isFinite(now) ? now + by * step : (start ?? min ?? 0);
    const round = Number(next.toFixed(digits));
    set(String(Math.min(max ?? round, Math.max(min ?? round, round))));
  };
  return (
    <Frame id={at} label={label} hint={hint} error={error} errorId={errorId}>
      <div className={s.number} data-invalid={invalid || error ? "" : undefined}>
        <button type="button" onClick={() => turn(-1)} aria-label={`${label}: less`} tabIndex={-1}>
          <Minus size={18} strokeWidth={2.5} aria-hidden />
        </button>
        <span className={s.typed}>
          <input
            id={at}
            type="number"
            inputMode={digits ? "decimal" : "numeric"}
            step="any"
            min={min}
            max={max}
            name={name}
            required={required}
            placeholder={placeholder ?? "-"}
            value={shown}
            onChange={(e) => set(e.target.value)}
            style={{ ["--n" as string]: `${Math.max(String(shown || (placeholder ?? "-")).length, 1)}ch` }}
            {...wrong({ error, errorId, invalid })}
          />
          {unit && shown !== "" && <span aria-hidden="true">{unit}</span>}
        </span>
        <button type="button" onClick={() => turn(1)} aria-label={`${label}: more`} tabIndex={-1}>
          <Plus size={18} strokeWidth={2.5} aria-hidden />
        </button>
      </div>
    </Frame>
  );
}

/** A line of text, a date or a time. */
export function TextField({
  id,
  label,
  hint,
  error,
  errorId: words,
  invalid,
  ...input
}: Wrong & { label: string; hint?: ReactNode } & Omit<ComponentProps<"input">, "id">) {
  const auto = useId();
  const at = id ?? auto;
  const errorId = words ?? (error ? `${at}-error` : undefined);
  return (
    <Frame id={at} label={label} hint={hint} error={error} errorId={errorId}>
      <input id={at} className={s.text} {...input} {...wrong({ error, errorId, invalid })} />
    </Frame>
  );
}

/** One of many, picked from the list of the browser itself. */
export function SelectField({
  label,
  hint,
  options,
  value,
  onChange,
}: {
  label: string;
  hint?: ReactNode;
  options: ReadonlyArray<{ value: string; label: string }>;
  value: string;
  onChange: (v: string) => void;
}) {
  const id = useId();
  return (
    <Frame id={id} label={label} hint={hint}>
      <div className={s.select}>
        <select id={id} className={s.text} value={value} onChange={(e) => onChange(e.target.value)}>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
        <ChevronDown size={18} strokeWidth={2.25} aria-hidden />
      </div>
    </Frame>
  );
}

/** One of a few: every choice is in view, and one tap makes it. */
export function Choice<T extends string>({
  label,
  hint,
  options,
  value,
  defaultValue,
  onChange,
  name,
  quiet,
  unset,
}: {
  label: string;
  hint?: ReactNode;
  options: ReadonlyArray<{ value: T; label: string; icon?: ReactNode }>;
  value?: T;
  defaultValue?: T;
  onChange?: (v: T) => void;
  name?: string;
  /** The label is read out only: the row around the choice says it. */
  quiet?: boolean;
  /** Nothing is chosen until the person does. */
  unset?: boolean;
}) {
  const auto = useId();
  const [own, setOwn] = useState<T | undefined>(defaultValue ?? (unset ? undefined : options[0]?.value));
  const now = value ?? own;
  const at = options.findIndex((o) => o.value === now);
  return (
    <fieldset className={s.field}>
      <legend className={quiet ? "visually-hidden" : undefined}>{label}</legend>
      <div className={s.choice} style={{ ["--of" as string]: options.length, ["--at" as string]: at }}>
        {at >= 0 && <i aria-hidden="true" />}
        {options.map((o) => (
          <label key={o.value} title={o.label}>
            <input
              type="radio"
              name={name ?? auto}
              value={o.value}
              checked={o.value === now}
              onChange={() => {
                setOwn(o.value);
                onChange?.(o.value);
              }}
            />
            {o.icon}
            <span>{o.label}</span>
          </label>
        ))}
      </div>
      {hint && <p className={s.hint}>{hint}</p>}
    </fieldset>
  );
}

/** On or off. */
export function Switch({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className={s.switch}>
      <span>{label}</span>
      <input
        type="checkbox"
        role="switch"
        aria-checked={checked}
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <i aria-hidden="true" />
    </label>
  );
}

/**
 * The one main button of a form. It answers at once: a ring while it works, then a check that draws
 * itself and one pulse, and after a moment its own words again.
 */
export function SaveButton({
  busy,
  done,
  children,
  busyText,
  doneText = "Saved",
  disabled,
  type = "submit",
  onClick,
}: {
  busy: boolean;
  /** When something was last saved, epoch milliseconds; 0 is not yet. */
  done: number;
  children: string;
  busyText: string;
  doneText?: string;
  disabled?: boolean;
  type?: "submit" | "button";
  onClick?: () => void;
}) {
  const [said, setSaid] = useState(false);
  useEffect(() => {
    if (!done || Date.now() - done > 1500) return;
    setSaid(true);
    const t = window.setTimeout(() => setSaid(false), 1800);
    return () => window.clearTimeout(t);
  }, [done]);
  const state = busy ? "busy" : said ? "done" : "idle";
  return (
    <button
      type={type}
      className={s.save}
      data-state={state}
      disabled={disabled || busy}
      onClick={onClick}
      aria-live="polite"
    >
      {state === "done" && <Check size={18} strokeWidth={3} aria-hidden />}
      {state === "busy" && <i className={s.spin} aria-hidden="true" />}
      <span key={state}>{state === "busy" ? busyText : state === "done" ? doneText : children}</span>
    </button>
  );
}

/** Fields side by side, as many as there is room for. */
export function Fields({ children }: { children: ReactNode }) {
  return <div className={s.fields}>{children}</div>;
}
