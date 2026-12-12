// Czyste pomocnicze funkcje widoku paczki zatwierdzen (M2-T08): kontrakt GET/POST /api/v1/inbox/batch*.
export interface BatchItemDto {
  approval_id: string;
  amount_minor: number;
  vendor: string;
}
export interface BatchExceptionDto {
  approval_id: string;
  reason: string;
}
export interface BatchProposalDto {
  rule: { id: string; intent_type: string; max_amount_minor: number; whitelist: string[] } | null | undefined;
  batch: BatchItemDto[];
  exceptions: BatchExceptionDto[];
}

export function formatAmount(minor: number): string {
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(Math.trunc(minor));
  const zl = Math.floor(abs / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${sign}${zl},${String(abs % 100).padStart(2, '0')} zł`;
}

export function batchTotalMinor(items: readonly BatchItemDto[]): number {
  return items.reduce((s, i) => s + i.amount_minor, 0);
}

/** URL propozycji paczki dla typu; typ jest kodowany, by nie wstrzyknac parametrow. */
export function proposeUrl(intentType: string): string {
  return `/api/v1/inbox/batch?intent_type=${encodeURIComponent(intentType)}`;
}

/** Ciało zatwierdzenia: tylko id z propozycji, bez odznaczonych (serwer i tak ocenia reguly ponownie). */
export function buildBatchApproveBody(
  intentType: string,
  items: readonly BatchItemDto[],
  excluded: ReadonlySet<string>,
): { intent_type: string; approval_ids: string[] } {
  return { intent_type: intentType, approval_ids: items.filter((i) => !excluded.has(i.approval_id)).map((i) => i.approval_id) };
}

export function batchSummary(p: BatchProposalDto, excluded: ReadonlySet<string>): string {
  if (!p.rule) return 'Brak reguły paczki dla tego typu. Admin musi ją utworzyć.';
  if (p.batch.length === 0) return `Brak pozycji w paczce (wyjątki: ${p.exceptions.length}).`;
  const sel = p.batch.filter((i) => !excluded.has(i.approval_id));
  return `Paczka: ${sel.length} z ${p.batch.length}, razem ${formatAmount(batchTotalMinor(sel))}; wyjątki do ręcznej decyzji: ${p.exceptions.length}.`;
}
