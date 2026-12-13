// Kontrola strukturalna FA(3) przed wysylka. To NIE jest pelna walidacja XSD (brak walidatora XSD w zaleznosciach);
// pelna walidacje wykonuje KSeF (status 430/450). Tu odrzucamy oczywiste bledy zanim zuzyjemy limit i sesje.
// Zrodlo: schemat_FA(3)_v1-0E.xsd, https://github.com/CIRFMF/ksef-docs (odczyt 2026-12-12), kopia w test/fixtures.

export const FA3_NAMESPACE = 'http://crd.gov.pl/wzor/2025/06/25/13775/';
/** Limit rozmiaru faktury bez zalacznika wg dokumentacji KSeF (1 MB); wiekszy plik KSeF odrzuci. */
export const FA3_MAX_BYTES = 1_000_000;

export interface Fa3Check {
  ok: boolean;
  problems: string[];
}

const REQUIRED_SECTIONS = ['Naglowek', 'Podmiot1', 'Podmiot2', 'Fa'] as const;

export function checkFa3Structure(xml: string): Fa3Check {
  const problems: string[] = [];
  if (Buffer.byteLength(xml, 'utf8') > FA3_MAX_BYTES) problems.push('faktura przekracza 1 MB');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) problems.push('DOCTYPE/ENTITY niedozwolone');
  const root = /<Faktura\b([^>]*)>/.exec(xml);
  if (root === null) {
    problems.push('brak elementu glownego Faktura');
  } else if (!root[1]?.includes(`xmlns="${FA3_NAMESPACE}"`)) {
    problems.push('zla przestrzen nazw (wymagana FA(3))');
  }
  for (const s of REQUIRED_SECTIONS) {
    if (!new RegExp(`<${s}[\\s>/]`).test(xml)) problems.push(`brak sekcji ${s}`);
  }
  if (!/kodSystemowy="FA \(3\)"/.test(xml)) problems.push('KodFormularza musi miec kodSystemowy="FA (3)"');
  if (!/<P_1>\d{4}-\d{2}-\d{2}<\/P_1>/.test(xml)) problems.push('brak daty wystawienia P_1');
  if (!/<P_2>[^<]+<\/P_2>/.test(xml)) problems.push('brak numeru faktury P_2');
  return { ok: problems.length === 0, problems };
}
