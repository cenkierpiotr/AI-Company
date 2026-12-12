import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';

export interface MetricsSource {
  render(): string;
}

const safeEq = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

// I-07: GET /metrics dla Prometheusa. Wymaga tokenu Bearer (ACOS_METRICS_TOKEN); bez tokenu trasa nie jest rejestrowana.
export function registerMetricsExposition(app: FastifyInstance, token: string | undefined, sources: MetricsSource[]): boolean {
  if (!token) return false;
  app.get('/metrics', async (req, reply) => {
    const h = req.headers['authorization'];
    if (typeof h !== 'string' || !h.startsWith('Bearer ') || !safeEq(h.slice(7), token)) {
      return reply.code(401).send({ error: 'unauthorized' });
    }
    return reply.code(200).header('content-type', 'text/plain; version=0.0.4; charset=utf-8').send(sources.map((s) => s.render()).join(''));
  });
  return true;
}
