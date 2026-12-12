import { redirect } from 'next/navigation';

// R1-QS-16: skrócony adres prowadzi do księgi.
export default function Page(): never {
  redirect('/finanse/ksiega');
}
