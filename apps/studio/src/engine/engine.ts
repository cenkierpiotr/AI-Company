import type { Scenario, StudioEvent, StudioState } from './types';

/**
 * Czysta, deterministyczna funkcja: stan Studio w chwili nowMs (ms od startu scenariusza).
 * Nie korzysta z Date.now ani new Date. Zdarzenia z t <= nowMs są stosowane w kolejności osi czasu.
 */
export function reduce(scenario: Scenario, nowMs: number): StudioState {
  const now = Math.max(0, Math.min(nowMs, scenario.durationMs));
  const state: StudioState = {
    now,
    agents: {},
    messages: [],
    tools: [],
    approvals: [],
    metrics: {},
  };
  for (const def of scenario.agents) {
    state.agents[def.id] = { def, status: 'idle' };
  }

  const ordered: StudioEvent[] = scenario.events
    .map((e, i) => ({ e, i }))
    .sort((a, b) => a.e.t - b.e.t || a.i - b.i)
    .map((x) => x.e);

  for (const ev of ordered) {
    if (ev.t > now) break;
    switch (ev.type) {
      case 'status': {
        const cur = state.agents[ev.agent];
        if (cur) {
          cur.status = ev.status;
          if (ev.note !== undefined) cur.note = ev.note;
          else delete cur.note;
        }
        break;
      }
      case 'message':
        state.messages.push(ev);
        break;
      case 'tool': {
        state.tools.push(ev);
        const cur = state.agents[ev.agent];
        if (cur) cur.lastTool = ev.tool;
        break;
      }
      case 'draft': {
        const rate = ev.typingMsPerChar;
        const chars = rate > 0 ? Math.floor((now - ev.t) / rate) : ev.body.length;
        const n = Math.max(0, Math.min(ev.body.length, chars));
        state.draft = { agent: ev.agent, title: ev.title, shown: ev.body.slice(0, n), full: ev.body };
        break;
      }
      case 'approval':
        state.approvals.push(ev);
        break;
      case 'metric':
        state.metrics[ev.key] = ev.value;
        break;
      case 'caption':
        state.caption = ev.text;
        break;
    }
  }
  return state;
}
