import { ArrowRight } from "lucide-react";
import s from "./SampleNote.module.css";

/** The page about the app, one level above the sample, at its steps to start. */
const START = "../#start";

/** On every page of the public sample: that its people are invented, and the way to one's own. */
export function SampleNote({ on = import.meta.env.MODE === "sample" }: { on?: boolean }) {
  if (!on) return null;
  return (
    <aside className={`${s.note} card`} aria-label="About this sample">
      <p>
        <b>This is a sample.</b> <span>Alex and Maya are invented.</span>
      </p>
      <a href={START}>
        Get your own
        <ArrowRight size={16} strokeWidth={2.25} aria-hidden />
      </a>
    </aside>
  );
}
