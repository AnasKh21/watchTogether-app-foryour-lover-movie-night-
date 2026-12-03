import { describe, expect, it } from "vitest";
import { DEFAULT_ROWS, newLastCloud, take, variantRows, winningMove, type LastCloudState } from "../../server/games/lastcloud.js";
import type { MoveResult } from "../../server/games/result.js";
import { seededRng } from "../../server/games/rng.js";

const A = "anas";
const B = "jinane";

function ok(r: MoveResult<LastCloudState>): LastCloudState {
  if (!r.ok) throw new Error(`${r.code}: ${r.detail}`);
  return r.state;
}

describe("last cloud (misère Nim)", () => {
  it("starts with rows 1, 3, 5, 7 and the chosen first player", () => {
    const s = newLastCloud([A, B], B);
    expect(s.rows).toEqual([1, 3, 5, 7]);
    expect(s.turn).toBe(B);
    expect(s.first).toBe(B);
    expect(DEFAULT_ROWS).toEqual([1, 3, 5, 7]);
  });

  it("players alternate; a move takes from one row", () => {
    let s = newLastCloud([A, B], A);
    s = ok(take(s, A, 3, 4));
    expect(s.rows).toEqual([1, 3, 5, 3]);
    expect(s.turn).toBe(B);
    s = ok(take(s, B, 0, 1));
    expect(s.rows).toEqual([0, 3, 5, 3]);
    expect(s.turn).toBe(A);
    expect(s.moves).toEqual([{ by: A, row: 3, count: 4 }, { by: B, row: 0, count: 1 }]);
  });

  it("refuses the wrong turn, a stranger, bad rows and bad counts", () => {
    const s = newLastCloud([A, B], A);
    expect(take(s, B, 0, 1)).toMatchObject({ ok: false, code: "WRONG_TURN" });
    expect(take(s, "x", 0, 1)).toMatchObject({ ok: false, code: "NOT_A_PLAYER" });
    for (const [row, count] of [[4, 1], [-1, 1], [1.5, 1], ["1", 1], [1, 0], [1, -2], [1, 4], [1, 1.5], [1, "2"]] as const) {
      expect(take(s, A, row, count), `${row}/${count}`).toMatchObject({ ok: false, code: "BAD_MOVE" });
    }
    const emptied = ok(take(s, A, 0, 1));
    const back = ok(take(emptied, B, 1, 1));
    expect(take(back, A, 0, 1)).toMatchObject({ ok: false, code: "BAD_MOVE", detail: "That row is empty." });
  });

  it("whoever takes the last cloud loses", () => {
    let s = newLastCloud([A, B], A);
    s = ok(take(s, A, 0, 1));
    s = ok(take(s, B, 1, 3));
    s = ok(take(s, A, 2, 5));
    expect(s.phase).toBe("playing");
    s = ok(take(s, B, 3, 7));
    expect(s.phase).toBe("over");
    expect(s.loser).toBe(B);
    expect(s.winner).toBe(A);
    expect(take(s, A, 0, 1)).toMatchObject({ ok: false, code: "WRONG_PHASE" });
  });

  it("the theory agrees: 1-3-5-7 is lost for the first player; the winning move exists otherwise", () => {
    expect(winningMove([1, 3, 5, 7])).toBeNull();
    expect(winningMove([1, 1, 1])).toBeNull();
    expect(winningMove([1, 1])).toEqual({ row: 0, count: 1 });
    expect(winningMove([0, 0, 4])).toEqual({ row: 2, count: 3 }); // leave one: they take the last
    expect(winningMove([1, 0, 4])).toEqual({ row: 2, count: 4 }); // leave one 1
    expect(winningMove([2, 3])).toEqual({ row: 1, count: 1 });
  });

  it("perfect play from a lost position still loses for the first player", () => {
    // B always plays the theory's winning reply; A plays anything legal
    let s = newLastCloud([A, B], A);
    while (s.phase === "playing") {
      if (s.turn === A) {
        const row = s.rows.findIndex((r) => r > 0);
        s = ok(take(s, A, row, 1));
      } else {
        const m = winningMove(s.rows);
        expect(m, `B should have a winning reply at ${s.rows}`).not.toBeNull();
        s = ok(take(s, B, m!.row, m!.count));
      }
    }
    expect(s.winner).toBe(B);
  });

  it("seeded variant rows: 4 rows, 1..7, at least 10 clouds, reproducible", () => {
    const rows = variantRows(seededRng(9));
    expect(rows).toEqual(variantRows(seededRng(9)));
    expect(rows).toHaveLength(4);
    expect(rows.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(10);
    const s = newLastCloud([A, B], A, rows);
    expect(s.rows).toEqual(rows);
  });

  it("refuses a first player who isn't playing, and empty boards", () => {
    expect(() => newLastCloud([A, B], "x")).toThrow();
    expect(() => newLastCloud([A, B], A, [0, 0])).toThrow();
  });
});
