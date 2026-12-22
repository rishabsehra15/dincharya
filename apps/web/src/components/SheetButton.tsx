import { Info, Table2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Sheet } from "../phone/Sheet.tsx";
import s from "./SheetButton.module.css";

/**
 * A control that opens a sheet over the page: a method note, a chart's numbers, a form. The page
 * itself stays a picture and its numbers. Without `text` it is a small round button that is named
 * by `label`.
 */
export function SheetButton({
  label,
  title = label,
  icon,
  text,
  shown,
  wide,
  kind = "round",
  children,
}: {
  /** What the control does, for its name. */
  label: string;
  title?: string;
  icon?: ReactNode;
  text?: string;
  /** Words on the button that `label` says in full. */
  shown?: string;
  /** A sheet with room for a table. */
  wide?: boolean;
  kind?: "round" | "pill" | "main" | "proof";
  children: ReactNode | ((close: () => void) => ReactNode);
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <button
        type="button"
        className={s.button}
        data-kind={kind}
        onClick={() => setOpen(true)}
        aria-label={text ? undefined : label}
        title={text ? undefined : label}
        aria-haspopup="dialog"
      >
        {icon}
        {text ?? shown}
      </button>
      {open && (
        <Sheet title={title} onClose={close} wide={wide}>
          {typeof children === "function" ? children(close) : children}
        </Sheet>
      )}
    </>
  );
}

/** The "i" of a card: how its number is made, and from which papers. */
export function InfoButton({ label, children }: { label: string; children: ReactNode }) {
  return (
    <SheetButton label={label} icon={<Info size={18} strokeWidth={2} aria-hidden />}>
      {children}
    </SheetButton>
  );
}

/** A picture's own numbers as a table. */
export function TableButton({ title, children }: { title: string; children: ReactNode }) {
  return (
    <SheetButton
      label={`${title}: show as a table`}
      title={title}
      wide
      icon={<Table2 size={17} strokeWidth={2} aria-hidden />}
    >
      {children}
    </SheetButton>
  );
}

/** The controls of a card, at the end of its head. */
export function Actions({ children }: { children: ReactNode }) {
  return <span className={s.actions}>{children}</span>;
}
