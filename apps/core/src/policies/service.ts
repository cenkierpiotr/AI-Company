import { MgmtError, ServiceBase, oneOf, textField, uuidField, type BaseDeps, type MgmtActor } from '../mgmt-kit/index.js';
import type { PoliciesStore } from './store.js';
import { DOC_KINDS, FakeEmployeeRoster, POLICIES_AGENT_ID, POLICIES_PUBLISH_INTENT, type Acknowledgement, type EmployeeRoster, type PolicyDoc, type PolicyVersion } from './types.js';

export interface PoliciesServiceDeps extends BaseDeps {
  store: PoliciesStore;
  roster?: EmployeeRoster;
}

const CODE_RE = /^(POL|PRC)-\d{3}$/;
const REF_RE = /^[a-z0-9][a-z0-9/_.-]{0,199}$/;

/** Polityki i procedury: wersjonowanie i potwierdzenia pracownikow. Agent przygotowuje wersje i proponuje; publikacja tylko czlowiek; potwierdza tylko sam pracownik. */
export class PoliciesService extends ServiceBase {
  private readonly s: PoliciesStore;
  private readonly roster: EmployeeRoster;
  constructor(d: PoliciesServiceDeps) {
    super(d);
    this.s = d.store;
    this.roster = d.roster ?? new FakeEmployeeRoster();
  }

  /** Idempotentnie po kodzie; prefiks kodu musi odpowiadac rodzajowi. */
  async registerDocument(input: { code: string; kind: string; title: string; ownerRef: string }, actor: MgmtActor): Promise<{ doc: PolicyDoc; created: boolean }> {
    const kind = oneOf(DOC_KINDS, input.kind, 'Rodzaj dokumentu');
    if (typeof input.code !== 'string' || !CODE_RE.test(input.code)) throw new MgmtError('INVALID', 'Kod: POL-nnn lub PRC-nnn.');
    if ((kind === 'policy') !== input.code.startsWith('POL-')) throw new MgmtError('INVALID', 'Prefiks kodu nie odpowiada rodzajowi dokumentu.');
    const row: PolicyDoc = { id: this.id(), code: input.code, kind, title: textField(input.title, 'Tytul'), ownerRef: uuidField(input.ownerRef, 'Wlasciciel'), status: 'active', createdAt: this.nowIso() };
    const res = await this.s.docs.insert(row, ['code']);
    if (res.created) await this.audit(actor, 'policies.document.registered', { document_id: res.row.id, code: row.code });
    return { doc: res.row, created: res.created };
  }

  /** Wycofanie dokumentu: tylko czlowiek; nie gdy trwa wersja robocza lub zaproponowana. */
  async retireDocument(documentId: string, actor: MgmtActor): Promise<PolicyDoc> {
    this.requireHuman(actor, 'Wycofanie dokumentu');
    const d = await this.mustDoc(documentId);
    if (d.status !== 'active') throw new MgmtError('CONFLICT', 'Dokument juz wycofany.');
    const open = (await this.s.versions.list({ documentId: d.id })).some((v) => v.status === 'draft' || v.status === 'proposed');
    if (open) throw new MgmtError('CONFLICT', 'Dokument ma otwarta wersje.');
    const upd = await this.s.docs.update(d.id, { status: 'retired' }, { status: 'active' });
    if (!upd) throw new MgmtError('CONFLICT', 'Dokument zmieniony rownolegle.');
    await this.audit(actor, 'policies.document.retired', { document_id: d.id });
    return upd;
  }

  /** Nowa wersja robocza (numer = kolejny); naraz jedna otwarta; ten sam odnosnik tresci jest idempotentny. */
  async draftVersion(input: { documentId: string; contentRef: string }, actor: MgmtActor): Promise<{ version: PolicyVersion; created: boolean }> {
    const d = await this.mustDoc(input.documentId);
    if (d.status !== 'active') throw new MgmtError('CONFLICT', 'Dokument wycofany.');
    if (typeof input.contentRef !== 'string' || !REF_RE.test(input.contentRef)) throw new MgmtError('INVALID', 'Odnosnik tresci: male litery, cyfry, / _ . -');
    const all = await this.s.versions.list({ documentId: d.id });
    const open = all.find((v) => v.status === 'draft' || v.status === 'proposed');
    if (open) {
      if (open.status === 'draft' && open.contentRef === input.contentRef) return { version: open, created: false };
      throw new MgmtError('CONFLICT', 'Dokument ma juz otwarta wersje.');
    }
    const res = await this.s.versions.insert({ id: this.id(), documentId: d.id, version: all.reduce((m, v) => Math.max(m, v.version), 0) + 1, contentRef: input.contentRef, status: 'draft', publishedBy: null, publishedAt: null, createdAt: this.nowIso() }, ['documentId', 'version']);
    if (res.created) await this.audit(actor, 'policies.version.drafted', { version_id: res.row.id, document_id: d.id, version: res.row.version });
    return { version: res.row, created: res.created };
  }

