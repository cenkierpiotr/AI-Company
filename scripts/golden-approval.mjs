// D-04: generuje dane zatwierdzenia zestawu złotych reguł (hash) z katalogu; data z SystemClock (wymaga `pnpm -r build`).
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GOLDEN_RULES_APPROVALS, GOLDEN_RULES_CATALOG, SystemClock, buildGoldenRulesApproval, verifyGoldenRulesApproval } from '../packages/contracts/dist/index.js';

const target = fileURLToPath(new URL('../packages/contracts/src/golden-rules-approvals.ts', import.meta.url));
const mode = process.argv[2];
const rules = GOLDEN_RULES_CATALOG.rules;
const today = new SystemClock().now().toISOString().slice(0, 10);
const approval = buildGoldenRulesApproval(rules, {
  approver: 'claude-sonnet-5-5', approvedAt: process.env.GOLDEN_APPROVED_AT ?? today, catalogVersion: GOLDEN_RULES_CATALOG.catalogVersion,
  nextReviewDue: '2027-03-01',
  scope: {
    departments: [...new Set(rules.map((r) => r.department))],
    ruleIds: rules.map((r) => r.id),
    artifacts: ['docs/adr/0013-org-identity-channels.md', 'docs/reports/golden-rules-matrix.md', 'packages/contracts/src/golden-rules-catalog.ts'],
  },
  basis: [
    'Spójność wewnętrzna: id, dział, właściciel, wyzwalacz, pułap autonomii i kontrola nie są sprzeczne.',
    'Zasada ostrożności: akcje finansowe, wdrożenia i zmiany reguł zawsze z zatwierdzeniem człowieka, pułap autonomii 1.',
    'Dane osobowe i zgody: minimalizacja, retencja, zgoda i wypisy zgodnie z ogólnymi zasadami RODO, bez wiążącej wykładni.',
    'Agent AI nie udziela porad prawnych ani księgowych; obszary regulowane mają zastrzeżenie i przegląd kwartalny.',
  ],
  disclaimer: 'To zatwierdzenie nie jest doradztwem prawnym ani księgowym; wykonał je model AI wg ustalonych zasad na decyzję właściciela zamiast prawnika. Wymaga rewizji kwartalnej.',
});
if (mode === 'gen') {
  const body = `import { GoldenRulesApprovalSchema, type GoldenRulesApproval } from './golden-rules-approval.js';\n\n// GENEROWANE przez \`node scripts/golden-approval.mjs gen\` (D-04). Zmiana reguł wymaga nowego zatwierdzenia i ponownego generowania.\nexport const GOLDEN_RULES_APPROVALS: readonly GoldenRulesApproval[] = [\n  GoldenRulesApprovalSchema.parse(${JSON.stringify(approval, null, 2)}),\n];\n`;
  writeFileSync(target, body);
  console.log('golden-approval: zapisano', target);
} else if (mode === 'check') {
  const stored = GOLDEN_RULES_APPROVALS[0];
  const v = verifyGoldenRulesApproval(rules, stored);
  if (!v.ok) { console.error('golden-approval: zestaw reguł zmieniony bez nowego zatwierdzenia:\n' + v.issues.join('\n')); process.exit(1); }
  console.log('golden-approval: OK');
} else { console.error('użycie: golden-approval.mjs gen|check'); process.exit(2); }
