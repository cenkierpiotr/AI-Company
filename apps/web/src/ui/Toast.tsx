'use client';

import { AnimatePresence, m } from 'motion/react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { listItem } from './motion';

export type ToastTone = 'ok' | 'danger';
interface ToastItem { id: number; text: string; tone: ToastTone }
const Ctx = createContext<(text: string, tone?: ToastTone) => void>(() => undefined);
export const useToast = () => useContext(Ctx);

/** Czas widocznosci: bledy dluzej (WCAG 2.2.1), a pauza na hover i fokus. */
export const TOAST_MS: Record<ToastTone, number> = { ok: 5000, danger: 10000 };
const MAX_TOASTS = 4;

let seq = 0;
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const paused = useRef(false);
  const itemsRef = useRef<ToastItem[]>([]);
  itemsRef.current = items;

  const close = useCallback((id: number) => {
    const t = timers.current.get(id);
    if (t) clearTimeout(t);
    timers.current.delete(id);
    setItems((a) => a.filter((x) => x.id !== id));
  }, []);

  const arm = useCallback((item: ToastItem) => {
    const old = timers.current.get(item.id);
    if (old) clearTimeout(old);
    timers.current.set(item.id, setTimeout(() => close(item.id), TOAST_MS[item.tone]));
  }, [close]);

  const push = useCallback((text: string, tone: ToastTone = 'ok') => {
    const item = { id: ++seq, text, tone };
    setItems((a) => {
      const dropped = a.length >= MAX_TOASTS ? a.slice(0, a.length - MAX_TOASTS + 1) : [];
      for (const d of dropped) {
        const t = timers.current.get(d.id);
        if (t) clearTimeout(t);
        timers.current.delete(d.id);
      }
      return [...a.slice(dropped.length), item];
    });
    if (!paused.current) arm(item);
  }, [arm]);

  const pause = useCallback(() => {
    paused.current = true;
    for (const t of timers.current.values()) clearTimeout(t);
    timers.current.clear();
  }, []);
  const resume = useCallback(() => {
    paused.current = false;
    for (const i of itemsRef.current) arm(i);
  }, [arm]);

  useEffect(() => {
    const map = timers.current;
    return () => {
      for (const t of map.values()) clearTimeout(t);
    };
  }, []);

  const value = useMemo(() => push, [push]);
  const errors = items.filter((t) => t.tone === 'danger');
  const oks = items.filter((t) => t.tone === 'ok');
  const render = (t: ToastItem) => (
    <m.div key={t.id} className="ui-toast" data-tone={t.tone} {...listItem}>
      <span className="ui-toast-ico" aria-hidden="true">{t.tone === 'danger' ? '!' : '✓'}</span>
      <span className="sr-only">{t.tone === 'danger' ? 'Błąd: ' : 'Gotowe: '}</span>
      <span className="ui-toast-t">{t.text}</span>
      <button type="button" className="ui-toast-x" aria-label="Zamknij powiadomienie" onClick={() => close(t.id)}>
        <span aria-hidden="true">&times;</span>
      </button>
    </m.div>
  );
  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="ui-toasts" onMouseEnter={pause} onMouseLeave={resume} onFocus={pause} onBlur={resume}>
        <div role="status" aria-live="polite">
          <AnimatePresence>{oks.map(render)}</AnimatePresence>
        </div>
        <div role="alert">
          <AnimatePresence>{errors.map(render)}</AnimatePresence>
        </div>
      </div>
    </Ctx.Provider>
  );
}
