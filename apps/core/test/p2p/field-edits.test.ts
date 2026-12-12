import { describe, expect, it } from 'vitest';
import {
  FieldEditError,
  FieldEditService,
  InMemoryFieldEditStore,
  hashFieldValue,
  type InboxChangeMarker,
} from '../../src/p2p/field-edits.js';
import { RecordingAudit } from './helpers.js';

const ACTOR = '11111111-1111-4111-8111-111111111111';

function setup() {
  const store = new InMemoryFieldEditStore();
  const audit = new RecordingAudit();
  const changed: string[] = [];
  const inbox: InboxChangeMarker = {
    async markChanged(e, id, f) {
      changed.push(`${e}:${id}:${f}`);
    },
  };
  return { store, audit, changed, svc: new FieldEditService({ store, audit, inbox }) };
}

const input = { entity: 'invoice', entityId: 'inv-1', field: 'gross_amount', oldValue: '123,00', newValue: '132,00', actorId: ACTOR };

describe('FieldEditService', () => {
  it('zapisuje tylko hashe, nigdy wartosci jawne, oraz pii_ref', async () => {
    const { svc, store, audit } = setup();
    const rec = await svc.recordEdit({ ...input, piiRef: 'pii:abc' });
    expect(rec.oldHash).toBe(hashFieldValue('123,00'));
    expect(rec.newHash).toBe(hashFieldValue('132,00'));
    expect(rec.piiRef).toBe('pii:abc');
    const dump = JSON.stringify([store.records, audit.entries]);
    expect(dump).not.toContain('123,00');
    expect(dump).not.toContain('132,00');
    expect(audit.entries[0]?.action).toBe('p2p.field_edit.recorded');
  });

  it('po edycji pozycja wraca do inboxu jako zmieniona', async () => {
    const { svc, changed } = setup();
    await svc.recordEdit(input);
    expect(changed).toEqual(['invoice:inv-1:gross_amount']);
  });

  it('edycja bez zmiany wartosci jest odrzucona', async () => {
    const { svc, changed } = setup();
    await expect(svc.recordEdit({ ...input, newValue: input.oldValue })).rejects.toBeInstanceOf(FieldEditError);
    expect(changed).toEqual([]);
  });

  it('nazwa pola musi byc techniczna', async () => {
    const { svc } = setup();
    await expect(svc.recordEdit({ ...input, field: 'Kwota brutto' })).rejects.toMatchObject({ code: 'name_invalid' });
  });
});
