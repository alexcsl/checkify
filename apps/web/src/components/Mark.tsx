const C = 2 * Math.PI * 10;

/** The ring with its missing slice. `hatched` draws the slice as the haircut stripe, for large sizes. */
export function Mark({ size = 28, hatched = false }: { size?: number; hatched?: boolean }) {
  return (
    <svg className={`mark${hatched ? " is-hatched" : ""}`} viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
      {hatched && (
        <defs>
          <pattern id="mark-hatch" width="1.6" height="1.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="0.8" height="1.6" className="mark-hatch-line" />
          </pattern>
        </defs>
      )}
      <g transform="rotate(-90 16 16)" fill="none" strokeWidth="3.4">
        <circle cx="16" cy="16" r="10" stroke="currentColor" strokeDasharray={`${C * 0.8} ${C * 0.2}`} />
        <circle
          cx="16"
          cy="16"
          r="10"
          className="mark-gap"
          stroke={hatched ? "url(#mark-hatch)" : undefined}
          strokeDasharray={hatched ? `${C * 0.17} ${C * 0.83}` : `${C * 0.09} ${C * 0.91}`}
          strokeDashoffset={hatched ? -C * 0.815 : -C * 0.855}
        />
      </g>
    </svg>
  );
}
