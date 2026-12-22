import type { Profile, SessionKind } from "@dincharya/engine";
import { useBlocker } from "@tanstack/react-router";
import { type FormEvent, useContext, useEffect, useRef, useState } from "react";
import { usePeople, useSaveProfile } from "../api.ts";
import {
  Choice,
  Fields,
  NumberField,
  SaveButton,
  SelectField,
  Switch,
  TextField,
} from "../components/Field.tsx";
import { clockText, SleepDial } from "../components/SleepDial.tsx";
import { hm, int } from "../format.ts";
import { goalFrom, healthyFrom } from "../pages/goal.ts";
import { isAdult } from "../pages/PersonFacts.tsx";
import { PLAN } from "../pages/WeekStrip.tsx";
import { mayLeave } from "../route.tsx";
import { session } from "../session.ts";
import { useWide } from "../useWide.ts";
import { Group, type GroupId, Groups } from "./Group.tsx";
import s from "./Settings.module.css";

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
/** How long the bar says that the settings were saved. */
const SAID_MS = 2600;
const KINDS: SessionKind[] = ["rest", "gym", "run", "optional-run"];

/** Every time zone the browser knows, and the one in use, which can have an older name. */
function zones(now: string): Array<{ value: string; label: string }> {
  return [...new Set([...Intl.supportedValuesOf("timeZone"), "UTC", now])]
    .sort()
    .map((value) => ({ value, label: value.replaceAll("_", " ") }));
}

/** A length of sleep as it is written everywhere else: "8 h", "7 h 30". */
const sleepText = (h: number) => (Number.isInteger(h) ? `${h} h` : hm(h * 60));

/** A number as it was typed, with its unit; a field left empty says so. */
const typed = (v: number, unit: string) => (Number.isFinite(v) ? `${int(v)} ${unit}` : `no ${unit}`);

/** The fields of the profile form that can hold a wrong value. */
type FieldId =
  | "sleepNeedH"
  | "stepGoal"
  | "hrMaxOverride"
  | "goalA"
  | "goalB"
  | "plannedIntakeKcal"
  | "lossMin"
  | "lossMax"
  | "name"
  | "birthDate"
  | "heightCm";

/** One thing that is wrong: its words, the fields it is about, and the group they are in. */
interface Problem {
  text: string;
  /** The first field shows the words under it; every field is marked and tied to them. */
  fields: [FieldId, ...FieldId[]];
  group: GroupId;
}

const fieldId = (id: FieldId) => `settings-field-${id}`;
const errorId = (id: FieldId) => `settings-error-${id}`;

/** Everything that is wrong in the form, in the order of its fields on the page. */
function problems(f: Profile, goalA: string, goalB: string): Problem[] {
  const goal = goalFrom(goalA, goalB, "");
  // Which of the two goal fields holds a weight that cannot be right.
  const kg = (["goalA", "goalB"] as const).filter(
    (id) => "error" in goalFrom(id === "goalA" ? goalA : goalB, "", ""),
  );
  const found: Array<Problem | false | null> = [
    !(f.sleepNeedH >= 6 && f.sleepNeedH <= 10) && {
      text: "Sleep need must be between 6 and 10 hours.",
      fields: ["sleepNeedH"],
      group: "targets",
    },
    !(f.stepGoal >= 1000 && f.stepGoal <= 40000) && {
      text: "Step goal must be between 1,000 and 40,000.",
      fields: ["stepGoal"],
      group: "targets",
    },
    f.hrMaxOverride !== null &&
      !(f.hrMaxOverride >= 120 && f.hrMaxOverride <= 230) && {
        text: "Maximum heart rate must be between 120 and 230 bpm.",
        fields: ["hrMaxOverride"],
        group: "targets",
      },
    "error" in goal && kg[0] ? { text: goal.error, fields: [kg[0], ...kg.slice(1)], group: "goal" } : null,
    // Dincharya does not steer anyone below a healthy weight.
    "goal" in goal &&
      goal.goal !== null &&
      f.heightCm >= 100 &&
      goal.goal.weightLowKg < healthyFrom(f.heightCm) && {
        text: `A goal under ${healthyFrom(f.heightCm)} kg is below the healthy range for your height.`,
        fields: [goalA !== "" && Number(goalA) === goal.goal.weightLowKg ? "goalA" : "goalB"],
        group: "goal",
      },
    f.plannedIntakeKcal !== null &&
      !(f.plannedIntakeKcal >= 0 && f.plannedIntakeKcal <= 20000) && {
        text: "Planned intake must be between 0 and 20,000 kcal, or empty.",
        fields: ["plannedIntakeKcal"],
        group: "goal",
      },
    !(f.lossRatePct.min >= 0 && f.lossRatePct.max <= 1 && f.lossRatePct.min <= f.lossRatePct.max) && {
      text: "Enter the loss target as two numbers from 0 to 1, the lower one first.",
      fields: ["lossMin", "lossMax"],
      group: "goal",
    },
    !f.name.trim() && { text: "Enter a name.", fields: ["name"], group: "you" },
    !isAdult(f.birthDate) && {
      text: "Dincharya is for adults: its ranges do not hold under 18.",
      fields: ["birthDate"],
      group: "you",
    },
    !(f.heightCm >= 100 && f.heightCm <= 230) && {
      text: "Height must be between 100 and 230 cm.",
      fields: ["heightCm"],
      group: "you",
    },
  ];
  return found.filter((x): x is Problem => Boolean(x));
}

