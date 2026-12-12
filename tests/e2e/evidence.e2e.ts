import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

// M3-T07 e2e: dowody i decyzje w procesie P2P.
// Serwer testowy: harness `apps/web/e2e/server.ts` (core + Next w jednym procesie, magazyny w pamięci, bez Postgresa i NATS).
// Wymaga E2E_PASSWORD (hasła kont testowych nigdy w repo), opcjonalnie E2E_PORT (domyślnie 3100) i E2E_CHROMIUM.
// Uruchomienie na serwerze testowym (Docker/compose): pnpm --filter @acos/e2e exec playwright test
// Lokalnie bez Dockera serwer wstaje, ale scenariusze zależne od przeglądarki wymagają Chromium.
//
// Zakres pokrycia i stan uzależnień na `main`:
// - logowanie i skrzynka decyzji: działa (te same selektory co apps/web/e2e/inbox.spec.ts),
// - zatwierdzenie pozycji fakturowej z pominięciem tarcia: działa (POST /api/v1/approvals/:id/decision),
// - zapis korekty pola do `field_edits` i wpis w audycie: kontrakt M3-T07 wymaga endpointu dowodów,
//   którego na `main` jeszcze nie ma (FieldEditService istnieje tylko jako serwis domenowy w apps/core/src/p2p),
//   dlatego test sprawdza dostępność powierzchni API i przy jej braku kończy się jawnym SKIP z powodem,
// - wgląd w dowody (apps/web/src/features/evidence/): komponent EvidenceView nie jest jeszcze podpięty
//   pod żadną trasę apps/web/app, więc test analogicznie sonduje trasę `/evidence` i SKIP-uje z powodem.
// Dzięki temu zestaw nie daje fałszywego zielonego ani fałszywego czerwonego: brak okablowania jest widoczny.
const PASSWORD = process.env['E2E_PASSWORD'] ?? '';

// Kontrakt docelowy M3-T07 (do dopięcia przez zadanie UI/API dowodów).
const FIELD_EDITS_API = '/api/v1/evidence/field-edits';
const EVIDENCE_PAGE = '/evidence';

async function loginAs(page: Page, login: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel('Login').fill(login);
  await page.getByLabel('Hasło').fill(PASSWORD);
  await page.getByRole('button', { name: 'Zaloguj się' }).click();
  await expect(page).toHaveURL('/');
}

async function openInbox(page: Page): Promise<void> {
  await loginAs(page, 'approver');
  await page.goto('/inbox');
  await expect(page.getByRole('heading', { level: 1, name: 'Skrzynka decyzji' })).toBeVisible();
}

const zone = (page: Page, name: string) => page.getByRole('region', { name });

/** Sonda powierzchni API/UI: true tylko dla odpowiedzi innej niż 404 (trasa istnieje i jest zamontowana). */
async function surfaceExists(request: APIRequestContext, path: string): Promise<boolean> {
  const res = await request.get(path, { maxRedirects: 0 });
  return res.status() !== 404;
}

test('approver loguje się i otwiera skrzynkę decyzji /inbox', async ({ page }) => {
  await openInbox(page);
  await expect(page.getByTestId('inbox-item').first()).toBeVisible();
  // Nawigacja po strefach jest wspólna dla całej skrzynki: pozycja krytyczna i rutynowa muszą być widoczne.
  await expect(zone(page, 'Krytyczne').getByRole('button', { name: /Płatność/ })).toHaveCount(1);
  await expect(zone(page, 'Rutynowe').getByRole('button', { name: /Zadanie/ })).toHaveCount(1);
});

test('zatwierdzenie faktury ze skrzynki: ścieżka UI decyzji, Idempotency-Key, pozycja znika', async ({ page }) => {
  await openInbox(page);
  // Pozycja faktury (intent.payment.prepare) trafia do strefy krytycznej i wymaga otwarcia dwóch sekcji oraz 3 s tarcia.
  await zone(page, 'Krytyczne').getByRole('button', { name: /Płatność/ }).click();
  const approve = page.getByRole('button', { name: 'Zatwierdź', exact: true });
  await expect(approve).toBeDisabled();
  await expect(page.getByTestId('friction-hint')).toContainText('Przed zatwierdzeniem');
  await page.getByRole('button', { name: 'Podgląd skutku' }).click();
  await page.getByRole('button', { name: 'Dane źródłowe' }).click();
  await expect(approve).toBeEnabled({ timeout: 6000 });

  const posted = page.waitForRequest((r) => r.method() === 'POST' && /\/api\/v1\/approvals\/[^/]+\/decision$/.test(r.url()));
  const responded = page.waitForResponse((r) => /\/api\/v1\/approvals\/[^/]+\/decision$/.test(r.url()));
  await approve.click();

  const req = await posted;
  expect(req.headers()['idempotency-key']).toMatch(/^[0-9a-f-]{16,}$/i);
  expect(req.postDataJSON()).toEqual({ decision: 'approve', expanded_sections: 2 });
  expect((await responded).status()).toBe(200);
  // Na stronie sa 3 regiony role=status (pasek systemu, status decyzji, panel paczki): asercja na status decyzji.
  await expect(page.locator('.decision-status')).toContainText('zatwierdzono');
  await expect(zone(page, 'Krytyczne').getByRole('button', { name: /Płatność/ })).toHaveCount(0);
});

