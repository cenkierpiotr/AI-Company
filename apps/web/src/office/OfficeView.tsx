import type { DashboardDto } from '../dashboard/model';
import { Card } from '../ui/components';
import { OfficeEmpty, OfficeMap } from '../ui/OfficeMap';
import { officeAgents, type AgentStatus } from '../ui/model';
import type { DraftVm } from '../ui/hr-model';

export function agentStatus(a: { pending: number }): AgentStatus {
  return a.pending > 0 ? 'waiting' : 'active';
}

/** Biuro firmy: mapa czterech działów (CMO/CRO/COO/CFO) z agentami przy biurkach. Przydział do działu wynika z rodzaju ich pracy w skrzynce. */
export function OfficeView({ data, drafts }: { data: DashboardDto | undefined; drafts: DraftVm[] }) {
  const agents = officeAgents(data);
  return (
    <div className="ui-grid ui-page" data-testid="office">
      <OfficeMap agents={agents} drafts={drafts} empty={<OfficeEmpty />} />
      <Card title="Jak czytać biuro" headingId="office-help">
        <ul className="om-legend">
          <li><span className="ui-dot om-ld" data-status="active" /> pracuje</li>
          <li><span className="ui-dot om-ld" data-status="waiting" /> czeka na Twoją zgodę (liczba przy portrecie)</li>
          <li><span className="ui-avatar-ai om-lai">AI</span> każdy portret jest syntetyczny i oznaczony jako AI</li>
        </ul>
      </Card>
      <p className="sr-only" data-testid="office-lobby">Hol: agenci AI. Brak danych o agentach w tym dziale.</p>
    </div>
  );
}
