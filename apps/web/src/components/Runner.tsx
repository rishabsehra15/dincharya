import type { LucideProps } from "lucide-react";

/** A runner, drawn as the other icons are: a round stroke on a 24-unit grid. */
export function Runner({ size = 24, strokeWidth = 2, ...rest }: LucideProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...rest}
      aria-hidden="true"
    >
      <circle cx="15" cy="4" r="1.9" />
      <path d="M7 11l3.3-2.8L14 9.3 11.3 14.3 15 17.2 14 22" />
      <path d="M14 9.3l2.3 3H20" />
      <path d="M11.3 14.3L9.5 18.3H4.8" />
    </svg>
  );
}