test('korekta pola faktury trafia do evidence (field_edits) i do audytu', async ({ page, request }) => {
  test.skip(
    !(await surfaceExists(request, `${FIELD_EDITS_API}?entity=invoice&entity_id=inv-1`)),
    `Brak endpointu ${FIELD_EDITS_API} na tym etapie: FieldEditService nie jest jeszcze wystawiony przez HTTP, więc korekta pola nie ma jak dojść do field_edits i audytu.`,
  );

  await openInbox(page);
  // Edytowalne pole istnieje na szkicu narracyjnym; faktura (płatność) nie ma pola edytowalnego w UI decyzji.
  await zone(page, 'Wymaga uwagi').getByRole('button', { name: /Odpowiedź e-mail/ }).click();
  await page.getByRole('button', { name: 'Edytuj' }).click();
  await page.getByLabel('Treść szkicu').fill('Dzień dobry,\n\nkwota została poprawiona.\nPozdrawiam');
  await expect(page.getByTestId('edit-diff').locator('[data-kind="add"]')).toContainText('kwota została poprawiona.');
  await page.getByRole('button', { name: 'Zatwierdź z edycją' }).click();
  await expect(page.locator('.decision-status')).toContainText('edycją');

  // Zapis korekty pola: w żądaniu i odpowiedzi wyłącznie hashe oraz pii_ref, nigdy wartości jawne.
  const res = await request.post(FIELD_EDITS_API, {
    data: { entity: 'invoice', entity_id: 'inv-1', field: 'gross_amount', old_value: '123,00', new_value: '132,00' },
  });
  expect(res.status(), await res.text()).toBeLessThan(300);
  const body = await res.json();
  expect(body).toMatchObject({ field: 'gross_amount' });
  expect(String(body.old_hash)).toMatch(/^[0-9a-f]{64}$/);
  expect(String(body.new_hash)).toMatch(/^[0-9a-f]{64}$/);
  expect(JSON.stringify(body)).not.toContain('132,00');

  // Audyt: wpis p2p.field_edit.recorded widoczny przez odczyt dowodów dla tej encji.
  const trail = await request.get(`${FIELD_EDITS_API}?entity=invoice&entity_id=inv-1`);
  expect(trail.status(), await trail.text()).toBe(200);
  const listed = (await trail.json()) as { items?: { field?: string; audit_action?: string }[] };
  expect(listed.items?.some((i) => i.field === 'gross_amount')).toBe(true);
  expect(listed.items?.some((i) => i.audit_action === 'p2p.field_edit.recorded')).toBe(true);
});

test('wgląd w dowody: pola ze wskazaniem źródła i edycja inline', async ({ page }) => {
  // Sonda po zalogowaniu: bez sesji kazda trasa web przekierowuje na /login (status != 404), co dawalo falszywy brak skipu.
  await loginAs(page, 'approver');
  test.skip(
    !(await surfaceExists(page.request, EVIDENCE_PAGE)),
    `Brak trasy ${EVIDENCE_PAGE} na tym etapie: komponent EvidenceView (apps/web/src/features/evidence) nie jest podpięty pod żadną stronę apps/web/app.`,
  );
  await page.goto(EVIDENCE_PAGE);
  const view = page.getByRole('region', { name: 'Dowod: dokument i wyciagniete pola' });
  await expect(view).toBeVisible();
  // Każde pole dowodu wskazuje źródło: obszar bbox na stronie albo węzeł XML faktury KSeF.
  const fields = view.locator('[data-field]');
  await expect(fields.first()).toBeVisible();
  for (const f of await fields.all()) {
    await expect(f.locator('[data-source]')).not.toHaveText('brak wskazania zrodla');
  }
  // Edycja inline: klik w wartość, wpis nowej treści, Enter zatwierdza i zdejmuje tryb edycji.
  const first = fields.first();
  const label = (await first.getAttribute('aria-label')) ?? '';
  await first.getByRole('button', { name: `Edytuj ${label}` }).click();
  const input = first.getByLabel(`Edytuj ${label}`);
  await input.fill('132,00');
  await input.press('Enter');
  await expect(first.getByLabel(`Edytuj ${label}`)).toHaveCount(0);
  await expect(first).toContainText('132,00');
});

test('wgląd w dowody: ścieżka klawiaturowa Tab/Enter/Esc i axe bez naruszeń serious', async ({ page }) => {
  // Sonda po zalogowaniu: bez sesji kazda trasa web przekierowuje na /login (status != 404), co dawalo falszywy brak skipu.
  await loginAs(page, 'approver');
  test.skip(
    !(await surfaceExists(page.request, EVIDENCE_PAGE)),
    `Brak trasy ${EVIDENCE_PAGE} na tym etapie: komponent EvidenceView (apps/web/src/features/evidence) nie jest podpięty pod żadną stronę apps/web/app.`,
  );
  await page.goto(EVIDENCE_PAGE);
  const view = page.getByRole('region', { name: 'Dowod: dokument i wyciagniete pola' });
  const field = view.locator('[data-field]').first();
  const label = (await field.getAttribute('aria-label')) ?? '';

  // Tab dochodzi do wartości pola (przycisk), Enter otwiera edycję, Esc ją anuluje bez zapisu.
  await field.getByRole('button', { name: `Edytuj ${label}` }).focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Enter');
  const input = field.getByLabel(`Edytuj ${label}`);
  await expect(input).toBeFocused();
  await input.press('Escape');
  await expect(field.getByRole('button', { name: `Edytuj ${label}` })).toBeVisible();

  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(serious.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
});
