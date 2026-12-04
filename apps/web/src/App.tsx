import { useEffect, useState } from "react";
import { Mark } from "./components/Mark.tsx";
import { CheckPage } from "./pages/CheckPage.tsx";
import { ComparePage } from "./pages/ComparePage.tsx";
import { BenchmarkPage } from "./pages/BenchmarkPage.tsx";
import { BoardPage } from "./pages/BoardPage.tsx";
import { StatsStrip } from "./components/StatsStrip.tsx";
import { HowPage } from "./pages/HowPage.tsx";
import { PortfolioPage } from "./pages/PortfolioPage.tsx";
import { SafetyPage } from "./pages/SafetyPage.tsx";

type Route = "check" | "compare" | "board" | "portfolio" | "benchmark" | "how" | "safety";
type Theme = "light" | "dark";

function readRoute(): Route {
  const path = window.location.hash.replace(/^#/, "").split("?")[0];
  if (path === "/benchmark") return "benchmark";
  if (path === "/how") return "how";
  if (path === "/safety") return "safety";
  if (path === "/portfolio") return "portfolio";
  if (path === "/board") return "board";
  if (path === "/compare") return "compare";
  return "check";
}

function readTheme(): Theme {
  try {
    const saved = localStorage.getItem("checkify-theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {}
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

const nav: { route: Route; href: string; label: string }[] = [
  { route: "check", href: "#/", label: "Check" },
  { route: "compare", href: "#/compare", label: "Compare" },
  { route: "board", href: "#/board", label: "Board" },
  { route: "portfolio", href: "#/portfolio", label: "Portfolio" },
  { route: "how", href: "#/how", label: "How it works" },
  { route: "benchmark", href: "#/benchmark", label: "Benchmark" },
];

export function App() {
  const [route, setRoute] = useState<Route>(readRoute);
  const [theme, setTheme] = useState<Theme>(readTheme);

  useEffect(() => {
    const onHash = () => setRoute(readRoute());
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
    const titles: Record<Route, string> = { check: "Checkify", compare: "Compare - Checkify", board: "Board - Checkify", portfolio: "Portfolio - Checkify", how: "How it works - Checkify", benchmark: "Benchmark - Checkify", safety: "Safety and fees - Checkify" };
    document.title = titles[route];
  }, [route]);

  return (
    <div className="shell">
      <a className="skip" href="#main">Skip to content</a>
      <header className="masthead">
        <a className="brand" href="#/" aria-label="Checkify home">
          <Mark size={28} />
          <span className="wordmark">Checkify</span>
        </a>
        <nav aria-label="Main">
          <ul>
            {nav.map((n) => (
              <li key={n.route}>
                <a href={n.href} aria-current={route === n.route ? "page" : undefined}>{n.label}</a>
              </li>
            ))}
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
      </header>

      <main id="main" tabIndex={-1}>
        {route === "check" && <CheckPage />}
        {route === "compare" && <ComparePage />}
        {route === "board" && <BoardPage />}
        {route === "portfolio" && <PortfolioPage />}
        {route === "how" && <HowPage />}
        {route === "benchmark" && <BenchmarkPage />}
        {route === "safety" && <SafetyPage />}
      </main>

      <footer className="footer">
        {route !== "benchmark" && <StatsStrip />}
        <nav className="footer-links" aria-label="More">
          <a href="#/safety">Safety and fees</a>
          <a href="#/how">How it works</a>
          <a href="https://t.me/Checkify_SOL_Bot" target="_blank" rel="noreferrer">Telegram bot</a>
          <a href="https://github.com/alexcsl/checkify" target="_blank" rel="noreferrer">Source code</a>
        </nav>
        <p className="attribution">
          <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Powered by CoinGecko</a>
          <span>Data provided by CoinGecko. Exit quotes from Jupiter. Mint data from Solana RPC.</span>
        </p>
        <p className="fine">
          Checkify describes market conditions at one moment. It is not financial advice and does not tell you whether a token
          will go up or down.
        </p>
      </footer>
    </div>
  );
}
