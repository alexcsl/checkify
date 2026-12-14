import { useEffect, useRef, useState } from "react";
import { Mark } from "./components/Mark.tsx";
import { Backdrop } from "./components/Backdrop.tsx";
import { CheckPage } from "./pages/CheckPage.tsx";
import { ComparePage } from "./pages/ComparePage.tsx";
import { BenchmarkPage } from "./pages/BenchmarkPage.tsx";
import { BoardPage } from "./pages/BoardPage.tsx";
import { StatsStrip } from "./components/StatsStrip.tsx";
import { HowPage } from "./pages/HowPage.tsx";
import { PortfolioPage } from "./pages/PortfolioPage.tsx";
import { SafetyPage } from "./pages/SafetyPage.tsx";

type Route = "check" | "compare" | "board" | "portfolio" | "benchmark" | "how" | "safety" | "notfound";
type Theme = "light" | "dark";

function readRoute(): Route {
  const path = window.location.hash.replace(/^#/, "").split("?")[0] ?? "";
  if (path === "/benchmark") return "benchmark";
  if (path === "/how") return "how";
  if (path === "/safety") return "safety";
  if (path === "/portfolio") return "portfolio";
  if (path === "/board") return "board";
  if (path === "/compare") return "compare";
  if (path === "" || path === "/" || !path.startsWith("/")) return "check";
  return "notfound";
}

function readTheme(): Theme {
  try {
    const saved = localStorage.getItem("checkify-theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {}
  return "dark";
}

type NavItem = { route: Route; href: string; label: string; wide?: boolean };

const nav: NavItem[] = [
  { route: "check", href: "#/", label: "Check" },
  { route: "board", href: "#/board", label: "Board" },
  { route: "portfolio", href: "#/portfolio", label: "Portfolio", wide: true },
  { route: "benchmark", href: "#/benchmark", label: "Track record", wide: true },
];

const more: NavItem[] = [
  ...nav.filter((n) => n.wide),
  { route: "how", href: "#/how", label: "How it works" },
  { route: "compare", href: "#/compare", label: "Compare" },
  { route: "safety", href: "#/safety", label: "Safety" },
];

function MoreMenu({ route }: { route: Route }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLLIElement>(null);
  const current = more.some((m) => m.route === route && !m.wide);
  const currentNarrow = more.some((m) => m.route === route);

  useEffect(() => setOpen(false), [route]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      ref.current?.querySelector("button")?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <li ref={ref} className="nav-more">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="nav-more-list"
        className={`${current ? "is-current" : ""}${currentNarrow ? " is-current-narrow" : ""}`.trim() || undefined}
        onClick={() => setOpen((o) => !o)}
      >
        More
        <svg viewBox="0 0 12 12" width="10" height="10" aria-hidden="true">
          <path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      <ul id="nav-more-list" className="nav-more-list" hidden={!open}>
        {more.map((m) => (
          <li key={m.route} className={m.wide ? "nav-narrow" : undefined}>
            <a href={m.href} aria-current={route === m.route ? "page" : undefined} onClick={() => setOpen(false)}>{m.label}</a>
          </li>
        ))}
      </ul>
    </li>
  );
}

function NotFound() {
  return (
    <section className="not-found" aria-labelledby="not-found-title">
      <Mark size={96} hatched />
      <h1 id="not-found-title">No exit here.</h1>
      <p className="not-found-lede">That page doesn't exist.</p>
      <p className="not-found-links">
        <a className="primary" href="#/">Check a token</a>
        <a className="secondary" href="#/board">See the board</a>
      </p>
    </section>
  );
}

export function App() {
  const [route, setRoute] = useState<Route>(readRoute);
  const [theme, setTheme] = useState<Theme>(readTheme);

  useEffect(() => {
    const onHash = () => {
      if (window.location.hash && !window.location.hash.startsWith("#/")) return;
      setRoute(readRoute());
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  function toggleTheme() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try {
      localStorage.setItem("checkify-theme", next);
    } catch {}
  }

  useEffect(() => {
    const titles: Record<Route, string> = { check: "Checkify: see what you get back before you buy", compare: "Compare - Checkify", board: "Board - Checkify", portfolio: "Portfolio - Checkify", how: "How it works - Checkify", benchmark: "Track record - Checkify", safety: "Safety and fees - Checkify", notfound: "Page not found - Checkify" };
    document.title = titles[route];
    window.scrollTo(0, 0);
  }, [route]);

  return (
    <div className="app">
      {theme === "dark" && (route === "check" || route === "notfound") && <Backdrop />}
      <a className="skip" href="#main">Skip to content</a>
      <header className="masthead">
        <div className="masthead-inner">
          <a className="brand" href="#/" aria-label="Checkify home">
            <Mark size={28} />
            <span className="wordmark">Checkify</span>
          </a>
          <nav aria-label="Main">
            <ul>
              {nav.map((n) => (
                <li key={n.route} className={n.wide ? "nav-wide" : undefined}>
                  <a href={n.href} aria-current={route === n.route ? "page" : undefined}>{n.label}</a>
                </li>
              ))}
              <MoreMenu route={route} />
            </ul>
          </nav>
          <button
            type="button"
            className="theme-toggle"
            onClick={toggleTheme}
            aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          >
            <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
              <circle cx="10" cy="10" r="7" fill="none" stroke="currentColor" strokeWidth="1.6" />
              <path d="M10 3a7 7 0 0 1 0 14z" fill="currentColor" />
            </svg>
          </button>
        </div>
      </header>

      <div className="shell">
        <main id="main" tabIndex={-1}>
          {route === "check" && <CheckPage />}
          {route === "compare" && <ComparePage />}
          {route === "board" && <BoardPage />}
          {route === "portfolio" && <PortfolioPage />}
          {route === "how" && <HowPage />}
          {route === "benchmark" && <BenchmarkPage />}
          {route === "safety" && <SafetyPage />}
          {route === "notfound" && <NotFound />}
        </main>

        <footer className="footer">
          {route === "board" && <StatsStrip />}
          <nav className="footer-links" aria-label="More">
            <a href="#/safety">Safety and fees</a>
            <a href="#/how">How it works</a>
            <a href="#/benchmark">Track record</a>
            <a href="https://t.me/Checkify_SOL_Bot" target="_blank" rel="noreferrer">Telegram bot</a>
            <a href="https://github.com/alexcsl/checkify" target="_blank" rel="noreferrer">Source code</a>
          </nav>
          <p className="attribution">
            <a href="https://www.coingecko.com" target="_blank" rel="noreferrer">
              <img src="/coingecko.svg" width="14" height="14" alt="" />
              Data provided by CoinGecko
            </a>
            <span>Quotes from Jupiter. Token data from Solana RPC.</span>
          </p>
          <p className="fine">A snapshot of market conditions, not financial advice or a price forecast.</p>
        </footer>
      </div>
    </div>
  );
}
