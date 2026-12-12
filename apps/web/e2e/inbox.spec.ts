import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// Wymaga serwera e2e (core + Next, magazyny w pamięci) z kontem approver i pozycjami testowymi (seed w e2e/server.ts).
// Magazyn jest wspólny dla pliku: testy tylko do odczytu idą pierwsze, testy zmieniające stan (decyzje) na końcu,
// każdy na INNEJ pozycji.
const PASSWORD = process.env['E2E_PASSWORD'] ?? '';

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
const EMAIL_BODY = 'Do: anna@example.com\nTemat: Re: Oferta\n\nDzień dobry,\n\ndziękuję za ofertę.\nPozdrawiam';

test('viewer nie ma dostępu do inboxu (przekierowanie na pulpit)', async ({ page }) => {
  await loginAs(page, 'viewer');
  await page.goto('/inbox');
  await expect(page).toHaveURL('/');
});

test('trzy strefy; pozycja untrusted nigdy w rutynowej', async ({ page }) => {
  await openInbox(page);
  await expect(zone(page, 'Krytyczne').getByRole('button', { name: /płatności/ })).toHaveCount(1);
  await expect(zone(page, 'Wymaga uwagi').getByRole('button', { name: /Odpowiedź na e-mail/ })).toHaveCount(1);
  await expect(zone(page, 'Rutynowe').getByRole('button', { name: /Nowe zadanie/ })).toHaveCount(1);
  // zadanie z taint=untrusted (bez requires_content_preview) jest w strefie uwagi, nie w rutynowej
  await expect(zone(page, 'Wymaga uwagi').getByRole('button', { name: /Nowe zadanie/ })).toHaveCount(1);
  await expect(zone(page, 'Rutynowe').getByText('niezaufane', { exact: false })).toHaveCount(0);
  // znacznik taint pochodzi ze szkicu (pobieranego po wybraniu pozycji), nie z listy
  await zone(page, 'Wymaga uwagi').getByRole('button', { name: /Nowe zadanie/ }).click();
  await expect(zone(page, 'Wymaga uwagi').getByText('niezaufane', { exact: false })).toHaveCount(1);
  await expect(zone(page, 'Rutynowe').getByText('niezaufane', { exact: false })).toHaveCount(0);
});

test('WYSIWYA: szkic dokładnie taki, jaki zobaczy odbiorca', async ({ page }) => {
  await openInbox(page);
  await zone(page, 'Wymaga uwagi').getByRole('button', { name: /Odpowiedź na e-mail/ }).click();
  await expect(page.getByTestId('draft-body')).toHaveText(EMAIL_BODY, { useInnerText: true });
  expect(await page.getByTestId('draft-body').evaluate((el) => (el as HTMLElement).textContent)).toBe(EMAIL_BODY);
});

test('podgląd skutku: odbiorcy, dane, zasięg (deterministycznie z intencji)', async ({ page }) => {
  await openInbox(page);
  await zone(page, 'Krytyczne').getByRole('button', { name: /płatności/ }).click();
  // strefa krytyczna: podglad skutku jest za tarciem (sekcja do otwarcia)
  await page.getByRole('button', { name: 'Podgląd skutku' }).click();
  const fx = page.getByTestId('effect-preview');
  await expect(fx).toContainText('ACME Sp. z o.o.');
  await expect(fx).toContainText('Kwota: 1250.50 PLN');
  await expect(fx).toContainText('Nieodwracalne');
  await expect(fx.getByText('Zasięg skutku')).toBeVisible();
});

test('klawiatura: Alt+j/Alt+k przesuwają zaznaczenie, a pozycje mają stan aria-current', async ({ page }) => {
  await openInbox(page);
  await expect(page.getByTestId('inbox-item').first()).toBeVisible();
  await page.keyboard.press('Alt+j');
  const first = page.locator('[data-testid="inbox-item"][aria-current="true"]');
  await expect(first).toHaveCount(1);
  const t1 = await first.innerText();
  await page.keyboard.press('Alt+j');
  await expect(first).toHaveCount(1);
  expect(await first.innerText()).not.toBe(t1);
  await page.keyboard.press('Alt+k');
  await expect(first).toHaveText(t1, { useInnerText: true });
});

