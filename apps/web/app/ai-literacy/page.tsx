import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { CORE_INTERNAL_URL, requireSession } from '../../src/lib/session';
import { ProgressBar } from '../../src/ui/components';
import { PageHeader } from '../../src/ui/ModuleFrame';
import { AiLiteracyForm } from '../../src/components/AiLiteracyForm';
import type { AiLiteracyRecord } from '@acos/contracts';

export const metadata: Metadata = { title: 'Szkolenie AI literacy' };

// Moduły szkolenia AI literacy (art. 4 AI Act): lista zgodna z CHECK w migracji 0017.
const MODULES = [
  {
    id: 'ai-act-basics',
    label: 'Podstawy AI Act',
    description: 'Co reguluje ustawa o AI, kogo dotyczy i jakie obowiązki nakłada na naszą instancję.',
  },
  {
    id: 'ai-risk-classes',
    label: 'Klasy ryzyka systemów AI',
    description: 'Kategorie ryzyka (minimalne, ograniczone, wysokie), przykłady i konsekwencje praktyczne.',
  },
  {
    id: 'ai-tools-practice',
    label: 'Praktyka narzędzi AI',
    description: 'Jak bezpiecznie korzystać z narzędzi AI w pracy: dane, poufność, kiedy pytać o zgodę.',
  },
] as const;

// Widok osobisty: rekordy ukończeń z API core (cookie sesji przekazane do pętli zwrotnej).
async function fetchMyRecords(cookieHeader: string): Promise<AiLiteracyRecord[]> {
  const res = await fetch(`${CORE_INTERNAL_URL}/api/v1/ai-literacy/records`, {
    headers: { cookie: cookieHeader },
    cache: 'no-store',
  });
  if (!res.ok) return [];
  const body = (await res.json()) as { records?: AiLiteracyRecord[] };
  return body.records ?? [];
}

export default async function AiLiteracyPage() {
  await requireSession('viewer');
  const jar = await cookies();
  const cookieHeader = jar
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  const records = await fetchMyRecords(cookieHeader);
  const done = new Set(records.map((r) => r.module));

  return (
    <section className="card mf-page">
      <PageHeader
        slug="ai-literacy"
        title="Szkolenie AI literacy"
        description="Obowiązek zapewnienia odpowiedniego poziomu wiedzy o systemach AI wynika z art. 4 AI Act. Oznacz ukończone moduły; zapis jest osobisty i nie podlega ocenie."
      />
      <ProgressBar value={done.size} max={MODULES.length} label={`Ukończone moduły: ${done.size} z ${MODULES.length}`} />
      <ul className="mf-list">
        {MODULES.map((m) => (
          <AiLiteracyForm
            key={m.id}
            moduleId={m.id}
            label={done.has(m.id) ? `${m.label} (ukończony)` : m.label}
            description={m.description}
          />
        ))}
      </ul>
      <p>
        Ukończone moduły: {done.size} z {MODULES.length}.
      </p>
    </section>
  );
}
