import { useEffect, useState } from "react";
import { CheckError, getBoard, usingMocks, type BoardFilter, type BoardItem, type BoardResponse } from "../api.ts";
import { BoardList } from "../components/BoardList.tsx";

const filters: { id: BoardFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "fails", label: "Market fails" },
  { id: "caution", label: "Caution" },
  { id: "holds", label: "Market holds" },
  { id: "rwa", label: "Tokenized stocks and assets" },
  { id: "insufficient", label: "Not verified" },
];

type State = { kind: "loading" } | { kind: "error"; message: string } | { kind: "done"; board: BoardResponse };

export function BoardPage() {
  const [filter, setFilter] = useState<BoardFilter>("all");
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let live = true;
    setState({ kind: "loading" });
    getBoard(filter, 40).then(
      (board) => live && setState({ kind: "done", board }),
      (err) => live && setState({ kind: "error", message: err instanceof CheckError ? err.message : "Could not load the board." }),
    );
    return () => {
      live = false;
    };
  }, [filter]);

  return (
    <section className="board-page" aria-labelledby="board-title">
      <div className="intro">
        <h1 id="board-title">What is moving on Solana, and can you get out?</h1>
        <p>
          The latest verdict for each token Checkify sampled in the last 48 hours, with what a $500 round trip returned when
          last checked. Open any card to check it again.
        </p>
      </div>

      <div className="board-filters" role="group" aria-label="Filter the board">
        {filters.map((f) => (
          <button
            key={f.id}
            type="button"
            className="chip"
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {usingMocks && (
        <p className="notice">This preview shows recorded example tokens only.</p>
      )}

      <div aria-live="polite">
        {state.kind === "loading" && <p className="status-line">Loading the board.</p>}
        {state.kind === "error" && <p className="error-line" role="alert">{state.message}</p>}
        {state.kind === "done" && state.board.items.length === 0 && (
          <p className="empty-state">
            {filter === "rwa"
              ? "No tokenized stocks or assets were sampled in the last 48 hours."
              : "No tokens match this filter in the last 48 hours."}
          </p>
        )}
      </div>
      {state.kind === "done" && state.board.items.length > 0 && filter === "all" && <Distribution items={state.board.items} />}
      {state.kind === "done" && state.board.items.length > 0 && <BoardList items={state.board.items} />}

      <p className="pf-attribution">
        <a href="https://www.coingecko.com/en/api" target="_blank" rel="noreferrer">Powered by CoinGecko</a>
        <span>
          Tokens come from CoinGecko trending pools, megafilter, tokenized stocks and new Solana pools, checked every 30
          minutes. Exit quotes from Jupiter.
        </span>
      </p>
    </section>
  );
}

function Distribution({ items }: { items: BoardItem[] }) {
  const count = (v: BoardItem["verdict"]) => items.filter((i) => i.verdict === v).length;
  const parts = [
    `${count("holds")} of ${items.length} sampled tokens hold`,
    count("caution") ? `${count("caution")} need caution` : null,
    count("fails") ? `${count("fails")} fail` : null,
    count("insufficient") ? `${count("insufficient")} could not be verified` : null,
  ].filter(Boolean);
  return <p className="board-dist">{parts.join(", ")}.</p>;
}