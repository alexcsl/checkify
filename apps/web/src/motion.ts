const REVEAL = [
  "main > section",
  ".hero-aside",
  ".diff-copy > *",
  ".slider-card",
  ".board-card",
  ".exit",
  ".history",
  ".insider",
  ".signals",
  ".wallets",
  ".buy",
  ".pf-summary",
  ".pf-table",
  ".bench-page > *",
  ".prose-page > *",
  ".compare-side",
  ".share-full",
].join(",");

const SPOT = ".receipt, .slider-card, .board-link, .ticket, .exit, .history, .insider, .pick-item, .compare-side, .buy, .share-panel";

export function installMotion() {
  const root = document.documentElement;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return;
  root.classList.add("motion");

  const seen = new WeakSet<Element>();
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        e.target.classList.add("is-in");
        io.unobserve(e.target);
      }
    },
    { rootMargin: "0px 0px -8% 0px" },
  );

  const scan = () => {
    let i = 0;
    document.querySelectorAll(REVEAL).forEach((el) => {
      if (seen.has(el)) return;
      seen.add(el);
      el.setAttribute("data-reveal", "");
      (el as HTMLElement).style.setProperty("--stagger", `${Math.min(i++, 6) * 60}ms`);
      io.observe(el);
    });
  };
  scan();
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });

  document.addEventListener(
    "pointermove",
    (e) => {
      const el = (e.target as Element | null)?.closest?.(SPOT) as HTMLElement | null;
      if (!el) return;
      const r = el.getBoundingClientRect();
      el.style.setProperty("--mx", `${e.clientX - r.left}px`);
      el.style.setProperty("--my", `${e.clientY - r.top}px`);
    },
    { passive: true },
  );
}
