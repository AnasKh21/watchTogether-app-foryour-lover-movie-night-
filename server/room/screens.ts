// Which of a person's screens (open connections) are hidden.
// Someone counts as "hidden" (app switched, screen locked) only when EVERY
// screen they have open is hidden: a forgotten PC tab in the background must
// not pause the film while she watches on her phone.

export interface Screens {
  open(person: string, conn: string): void;
  /** Mark one screen hidden; true when all of this person's screens are now hidden. */
  hide(person: string, conn: string): boolean;
  /** The screen is visible again (it beat or came back). */
  show(person: string, conn: string): void;
  /** This screen is open and not hidden (so its pongs count as "still here"). */
  visible(person: string, conn: string): boolean;
  /** The screen closed; true when screens remain and all of them are hidden. */
  close(person: string, conn: string): boolean;
}

export function createScreens(): Screens {
  const byPerson = new Map<string, Map<string, boolean>>(); // conn → hidden?
  const of = (person: string) => {
    let m = byPerson.get(person);
    if (!m) byPerson.set(person, (m = new Map()));
    return m;
  };
  const allHidden = (m: Map<string, boolean>) => m.size > 0 && [...m.values()].every(Boolean);
  return {
    open(person, conn) {
      of(person).set(conn, false);
    },
    hide(person, conn) {
      const m = of(person);
      if (!m.has(conn)) return false;
      m.set(conn, true);
      return allHidden(m);
    },
    show(person, conn) {
      const m = of(person);
      if (m.has(conn)) m.set(conn, false);
    },
    visible(person, conn) {
      return of(person).get(conn) === false;
    },
    close(person, conn) {
      const m = of(person);
      const had = m.delete(conn);
      return had && allHidden(m);
    },
  };
}
