import { useCallback, useEffect, useState } from "react";
import { CheckError, getBoard, usingMocks, type BoardFilter, type BoardResponse } from "../api.ts";
import { BoardList } from "../components/BoardList.tsx";

const filters: { id: BoardFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "fails", label: "Market fails" },
  { id: "caution", label: "Caution" },
  { id: "holds", label: "Market holds" },
  { id: "rwa", label: "Stocks and assets" },
  { id: "insufficient", label: "Not verified" },
];

type Slot = { kind: "loading" } | { kind: "error"; message: string } | { kind: "done"; board: BoardResponse };
type Slots = Record<BoardFilter, Slot>;

const LIMIT = 40;
const loadingSlots = (): Slots =>
  Object.fromEntries(filters.map((f) => [f.id, { kind: "loading" }])) as Slots;

function errorText(err: unknown): string {
  return err instanceof CheckError && err.kind === "network" ? "Can't connect. Check your internet." : "The board didn't load.";
}

export function BoardPage() {
  const [filter, setFilter] = useState<BoardFilter>("all");
  const [slots, setSlots] = useState<Slots>(loadingSlots);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    setSlots(loadingSlots());
    for (const f of filters) {
      getBoard(f.id, LIMIT).then(
        (board) => live && setSlots((s) => ({ ...s, [f.id]: { kind: "done", board } })),
        (err) => live && setSlots((s) => ({ ...s, [f.id]: { kind: "error", message: errorText(err) } })),
      );
    }
    return () => {
      live = false;
    };
  }, [attempt]);

  const retry = useCallback(() => setAttempt((a) => a + 1), []);
  const slot = slots[filter];
  const all = slots.all;

  return (
    <section className="pg board-page" aria-labelledby="board-title">
      <header className="pg-head">
        <h1 id="board-title">Can you get out?</h1>
        <p>Solana tokens from the last 48 hours, each tested with a $500 buy and sell.</p>
      </header>

      <div className="pg-tabs-wrap">
        <div className="pg-tabs" role="group" aria-label="Filter the board">
          {filters.map((f) => {
            const s = slots[f.id];
            const count = s.kind === "done" ? s.board.total : null;
            return (
              <button
                key={f.id}
                type="button"
                className={`pg-tab${f.id === "all" ? "" : ` tone-${f.id}`}`}
                aria-pressed={filter === f.id}
                onClick={() => setFilter(f.id)}
              >
                <span>{f.label}</span>
                <span className="pg-tab-count">{count === null ? "" : count}</span>
              </button>
            );
          })}
        </div>
      </div>

      {usingMocks && <p className="notice">This preview shows recorded example tokens only.</p>}

      {all.kind === "done" && all.board.total > 0 && filter === "all" && (
        <p className="pg-note">Most tokens here are new or small pools, which rarely pass every check.</p>
      )}

      <div aria-live="polite" aria-busy={slot.kind === "loading"}>
        {slot.kind === "loading" && (
          <ul className="board-list pg-skeleton-list" aria-label="Loading the board">
            {Array.from({ length: 6 }, (_, i) => (
              <li key={i} className="skeleton pg-skeleton-card" />
            ))}
          </ul>
        )}
        {slot.kind === "error" && (
          <p className="pg-state is-error" role="alert">
            {slot.message}
            <button type="button" className="pg-text-btn" onClick={retry}>Retry</button>
          </p>
        )}
        {slot.kind === "done" && slot.board.items.length === 0 && (
          <p className="pg-state">
            {filter === "rwa" ? "No stocks or assets in the last 48 hours." : "None in the last 48 hours."}
            <button type="button" className="pg-text-btn" onClick={() => setFilter("all")}>Show all</button>
          </p>
        )}
      </div>
      {slot.kind === "done" && slot.board.items.length > 0 && (
        <>
          <BoardList items={slot.board.items} />
          {slot.board.total > slot.board.items.length && (
            <p className="pg-note pg-note-end">
              Showing {slot.board.items.length} of {slot.board.total}.
            </p>
          )}
        </>
      )}

      <p className="pg-source">Sampled every 30 minutes from CoinGecko pools. Quotes: Jupiter.</p>
    </section>
  );
}