export function ProfileForm({
  profile,
  savedAt,
  onSaved,
}: {
  profile: Profile;
  /** When these settings were last saved, for the button to say so; it outlives this form. */
  savedAt: number;
  onSaved: () => void;
}) {
  const save = useSaveProfile();
  const { open, show } = useContext(Groups);
  const wide = useWide();
  const shared = usePeople().data?.signedIn?.owner ?? true;
  const [f, setF] = useState(profile);
  // How often the person tried to save. From the first try on the values are checked as they
  // are typed, so a field loses its mark as soon as its value is right.
  const [tries, setTries] = useState(0);
  // The field that takes the focus after a try to save that found something wrong.
  const toFocus = useRef<FieldId | null>(null);
  // The two goal fields are kept as typed and read only on save: one weight, or a range in either order.
  const goalA0 = profile.goal ? String(profile.goal.weightLowKg) : "";
  const goalB0 =
    profile.goal && profile.goal.weightHighKg !== profile.goal.weightLowKg
      ? String(profile.goal.weightHighKg)
      : "";
  const [goalA, setGoalA] = useState(goalA0);
  const [goalB, setGoalB] = useState(goalB0);
  // Something differs from what is saved. Every field lives in this form's state, so a group that
  // is closed on a phone keeps its values and they are saved with the rest.
  const dirty = JSON.stringify(f) !== JSON.stringify(profile) || goalA !== goalA0 || goalB !== goalB0;
  const set = <K extends keyof Profile>(k: K, v: Profile[K]) => setF((x) => ({ ...x, [k]: v }));
  const num = (v: string) => (v === "" ? Number.NaN : Number(v));

  // The two clock times and the need must agree: a window shorter than the need cannot deliver it.
  const mins = (t: string) => {
    const [h, m] = t.split(":").map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
  };
  const windowMin = (mins(f.wakeTime) - mins(f.bedtime) + 1440) % 1440;
  const gapMin = Math.round(f.sleepNeedH * 60) - windowMin;
  const by = (((mins(f.wakeTime) - Math.round(f.sleepNeedH * 60)) % 1440) + 1440) % 1440;
  const sleepGap =
    Number.isFinite(gapMin) && gapMin > 0
      ? `This window is ${hm(gapMin)} shorter than your need. For ${sleepText(f.sleepNeedH)} you would be asleep by ${clockText(by)}, and every page uses that time.`
      : null;

  const wrong = tries > 0 ? problems(f, goalA, goalB) : [];
  // The save row keeps one line: the first thing that is wrong, and how many there are.
  const error = wrong[0]
    ? `${wrong.length > 1 ? `${wrong.length} values need a change. ` : ""}${wrong[0].text}`
    : null;
  /** What a field carries: its id and, while its value is wrong, the mark and the words. */
  const mark = (id: FieldId) => {
    const p = wrong.find((x) => x.fields.includes(id));
    return {
      id: fieldId(id),
      invalid: Boolean(p),
      // The first of the fields says it; the others are tied to those words.
      error: p?.fields[0] === id ? p.text : undefined,
      errorId: p ? errorId(p.fields[0]) : undefined,
    };
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const goal = goalFrom(goalA, goalB, f.goal?.label ?? "");
    const bad = problems(f, goalA, goalB)[0];
    setTries((n) => n + 1);
    toFocus.current = bad ? bad.fields[0] : null;
    // On a phone the group that holds the first wrong field opens, so the field is in view.
    if (bad) show(bad.group);
    if (!bad && "goal" in goal) save.mutate({ ...f, goal: goal.goal });
  };

  // After a try to save, the focus goes to the first wrong field. Its group is open by now.
  useEffect(() => {
    const id = toFocus.current;
    if (!id) return;
    toFocus.current = null;
    document.getElementById(fieldId(id))?.focus();
  });

  // The page is told at once: the form itself starts again when the saved values come back.
  const saved = save.isSuccess ? save.submittedAt : 0;
  const tell = useRef(onSaved);
  tell.current = onSaved;
  useEffect(() => {
    if (saved) tell.current();
  }, [saved]);

  // Leaving the page, or showing another person, drops what was typed: the person is asked
  // first. A save that is on its way is not a change that would be lost.
  const unsaved = dirty && !save.isPending;
  useEffect(() => {
    session.setUnsaved(unsaved);
    return () => session.setUnsaved(false);
  }, [unsaved]);
  useBlocker({
    // A link to another part of Settings keeps the form, so it asks nothing.
    shouldBlockFn: ({ current, next }) => current.pathname !== next.pathname && !mayLeave(),
    enableBeforeUnload: false,
  });

  const kinds = DAYS.map((_, i) => f.weekly[i] ?? "rest");
  const days = (k: SessionKind) => kinds.filter((x) => x === k).length;
  const week =
    [
      days("gym") ? `${days("gym")} gym` : "",
      days("run") ? `${days("run")} ${days("run") === 1 ? "run" : "runs"}` : "",
      days("optional-run") ? `${days("optional-run")} optional` : "",
    ]
      .filter(Boolean)
      .join(", ") || "Rest every day";

  // For a moment after a save the bar stays, to say so.
  const [fresh, setFresh] = useState(Date.now() - savedAt < SAID_MS);
  useEffect(() => {
    if (Date.now() - savedAt >= SAID_MS) return;
    setFresh(true);
    const t = window.setTimeout(() => setFresh(false), SAID_MS);
    return () => window.clearTimeout(t);
  }, [savedAt]);
  const mine = open === "targets" || open === "week" || open === "goal" || open === "you";
  return (
    <form onSubmit={submit} className={s.form} noValidate>
      {/* The targets and the week plan come first: they are what is changed most. */}
      <Group
        id="targets"
        summary={`${Number.isFinite(f.sleepNeedH) ? sleepText(f.sleepNeedH) : "no h"} sleep, ${f.bedtime} to ${f.wakeTime}, ${typed(f.stepGoal, "steps")}`}
      >
        <div className={s.sleep}>
          <SleepDial
            target={{ bed: mins(f.bedtime), wake: mins(f.wakeTime) }}
            onChange={(t) => setF((x) => ({ ...x, bedtime: clockText(t.bed), wakeTime: clockText(t.wake) }))}
            label="Your sleep window. Move the moon and the sun."
          >
            <b>{hm(windowMin)}</b>
            <small>
              {f.bedtime} to {f.wakeTime}
            </small>
          </SleepDial>
          <div>
            <Fields>
              <TextField
                label="Bedtime"
                type="time"
                value={f.bedtime}
                onChange={(e) => e.target.value && set("bedtime", e.target.value)}
              />
              <TextField
                label="Wake time"
                type="time"
                value={f.wakeTime}
                onChange={(e) => e.target.value && set("wakeTime", e.target.value)}
              />
            </Fields>
            <NumberField
              label="Sleep need"
              unit="hours"
              step={0.25}
              min={6}
              max={10}
              value={f.sleepNeedH}
              onChange={(v) => set("sleepNeedH", num(v))}
              hint="7 to 9 hours suits most adults. Every page judges a night against this."
              {...mark("sleepNeedH")}
            />
            {sleepGap && (
              <p className={s.warn} role="status">
                {sleepGap}
              </p>
            )}
          </div>
        </div>
        <Fields>
          <NumberField
            label="Steps a day"
            step={500}
            min={1000}
            max={40000}
            value={f.stepGoal}
            onChange={(v) => set("stepGoal", num(v))}
            {...mark("stepGoal")}
          />
          <NumberField
            label="Maximum heart rate, measured"
            unit="bpm"
            start={190}
            min={120}
            max={230}
            placeholder="estimated"
            value={f.hrMaxOverride}
            onChange={(v) => set("hrMaxOverride", v === "" ? null : num(v))}
            hint="Leave it empty to estimate it from your age."
            {...mark("hrMaxOverride")}
          />
        </Fields>
      </Group>
      <Group id="week" summary={week}>
        <ol className={s.week}>
          {DAYS.map((d, i) => (
            <li key={d}>
              <b>{d}</b>
              <Choice
                label={d}
                quiet
                value={f.weekly[i] ?? "rest"}
                onChange={(k) => set("weekly", { ...f.weekly, [i]: k })}
                options={KINDS.map((k) => {
                  const { name, icon: Icon } = PLAN[k];
                  return { value: k, label: name, icon: <Icon size={17} strokeWidth={2.1} aria-hidden /> };
                })}
              />
              <Switch
                label="Workday"
                checked={f.workdays.includes(i)}
                onChange={(on) =>
                  set("workdays", on ? [...f.workdays, i].sort() : f.workdays.filter((x) => x !== i))
                }
              />
            </li>
          ))}
        </ol>
        <p className={s.said}>An easy run is optional: it is never missed. Workdays set your regular week.</p>
      </Group>
      <Group
        id="goal"
        summary={
          goalA === ""
            ? "No goal weight"
            : goalB === "" || goalB === goalA
              ? `${goalA} kg`
              : `${goalA} to ${goalB} kg`
        }
      >
        <Fields>
          <NumberField
            label="Goal weight"
            unit="kg"
            step={0.5}
            start={healthyFrom(f.heightCm || 170)}
            placeholder="none"
            value={goalA}
            onChange={setGoalA}
            {...mark("goalA")}
          />
          <NumberField
            label="Up to, for a range"
            unit="kg"
            step={0.5}
            start={Number(goalA) || healthyFrom(f.heightCm || 170)}
            placeholder="same"
            value={goalB}
            onChange={setGoalB}
            {...mark("goalB")}
          />
        </Fields>
        <Fields>
          <NumberField
            label="Loss a week, from"
            unit="%"
            step={0.1}
            min={0}
            max={1}
            value={f.lossRatePct.min}
            onChange={(v) => set("lossRatePct", { ...f.lossRatePct, min: num(v) })}
            {...mark("lossMin")}
          />
          <NumberField
            label="Loss a week, up to"
            unit="%"
            step={0.1}
            min={0}
            max={1}
            value={f.lossRatePct.max}
            onChange={(v) => set("lossRatePct", { ...f.lossRatePct, max: num(v) })}
            {...mark("lossMax")}
          />
          <NumberField
            label="Planned intake a day"
            unit="kcal"
            step={50}
            start={2000}
            min={0}
            max={20000}
            placeholder="not set"
            value={f.plannedIntakeKcal}
            onChange={(v) => set("plannedIntakeKcal", v === "" ? null : num(v))}
            {...mark("plannedIntakeKcal")}
          />
        </Fields>
        <p className={s.said}>
          The loss is a share of your body weight: 0.5 to 1% a week is the usual advice. The planned intake is
          only used to estimate the energy that holds your weight.
        </p>
      </Group>
      <Group id="you" summary={`${f.name.trim() || "No name"}, ${typed(f.heightCm, "cm")}`}>
        <Fields>
          <TextField
            label="Name"
            value={f.name}
            onChange={(e) => set("name", e.target.value)}
            autoComplete="given-name"
            {...mark("name")}
          />
          {/* An account of its own opens on its one person: there is nobody to tell apart. */}
          {shared && (
            <TextField
              label="Sign-in email"
              type="email"
              value={f.email ?? ""}
              onChange={(e) => set("email", e.target.value)}
              autoComplete="email"
              inputMode="email"
            />
          )}
          <TextField
            label="Date of birth"
            type="date"
            value={f.birthDate}
            onChange={(e) => set("birthDate", e.target.value)}
            {...mark("birthDate")}
          />
          <NumberField
            label="Height"
            unit="cm"
            step={0.5}
            min={100}
            max={230}
            value={f.heightCm}
            onChange={(v) => set("heightCm", num(v))}
            {...mark("heightCm")}
          />
          <SelectField
            label="Time zone"
            options={zones(f.timeZone)}
            value={f.timeZone}
            onChange={(v) => set("timeZone", v)}
            hint="Where you live. On a trip the tracker's own clock is used."
          />
        </Fields>
        <Choice
          label="Sex, for reference ranges"
          value={f.sex}
          onChange={(v) => set("sex", v)}
          options={[
            { value: "female", label: "Female" },
            { value: "male", label: "Male" },
          ]}
        />
        <Choice
          label="BMI bands"
          value={f.bmiBands}
          onChange={(v) => set("bmiBands", v)}
          options={[
            { value: "standard", label: "Standard" },
            { value: "lower", label: "Lower" },
          ]}
          hint="Lower is for people with an Asian, Middle Eastern, Black African or African-Caribbean family background."
        />
      </Group>
      {/* One bar for the four groups of this form: it floats over the page's end, as the phone's tabs do. */}
      <div className={`${s.saveRow} glass`} hidden={wide ? !mine && !dirty : !dirty && !fresh}>
        <span
          className={s.saveText}
          data-bad={error || save.isError || undefined}
          role={error || save.isError ? "alert" : "status"}
        >
          {error ??
            (save.isError
              ? `Settings were not saved: ${save.error.message}`
              : dirty
                ? "Changes are not saved yet."
                : fresh
                  ? "Every page now uses these values."
                  : "Nothing to save.")}
        </span>
        <SaveButton busy={save.isPending} busyText="Saving" done={savedAt} disabled={!dirty}>
          Save settings
        </SaveButton>
      </div>
    </form>
  );
}
