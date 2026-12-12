import type { Metadata } from 'next';
import { ScreenView } from '../../../src/finanse-sprzedaz/ScreenView';
import { screenBySlug } from '../../../src/finanse-sprzedaz/screens';
import { requireSession } from '../../../src/lib/session';

const SLUG = 'sprzedaz/rozliczenia-uslug';
export const metadata: Metadata = { title: screenBySlug(SLUG).title };

export default async function Page() {
  await requireSession('approver');
  return <ScreenView slug={SLUG} />;
}