  /** Propozycja opublikowania: tylko pozycja w inboxie (intent.policies.publish). */
  async proposePublication(versionId: string, actor: MgmtActor): Promise<{ intentId: string }> {
    const v = await this.mustVersion(versionId);
    if (v.status !== 'draft') throw new MgmtError('CONFLICT', 'Wersja nie jest szkicem.');
    const upd = await this.s.versions.update(v.id, { status: 'proposed' }, { status: 'draft' });
    if (!upd) throw new MgmtError('CONFLICT', 'Wersja zmieniona rownolegle.');
    const intentId = await this.propose(actor, POLICIES_AGENT_ID, POLICIES_PUBLISH_INTENT, { version_id: v.id, document_id: v.documentId, version: v.version });
    await this.audit(actor, 'policies.version.proposed', { version_id: v.id, intent_id: intentId });
    return { intentId };
  }

  /** Decyzja czlowieka: publikacja (poprzednia opublikowana staje sie zastapiona) albo zwrot do szkicu. */
  async decideVersion(versionId: string, approve: boolean, actor: MgmtActor): Promise<PolicyVersion> {
    this.requireHuman(actor, 'Publikacja wersji polityki');
    const v = await this.mustVersion(versionId);
    if (v.status !== 'proposed') throw new MgmtError('CONFLICT', 'Brak zaproponowanej wersji.');
    if (!approve) {
      const back = await this.s.versions.update(v.id, { status: 'draft' }, { status: 'proposed' });
      if (!back) throw new MgmtError('CONFLICT', 'Wersja zmieniona rownolegle.');
      await this.audit(actor, 'policies.version.returned', { version_id: v.id });
      return back;
    }
    const prev = (await this.s.versions.list({ documentId: v.documentId })).find((x) => x.status === 'published');
    if (prev) await this.s.versions.update(prev.id, { status: 'superseded' }, { status: 'published' });
    const upd = await this.s.versions.update(v.id, { status: 'published', publishedBy: actor.id, publishedAt: this.nowIso() }, { status: 'proposed' });
    if (!upd) throw new MgmtError('CONFLICT', 'Wersja zmieniona rownolegle.');
    await this.audit(actor, 'policies.version.published', { version_id: v.id, document_id: v.documentId });
    return upd;
  }

  /** Potwierdzenie zapoznania: tylko sam pracownik (czlowiek, identyfikator = pracownik), tylko opublikowanej wersji; idempotentne. */
  async acknowledge(versionId: string, employeeRef: string, actor: MgmtActor): Promise<{ ack: Acknowledgement; created: boolean }> {
    this.requireHuman(actor, 'Potwierdzenie zapoznania');
    const emp = uuidField(employeeRef, 'Pracownik');
    if (actor.id !== emp) throw new MgmtError('FORBIDDEN', 'Potwierdzic moze tylko sam pracownik.');
    const v = await this.mustVersion(versionId);
    if (v.status !== 'published') throw new MgmtError('CONFLICT', 'Wersja nie jest opublikowana.');
    const res = await this.s.acks.insert({ id: this.id(), versionId: v.id, employeeRef: emp, acknowledgedOn: this.today(), createdAt: this.nowIso() }, ['versionId', 'employeeRef']);
    if (res.created) await this.audit(actor, 'policies.version.acknowledged', { version_id: v.id });
    return { ack: res.row, created: res.created };
  }

  /** Pracownicy (z portu kadrowego), ktorzy nie potwierdzili opublikowanej wersji. */
  async pendingAcknowledgements(versionId: string): Promise<{ versionId: string; employees: string[] }> {
    const v = await this.mustVersion(versionId);
    if (v.status !== 'published') throw new MgmtError('CONFLICT', 'Wersja nie jest opublikowana.');
    const done = new Set((await this.s.acks.list({ versionId: v.id })).map((a) => a.employeeRef));
    return { versionId: v.id, employees: [...new Set(await this.roster.activeEmployees())].filter((e) => !done.has(e)).sort() };
  }

  private async mustDoc(id: string): Promise<PolicyDoc> {
    const v = await this.s.docs.get(uuidField(id, 'Dokument'));
    if (!v) throw new MgmtError('NOT_FOUND', 'Nie znaleziono dokumentu.');
    return v;
  }
  private async mustVersion(id: string): Promise<PolicyVersion> {
    const v = await this.s.versions.get(uuidField(id, 'Wersja'));
    if (!v) throw new MgmtError('NOT_FOUND', 'Nie znaleziono wersji.');
    return v;
  }
}
