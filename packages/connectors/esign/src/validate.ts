import { ConnectorApiError } from '@acos/connector-sdk';
import { createError } from '@acos/contracts';
import { DECISION_REF, MAX_DOC_BYTES, type EnvelopeRequest } from './types.js';

export function reject(code: 'VALIDATION_FAILED' | 'FORBIDDEN', message: string, cid: string): never {
  throw new ConnectorApiError(createError({ code, message, correlation_id: cid }));
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateRequest(req: EnvelopeRequest, execute: boolean, cid: string): void {
  if (req.idempotencyKey.length < 8) reject('VALIDATION_FAILED', 'esign: klucz idempotencji zbyt krotki', cid);
  if (req.docs.length === 0) reject('VALIDATION_FAILED', 'esign: brak dokumentow', cid);
  if (req.docs.some((d) => d.bytes.length === 0 || d.bytes.length > MAX_DOC_BYTES)) reject('VALIDATION_FAILED', 'esign: rozmiar dokumentu poza zakresem', cid);
  if (req.signers.length === 0 || req.signers.some((s) => !EMAIL.test(s.email))) reject('VALIDATION_FAILED', 'esign: brak lub niepoprawny podpisujacy', cid);
  if (execute) {
    if (!req.decisionRef || !DECISION_REF.test(req.decisionRef)) reject('FORBIDDEN', 'esign: brak poprawnego decisionRef', cid);
    if (req.approval?.zone !== 'critical' || !req.approval.approvedBy) reject('FORBIDDEN', 'esign: wymagana akceptacja czlowieka (strefa critical)', cid);
  }
}
