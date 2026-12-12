import { z } from 'zod';

/** Role kont ludzkich, od najniższej do najwyższej (viewer < approver < compliance < admin). */
export const ROLES = ['viewer', 'approver', 'compliance', 'admin'] as const;
export const RoleSchema = z.enum(ROLES);
export type Role = z.infer<typeof RoleSchema>;

/** Prawda, gdy rola `actual` jest równa lub wyższa niż `min`. */
export function roleAtLeast(actual: Role, min: Role): boolean {
  return ROLES.indexOf(actual) >= ROLES.indexOf(min);
}

/** Żądanie logowania: POST /api/v1/auth/login. */
export const LoginRequestSchema = z.strictObject({
  login: z.string().min(1).max(128),
  password: z.string().min(1).max(1024),
});
export type LoginRequest = z.infer<typeof LoginRequestSchema>;

/** Informacja o sesji zwracana przez /auth/login i /auth/me (nigdy nie zawiera tokenu sesji ani hasła). */
export const SessionInfoSchema = z.strictObject({
  account_id: z.uuid(),
  person_id: z.string().min(1),
  login: z.string().min(1),
  role: RoleSchema,
  csrf_token: z.string().min(1),
  expires_at: z.iso.datetime(),
});
export type SessionInfo = z.infer<typeof SessionInfoSchema>;
