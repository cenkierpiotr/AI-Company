import type { Connector, ConnectorMode } from '@acos/connector-sdk';
import type { ErpWritePort, PartnerInput, SalesDocumentInput, WriteResult } from './types.js';

/** Atrapa w pamieci: te same gwarancje idempotencji co realne klienty, bez sieci. */
export class FakeErpWriteConnector implements Connector, ErpWritePort {
  readonly name = 'erp-fake-write';
  readonly direction = 'out' as const;
  readonly mode: ConnectorMode = 'draft';
  readonly partners = new Map<string, PartnerInput>();
  readonly documents = new Map<string, SalesDocumentInput & { kind: 'order' | 'invoice' }>();

  async upsertPartner(input: PartnerInput): Promise<WriteResult> {
    const had = this.partners.has(input.code);
    this.partners.set(input.code, input);
    return { status: had ? 'deduplicated' : 'created', externalId: input.code };
  }

  private put(kind: 'order' | 'invoice', d: SalesDocumentInput): WriteResult {
    const k = `${kind}:${d.idempotencyKey}`;
    if (this.documents.has(k)) return { status: 'deduplicated', externalId: k };
    this.documents.set(k, { ...d, kind });
    return { status: 'created', externalId: k };
  }

  async createSalesOrder(input: SalesDocumentInput): Promise<WriteResult> {
    return this.put('order', input);
  }

  async createSalesInvoiceDraft(input: SalesDocumentInput): Promise<WriteResult> {
    return this.put('invoice', input);
  }
}
