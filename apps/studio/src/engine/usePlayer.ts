import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { reduce } from './engine';
import type { Scenario, StudioState } from './types';

export interface PlayerOptions {
  scenarios: Scenario[];
  search?: string; // domyślnie window.location.search
}

export interface Player {
  scenario: Scenario | undefined;
  scenarios: Scenario[];
  state: StudioState | undefined;
  nowMs: number;
  playing: boolean;
  speed: number;
  finished: boolean;
  play: () => void;
  pause: () => void;
  restart: () => void;
  setSpeed: (s: number) => void;
  selectScenario: (id: string) => void;
}

/** Sterowanie przez query: ?scenario=id&autoplay=1&speed=1 (dla nagrywania Playwright). */
export function usePlayer({ scenarios, search }: PlayerOptions): Player {
  const params = useMemo(
    () => new URLSearchParams(search ?? (typeof window !== 'undefined' ? window.location.search : '')),
    [search],
  );
  const initialSpeed = Number(params.get('speed') ?? '1');
  const [scenarioId, setScenarioId] = useState<string | undefined>(
    params.get('scenario') ?? scenarios[0]?.id,
  );
  const [nowMs, setNowMs] = useState(0);
  const [playing, setPlaying] = useState(params.get('autoplay') === '1');
  const [speed, setSpeedState] = useState(Number.isFinite(initialSpeed) && initialSpeed > 0 ? initialSpeed : 1);

  const scenario = useMemo(
    () => scenarios.find((s) => s.id === scenarioId) ?? scenarios[0],
    [scenarios, scenarioId],
  );

  const speedRef = useRef(speed);
  speedRef.current = speed;

  useEffect(() => {
    if (!playing || !scenario) return;
    let raf = 0;
    let last = performance.now();
    const duration = scenario.durationMs;
    const tick = (ts: number) => {
      const dt = ts - last;
      last = ts;
      let done = false;
      setNowMs((prev) => {
        const next = prev + dt * speedRef.current;
        if (next >= duration) {
          done = true;
          return duration;
        }
        return next;
      });
      if (done) setPlaying(false);
      else raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, scenario]);

  const state = useMemo(() => (scenario ? reduce(scenario, nowMs) : undefined), [scenario, nowMs]);
  const finished = scenario ? nowMs >= scenario.durationMs : false;

  const play = useCallback(() => {
    if (scenario && nowMs >= scenario.durationMs) setNowMs(0);
    setPlaying(true);
  }, [scenario, nowMs]);
  const pause = useCallback(() => setPlaying(false), []);
  const restart = useCallback(() => {
    setNowMs(0);
    setPlaying(true);
  }, []);
  const setSpeed = useCallback((s: number) => setSpeedState(s > 0 ? s : 1), []);
  const selectScenario = useCallback((id: string) => {
    setScenarioId(id);
    setNowMs(0);
    setPlaying(false);
  }, []);

  return { scenario, scenarios, state, nowMs, playing, speed, finished, play, pause, restart, setSpeed, selectScenario };
}
