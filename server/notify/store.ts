// Push subscriptions per person (data/push.json). Small, read and written
// whole like data/identity.json; `save` is injected.
//
// A person may have a few devices (her iPhone, the PC browser); each device
// has one subscription. At most MAX_PER_PERSON are kept, newest wins. An
// endpoint belongs to one person only: a phone re-bound with a pair code
// moves its subscription to the new owner.

import { existsSync, readFileSync } from "node:fs";
import type { PushSubscriptionJson } from "./subscription.js";

export const MAX_PER_PERSON = 5;

export interface StoredSubscription extends PushSubscriptionJson {
  addedAt: number;
}

export interface PushData {
  /** personId → subscriptions, oldest first */
  people: Record<string, StoredSubscription[]>;
}

export interface PushStoreDeps {
  now: () => number;
  save: (data: PushData) => void;
}

export function emptyPushData(): PushData {
  return { people: {} };
}

export function loadPushData(file: string): PushData {
  if (!existsSync(file)) return emptyPushData();
  const v = JSON.parse(readFileSync(file, "utf8")) as PushData;
  return typeof v?.people === "object" && v.people !== null && !Array.isArray(v.people) ? v : emptyPushData();
}

export function createPushStore(data: PushData, deps: Partial<PushStoreDeps> = {}) {
  const now = deps.now ?? Date.now;
  const save = deps.save ?? (() => {});

  /** Drop `endpoint` everywhere; true when something was removed. */
  function drop(endpoint: string, onlyPerson?: string): boolean {
    let removed = false;
    for (const [personId, subs] of Object.entries(data.people)) {
      if (onlyPerson !== undefined && personId !== onlyPerson) continue;
      const kept = subs.filter((s) => s.endpoint !== endpoint);
      if (kept.length === subs.length) continue;
      removed = true;
      if (kept.length) data.people[personId] = kept;
      else delete data.people[personId];
    }
    return removed;
  }

  return {
    data: () => data,

    list(personId: string): StoredSubscription[] {
      return [...(data.people[personId] ?? [])];
    },

    /** Add or refresh; returns how many the person now has. */
    add(personId: string, sub: PushSubscriptionJson): number {
      drop(sub.endpoint);
      const mine = data.people[personId] ?? [];
      mine.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, addedAt: now() });
      data.people[personId] = mine.slice(-MAX_PER_PERSON);
      save(data);
      return data.people[personId].length;
    },

    /** Remove one endpoint (of one person when given); saves only on change. */
    remove(endpoint: string, personId?: string): boolean {
      const removed = drop(endpoint, personId);
      if (removed) save(data);
      return removed;
    },

    /** Remove several endpoints at once (dead ones after a send); one save. */
    removeMany(endpoints: string[]): number {
      let n = 0;
      for (const e of endpoints) if (drop(e)) n++;
      if (n) save(data);
      return n;
    },
  };
}

export type PushStore = ReturnType<typeof createPushStore>;
