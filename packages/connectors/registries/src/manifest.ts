export const API_VERSION_KRS = 'OdpisAktualny (otwarte API KRS, 2026-12)';
export const API_VERSION_CEIDG = 'v3';
export const API_VERSION_EDORECZENIA = 'niepotwierdzona (brak publicznej specyfikacji, szkielet)';

export const connectorManifest = {
  key: 'registries',
  direction: 'both' as const,
  flag: 'ACOS_REGISTRIES_ENABLED',
  modes: ['read', 'draft'] as ('read' | 'draft' | 'execute')[],
  processes: ['company-profile'] as string[],
  apiVersion: `krs=${API_VERSION_KRS}; ceidg=${API_VERSION_CEIDG}; e-doreczenia=${API_VERSION_EDORECZENIA}`,
  docs: 'docs/connectors/registries.md',
};
