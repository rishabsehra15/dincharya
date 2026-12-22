import type { StripDay } from "@dincharya/engine";
import { useSearch } from "@tanstack/react-router";
import { useEffect } from "react";
import { useView } from "../api.ts";
import s from "./Air.module.css";

/**
 * The air behind everything: three soft lights that drift slowly and take their colour from the
 * day on screen. Calm blue and green for a day that is on, warm for an easy one, rose for a rest
 * the body asks for. It says nothing that the page does not say in words.
 */
export function Air() {
  const { date } = useSearch({ strict: false }) as { date?: string };
  const days = useView<{ days: StripDay[] }>("days").data?.days;
  const day = date ? days?.find((d) => d.date === date) : days?.at(-1);
  const mood = day?.verdict ?? "none";
  useEffect(() => {
    document.documentElement.dataset.mood = mood;
  }, [mood]);
  return <Backdrop />;
}

/** The three lights by themselves, for a screen without a day. */
export function Backdrop() {
  return (
    <div className={s.air} aria-hidden="true">
      <i />
      <i />
      <i />
    </div>
  );
}
