import { apiFetch } from './client';

// Wywolania istniejacych tras core: zespoly (M2-T06) i zastepstwa (M2-T04). Tylko rola admin zapisuje.

export interface NewTeam {
  name: string;
  project_ref: string | null;
}
export interface NewMember {
  person_id: string;
  role: 'lead' | 'member';
}
export interface NewDelegation {
  from_person_id: string;
  to_person_id: string;
  scope: string;
  valid_from: string;
  valid_to: string;
  reason_code: string;
}

export const teamApi = {
  create: (b: NewTeam) => apiFetch<unknown>('/api/v1/teams', { method: 'POST', body: b }),
  addMember: (teamId: string, b: NewMember) => apiFetch<unknown>(`/api/v1/teams/${encodeURIComponent(teamId)}/members`, { method: 'POST', body: b }),
  removeMember: (teamId: string, personId: string) =>
    apiFetch<unknown>(`/api/v1/teams/${encodeURIComponent(teamId)}/members/${encodeURIComponent(personId)}`, { method: 'DELETE' }),
};

export const delegationApi = {
  create: (b: NewDelegation) => apiFetch<unknown>('/api/v1/org/delegations', { method: 'POST', body: b }),
  revoke: (id: string) => apiFetch<unknown>(`/api/v1/org/delegations/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};
