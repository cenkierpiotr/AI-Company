import { redirect } from 'next/navigation';

// R1-QS-16: skrócony adres prowadzi do ekranu zgodności.
export default function Page(): never {
  redirect('/admin/compliance');
}
