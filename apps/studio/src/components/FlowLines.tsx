import { motion } from 'framer-motion';
import type { StudioEvent } from '../engine/types';

export type Channel = 'nats' | 'email' | 'sms' | 'human';
type Msg = Extract<StudioEvent, { type: 'message' }>;

export const CHANNEL_META: Record<Channel, { label: string; color: string }> = {
  nats: { label: 'NATS', color: '#38bdf8' },
  email: { label: 'E-mail', color: '#a78bfa' },
  sms: { label: 'SMS', color: '#34d399' },
  human: { label: 'Człowiek', color: '#fbbf24' },
};

export interface FlowLinesProps {
  width: number;
  height: number;
  positions: Record<string, { x: number; y: number }>;
  messages: Msg[];
  maxLines?: number;
}

const PARTICLES = 4;
const OPACITY_KEYS = [0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0];

export default function FlowLines({ width, height, positions, messages, maxLines = 8 }: FlowLinesProps) {
  // Ostatnia wiadomość dla każdej pary nadawca->odbiorca, tylko najnowsze maxLines.
  const latest = new Map<string, { m: Msg; idx: number }>();
  messages.forEach((m, idx) => latest.set(`${m.from}>${m.to}`, { m, idx }));
  const items = [...latest.values()].sort((a, b) => a.idx - b.idx).slice(-maxLines);

  return (
    <svg
      className="pointer-events-none absolute inset-0"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden
    >
      <defs>
        <filter id="flow-glow" x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="4" result="b" />
          <feMerge>
            <feMergeNode in="b" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      {items.map(({ m, idx }) => {
        const a = positions[m.from];
        const b = positions[m.to];
        if (!a || !b) return null;
        const color = CHANNEL_META[m.channel].color;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = Math.hypot(dx, dy) || 1;
        const bend = Math.min(80, len * 0.18);
        const cx = (a.x + b.x) / 2 - (dy / len) * bend;
        const cy = (a.y + b.y) / 2 + (dx / len) * bend;
        const path = `M ${a.x} ${a.y} Q ${cx} ${cy} ${b.x} ${b.y}`;
        // Punkt na krzywej Beziera dla parametru t.
        const at = (t: number) => ({
          x: (1 - t) * (1 - t) * a.x + 2 * (1 - t) * t * cx + t * t * b.x,
          y: (1 - t) * (1 - t) * a.y + 2 * (1 - t) * t * cy + t * t * b.y,
        });
        const pts = OPACITY_KEYS.map((_, i) => at(i / (OPACITY_KEYS.length - 1)));
        const xs = pts.map((p) => p.x);
        const ys = pts.map((p) => p.y);
        return (
          <g key={`${m.from}>${m.to}#${idx}`}>
            <motion.path
              d={path}
              fill="none"
              stroke={color}
              strokeWidth={3}
              strokeOpacity={0.35}
              strokeDasharray="10 10"
              initial={{ strokeDashoffset: 0 }}
              animate={{ strokeDashoffset: -40 }}
              transition={{ duration: 1.2, repeat: Infinity, ease: 'linear' }}
            />
            {Array.from({ length: PARTICLES }, (_, p) => (
              <motion.circle
                key={p}
                r={7}
                fill={color}
                filter="url(#flow-glow)"
                initial={{ cx: a.x, cy: a.y, opacity: 0 }}
                animate={{ cx: xs, cy: ys, opacity: OPACITY_KEYS }}
                transition={{
                  duration: 2.4,
                  repeat: Infinity,
                  delay: (p * 2.4) / PARTICLES,
                  ease: 'linear',
                }}
              />
            ))}
          </g>
        );
      })}
    </svg>
  );
}
