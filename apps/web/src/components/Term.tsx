import { useId, useState } from "react";

/** A label with a tap-to-open plain explanation, readable on touch screens and by keyboard. */
export function Term({ label, text }: { label: string; text: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className={`term${open ? " is-open" : ""}`}>
      <span className="term-label">
        {label}
        <button type="button" className="term-btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen((o) => !o)}>
          <span aria-hidden="true">?</span>
          <span className="sr-only">What is {label.toLowerCase()}?</span>
        </button>
      </span>
      <span id={id} className="term-text" hidden={!open}>{text}</span>
    </span>
  );
}
