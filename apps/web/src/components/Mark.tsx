const C = 2 * Math.PI * 10;

export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg className="mark" viewBox="0 0 32 32" width={size} height={size} aria-hidden="true">
      <g transform="rotate(-90 16 16)" fill="none" strokeWidth="3.4">
        <circle cx="16" cy="16" r="10" stroke="currentColor" strokeDasharray={`${C * 0.8} ${C * 0.2}`} />
        <circle
          cx="16"
          cy="16"
          r="10"
          className="mark-gap"
          strokeDasharray={`${C * 0.09} ${C * 0.91}`}
          strokeDashoffset={-C * 0.855}
        />
      </g>
    </svg>
  );
}
