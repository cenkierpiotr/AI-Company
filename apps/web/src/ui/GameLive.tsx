'use client';

import { useEffect, useState } from 'react';
import { SystemClock } from '@acos/contracts';
import { ProgressBar } from './components';
import { playSound } from './sound';
import { XP_EVENT, type XpEventDetail } from './xp-events';

const KEY = 'acos-game';
const QUEST = 5;

interface Saved { level: number; day: string; today: number; streak: number; lastDay: string }

function today(): string {
  return new SystemClock().now().toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });
}
function yesterday(): string {
  return new Date(new SystemClock().nowMs() - 86_400_000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Warsaw' });
}

export function readSaved(): Saved {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Saved> | null;
    if (raw && typeof raw.level === 'number') {
      const d = today();
      return { level: raw.level, day: raw.day === d ? d : d, today: raw.day === d ? (raw.today ?? 0) : 0, streak: raw.streak ?? 0, lastDay: raw.lastDay ?? '' };
    }
  } catch {
    /* brak dostępu do pamięci */
  }
  return { level: 0, day: today(), today: 0, streak: 0, lastDay: '' };
}
function save(s: Saved): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    /* ignoruj */
  }
}

/** Zachowanie "gry" na Pulpicie: baner awansu, dzienna misja i seria dni (liczone w tej przeglądarce). */
export function GameLive({ level, next, xp, nextXp }: { level: number; next: number | null; xp: number; nextXp: number | null }) {
  const [saved, setSaved] = useState<Saved | undefined>();
  const [up, setUp] = useState(false);
  const [bonus, setBonus] = useState(0);

  useEffect(() => {
    const s = readSaved();
    if (s.level > 0 && level > s.level) {
      setUp(true);
      playSound('level');
    }
    s.level = level;
    save(s);
    setSaved(s);
  }, [level]);

  useEffect(() => {
    const on = (e: Event) => {
      const det = (e as CustomEvent<XpEventDetail>).detail;
      if (det.reason !== 'decision') return;
      const s = readSaved();
      s.today += 1;
      if (s.lastDay !== today()) {
        s.streak = s.lastDay === yesterday() ? s.streak + 1 : 1;
        s.lastDay = today();
      }
      save(s);
      setSaved({ ...s });
      setBonus((b) => b + det.delta);
    };
    window.addEventListener(XP_EVENT, on);
    return () => window.removeEventListener(XP_EVENT, on);
  }, []);

  const done = saved?.today ?? 0;
  const shownXp = xp + bonus;
  return (
    <div className="lv-quest" data-testid="game-live">
      {up ? (
        <div className="lv-banner" role="status" data-testid="level-up">
          <strong>Poziom {level}!</strong>
          <span>Firma awansowała. Dobra robota.</span>
          <button type="button" className="ui-btn" data-variant="ghost" onClick={() => setUp(false)}>Zamknij</button>
        </div>
      ) : null}
      <p className="muted">
        {nextXp === null ? 'Najwyższy poziom osiągnięty.' : `Następny cel: poziom ${next} przy ${nextXp} XP (masz ${shownXp}).`}
      </p>
      <div>
        <strong>Misja dnia: rozstrzygnij {QUEST} decyzji</strong>
        <ProgressBar value={Math.min(done, QUEST)} max={QUEST} label={`Misja dnia: ${Math.min(done, QUEST)} z ${QUEST}`} />
        <span className="muted">{done >= QUEST ? 'Misja wykonana.' : `Zrobione: ${done} z ${QUEST}.`}</span>
      </div>
      <p className="lv-streak"><strong>Seria: {saved?.streak ?? 0} {(saved?.streak ?? 0) === 1 ? 'dzień' : 'dni'}</strong> <span className="muted">(liczona w tej przeglądarce)</span></p>
    </div>
  );
}
