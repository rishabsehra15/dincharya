/** The facts that a person's zones and reference ranges are made from: the fields, and their check. */

import { Choice, Fields, NumberField, TextField } from "../components/Field.tsx";

export interface Facts {
  name: string;
  birthDate: string;
  sex: "male" | "female";
  heightCm: number;
}

/** True from the 18th birthday on: the reference ranges are those of adults. */
export function isAdult(birthDate: string, now = new Date()): boolean {
  const [y, m, d] = birthDate.split("-").map(Number);
  if (!y || !m || !d) return false;
  return Date.UTC(y + 18, m - 1, d) <= now.getTime();
}

/** What was typed, and the first thing that is wrong with it. */
export function readFacts(f: FormData): { facts: Facts; bad: string | null } {
  const name = String(f.get("name") ?? "").trim();
  const birthDate = String(f.get("birthDate") ?? "");
  const sex = String(f.get("sex") ?? "");
  const heightCm = Number(f.get("heightCm"));
  const bad = !name
    ? "Enter a name."
    : !birthDate
      ? "Enter a date of birth."
      : !isAdult(birthDate)
        ? "Dincharya is for adults: its ranges do not hold under 18."
        : sex !== "male" && sex !== "female"
          ? "Choose a sex for the reference ranges."
          : !(heightCm >= 100 && heightCm <= 230)
            ? "Height must be between 100 and 230 cm."
            : null;
  return { facts: { name, birthDate, sex: sex as Facts["sex"], heightCm }, bad };
}

export function PersonFacts() {
  return (
    <>
      <Fields>
        <TextField label="Name" name="name" autoComplete="off" maxLength={40} required />
        <TextField label="Date of birth" type="date" name="birthDate" required />
      </Fields>
      {/* Nothing is chosen for the person: the ranges follow from it. */}
      <Choice
        label="Sex, for reference ranges"
        name="sex"
        unset
        options={[
          { value: "female", label: "Female" },
          { value: "male", label: "Male" },
        ]}
      />
      <NumberField
        label="Height"
        unit="cm"
        name="heightCm"
        step={1}
        start={170}
        min={100}
        max={230}
        required
      />
    </>
  );
}
