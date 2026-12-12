'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../api/client';
import type { DashboardDto } from '../dashboard/model';
import { companyXp, levelFromXp } from './model';
import { playSound } from './sound';
import { useToast } from './Toast';
import { XP_EVENT, type XpEventDetail } from './xp-events';

/** Tekst postepu: "3195 / 3200 XP" albo informacja o najwyzszym poziomie. */
export function xpText(xp: number, next: number | null): string {
  return next === null ? `${xp} XP (maks.)` : `${xp} / ${next} XP`;
}

/** Poziom firmy w pasku gornym; liczony z danych Pulpitu, odswiezany po kazdej decyzji (zdarzenie XP), przy braku dostepu nic nie pokazuje. */
export function LevelChip() {
  const [baseXp, setBaseXp] = useState<number | undefined>();
  const [bonus, setBonus] = useState(0);
  const [pop, setPop] = useState<number | undefined>();
  const toast = useToast();
  const lastLevel = useRef<number | undefined>(undefined);

  const load = useCallback(() => {
    apiFetch<DashboardDto>('/api/v1/dashboard')
      .then((d) => {
        setBaseXp(companyXp(d));
        setBonus(0);
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onXp = (ev: Event) => {
      const d = (ev as CustomEvent<XpEventDetail>).detail;
      if (d.reason === 'sync') {
        load();
        return;
      }
      setBonus((b) => b + d.delta);
      if (d.delta > 0) {
        setPop(d.delta);
        clearTimeout(timer);
        timer = setTimeout(() => setPop(undefined), 1800);
      }
    };
    window.addEventListener(XP_EVENT, onXp);
    return () => {
      window.removeEventListener(XP_EVENT, onXp);
      clearTimeout(timer);
    };
  }, [load]);

  const info = baseXp === undefined ? undefined : levelFromXp(baseXp + bonus);

  useEffect(() => {
    if (!info) return;
    if (lastLevel.current !== undefined && info.level > lastLevel.current) {
      toast(`Awans! Firma ma poziom ${info.level}.`);
      playSound('level');
    }
    lastLevel.current = info.level;
  }, [info, toast]);

  if (!info) return null;
  const label = xpText(info.xp, info.next);
  return (
    <div className="shell-top-level">
      <div className="ui-level" data-testid="level-bar">
        <span className="ui-level-n">{info.next === null ? `Poziom ${info.level} (maks.)` : `Poziom ${info.level}`}</span>
        <progress
          className="ui-progress ui-level-bar"
          value={info.percent}
          max={100}
          aria-label={`Postęp firmy do poziomu ${info.level + 1}`}
          aria-valuetext={info.next === null ? 'Najwyższy poziom' : `${label}, ${info.percent}% do poziomu ${info.level + 1}`}
        />
        <span className="ui-level-xp" data-testid="level-xp">{label}</span>
        {pop !== undefined ? <span className="ui-level-pop" aria-hidden="true">+{pop} XP</span> : null}
      </div>
    </div>
  );
}
