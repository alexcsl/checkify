import type { Status } from "@checkify/core";

export function StatusGlyph({ status }: { status: Status }) {
  return (
    <svg className={`glyph glyph-${status}`} viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
      {status === "pass" && <path d="M3 8.5 6.5 12 13 4.5" fill="none" stroke="currentColor" strokeWidth="2" />}
      {status === "caution" && <path d="M8 2.5 14 13.5H2Z" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />}
      {status === "fail" && <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" strokeWidth="2" />}
      {status === "insufficient" && <circle cx="8" cy="8" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeDasharray="2.6 2" />}
    </svg>
  );
}
