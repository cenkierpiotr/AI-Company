/** Opcjonalne dzwieki (WebAudio), domyslnie wylaczone; wlaczane w Ustawieniach, zapis w localStorage. */
export type SoundKind = 'decision' | 'level' | 'badge';
const KEY = 'acos-sound';

export function soundEnabled(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}

export function setSoundEnabled(on: boolean): void {
  try {
    localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    /* brak dostepu do pamieci: ignoruj */
  }
}

const TONES: Record<SoundKind, readonly number[]> = { decision: [660, 880], level: [523, 659, 784, 1047], badge: [784, 988, 1319] };

/** Gra tylko po wlaczeniu i w odpowiedzi na gest uzytkownika; kazda informacja jest nadal widoczna wizualnie. */
export function playSound(kind: SoundKind): void {
  if (!soundEnabled() || typeof window === 'undefined') return;
  try {
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    const t0 = ctx.currentTime;
    TONES[kind].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + i * 0.09);
      g.gain.exponentialRampToValueAtTime(0.08, t0 + i * 0.09 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.09 + 0.14);
      o.connect(g).connect(ctx.destination);
      o.start(t0 + i * 0.09);
      o.stop(t0 + i * 0.09 + 0.16);
    });
    setTimeout(() => void ctx.close(), 800);
  } catch {
    /* audio niedostepne */
  }
}
