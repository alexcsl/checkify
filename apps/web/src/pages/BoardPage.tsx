import { useCallback, useEffect, useState } from "react";
import { CheckError, getBoard, usingMocks, type BoardFilter, type BoardResponse } from "../api.ts";
import { BoardList, collapseClones } from "../components/BoardList.tsx";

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

/** The API caps a board request at 100 checks; same-name copies are grouped on the client. */
const LIMIT = 100;
const PAGE = 40;
const loadingSlots = (): Slots =>
  Object.fromEntries(filters.map((f) => [f.id, { kind: "loading" }])) as Slots;

function errorText(err: unknown): string {
  return err instanceof CheckError && err.kind === "network" ? "Can't connect. Check your internet." : "The board didn't load.";
}

export function BoardPage() {
  const [filter, setFilter] = useState<BoardFilter>("all");
  const [slots, setSlots] = useState<Slots>(loadingSlots);
  const [attempt, setAttempt] = useState(0);
  const [visible, setVisible] = useState(PAGE);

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
                className="pg-tab"
                aria-pressed={filter === f.id}
                onClick={() => {
                  setFilter(f.id);
                  setVisible(PAGE);
                }}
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
        <BoardResults board={slot.board} visible={visible} onMore={() => setVisible((v) => v + PAGE)} />
      )}

      <p className="pg-source">Sampled every 30 minutes from CoinGecko pools. Quotes: Jupiter.</p>
    </section>
  );
}

function BoardResults({ board, visible, onMore }: { board: BoardResponse; visible: number; onMore: () => void }) {
  const groups = collapseClones(board.items).length;
  const shown = Math.min(visible, groups);
  const unlisted = board.total - board.items.length;
  return (
    <>
      <BoardList items={board.items} limit={visible} />
      <div className="pg-more">
        <span>
          Showing {shown} of {groups} {groups === 1 ? "token" : "tokens"}
          {groups < board.items.length ? ", same-name copies grouped" : ""}.
          {unlisted > 0 ? ` ${unlisted} more ${unlisted === 1 ? "check is" : "checks are"} not listed.` : ""}
        </span>
        {shown < groups && (
          <button type="button" className="pg-text-btn" onClick={onMore}>Show more</button>
        )}
      </div>
    </>
  );
}
