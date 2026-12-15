// Working spans for the agents list: how long an agent has been working, or how long its last
// stretch took. An approval prompt in the middle of work stays inside the stretch; asking before
// any work doesn't start one. No Herdr imports, so `node --test` runs it.

const KEEP_MS = 30 * 86400000;

/** "<1m", "12m", "3h", "2d". */
export function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

/** Address plus pane, so a terminal address reused by a new agent starts clean. */
export const spanKey = (agent) => `${agent.address}|${agent.pane}`;

/** The span after seeing `status` at `now`; the same object when nothing changes. */
export function track(prev, status, now) {
  const span = prev ?? { start: null, end: null };
  const open = span.start != null && span.end == null;
  if (status === "working") return open ? span : { start: now, end: null };
  if ((status === "done" || status === "idle") && open) return { start: span.start, end: now };
  return span;
}

/** "12m" while a stretch is open. Idle or done: the work behind it ("took 23m", else the session's
 *  total Claude time "Σ 53m") and how long it has sat ("idle 3h", "done 5m"). Otherwise "". */
export function timerText(span, now, { status, since, total } = {}) {
  if (span?.start != null && span.end == null) return duration(now - span.start);
  const took = span?.start != null ? `took ${duration(span.end - span.start)}` : "";
  if (status == null) return took;
  if (status !== "idle" && status !== "done") return "";
  const work = took || (total > 0 ? `Σ ${duration(total)}` : "");
  const sat = since ? `${status} ${duration(now - since)}` : "";
  return [work, sat].filter(Boolean).join(" · ");
}

/** Drops spans for agents that aren't listed and weren't seen for 30 days. */
export function prune(spans, listedKeys, now) {
  return Object.fromEntries(Object.entries(spans).filter(([k, s]) => listedKeys.has(k) || now - (s.seen ?? 0) <= KEEP_MS));
}

/** Drops spans that can't belong to the agent now in that pane: ones that started before the core
 *  did (a recovered terminal keeps its address and pane, but its agent is new), and ones whose agent
 *  left the list during this run. `coreStart` is null until known; unseen keys are kept, since the
 *  list is empty right after a start. */
export function reconcile(spans, listedKeys, seenKeys, coreStart) {
  return Object.fromEntries(Object.entries(spans).filter(([k, s]) => {
    if (coreStart != null && s.start != null && s.start < coreStart) return false;
    return listedKeys.has(k) || !seenKeys.has(k);
  }));
}