test('WCAG 2.1 AA (axe) inbox z otwartym szkicem', async ({ page }) => {
  await openInbox(page);
  await zone(page, 'Wymaga uwagi').getByRole('button', { name: /Odpowiedź na e-mail/ }).click();
  await expect(page.getByTestId('draft-body')).toBeVisible();
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(r.violations).toEqual([]);
});

test('edycja inline zapisana jako decyzja edit (diff przed/po, Idempotency-Key)', async ({ page }) => {
  await openInbox(page);
  await zone(page, 'Wymaga uwagi').getByRole('button', { name: /Odpowiedź na e-mail/ }).click();
  const posted = page.waitForRequest((r) => r.method() === 'POST' && /\/api\/v1\/approvals\/[^/]+\/decision$/.test(r.url()));
  await page.getByRole('button', { name: 'Edytuj' }).click();
  await page.getByLabel('Treść szkicu').fill('Dzień dobry,\n\nchętnie porozmawiamy.\nPozdrawiam');
  const diff = page.getByTestId('edit-diff');
  await expect(diff.locator('[data-kind="del"]')).toContainText('dziękuję za ofertę.');
  await expect(diff.locator('[data-kind="add"]')).toContainText('chętnie porozmawiamy.');
  await page.getByRole('button', { name: 'Zatwierdź z edycją' }).click();
  const req = await posted;
  expect(req.headers()['idempotency-key']).toMatch(/^[0-9a-f-]{16,}$/i);
  const body = req.postDataJSON() as { decision: string; edited_payload: { body: string; subject: string } };
  expect(body.decision).toBe('edit');
  expect(body.edited_payload.body).toBe('Dzień dobry,\n\nchętnie porozmawiamy.\nPozdrawiam');
  expect(body.edited_payload.subject).toBe('Re: Oferta');
  await expect(page.locator('.decision-status')).toContainText('edycją');
  await expect(page.getByTestId('decision-time')).toContainText(/\d+,\d s|min/);
});

test('zatwierdzenie skrótem Alt+a: Idempotency-Key, pozycja znika z listy, czas decyzji', async ({ page }) => {
  await openInbox(page);
  await zone(page, 'Rutynowe').getByRole('button', { name: /Nowe zadanie/ }).click();
  const posted = page.waitForRequest((r) => r.method() === 'POST' && /\/api\/v1\/approvals\/[^/]+\/decision$/.test(r.url()));
  const resp = page.waitForResponse((r) => /\/api\/v1\/approvals\/[^/]+\/decision$/.test(r.url()));
  await page.keyboard.press('Alt+a');
  const req = await posted;
  expect(req.headers()['idempotency-key']).toMatch(/^[0-9a-f-]{16,}$/i);
  expect(req.postDataJSON()).toEqual({ decision: 'approve' });
  expect((await resp).status()).toBe(200);
  await expect(zone(page, 'Rutynowe').getByRole('button', { name: /Nowe zadanie/ })).toHaveCount(0);
  await expect(page.getByTestId('decision-time')).toBeVisible();
});

test('strefa krytyczna: zatwierdzenie blokowane do otwarcia 2 sekcji i 3 s, potem zapis z expanded_sections', async ({ page }) => {
  await openInbox(page);
  await zone(page, 'Krytyczne').getByRole('button', { name: /płatności/ }).click();
  const approve = page.getByRole('button', { name: /^Zatwierdź/ });
  await expect(approve).toBeDisabled();
  await expect(page.getByTestId('friction-hint')).toContainText('Przed zatwierdzeniem');
  await page.getByRole('button', { name: 'Podgląd skutku' }).click();
  await page.getByRole('button', { name: 'Dane źródłowe' }).click();
  await expect(approve).toBeEnabled({ timeout: 6000 });
  const posted = page.waitForRequest((r) => r.method() === 'POST' && /\/api\/v1\/approvals\/[^/]+\/decision$/.test(r.url()));
  await approve.click();
  expect((await posted).postDataJSON()).toEqual({ decision: 'approve', expanded_sections: 2 });
});
