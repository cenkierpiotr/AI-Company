import type { Metadata } from 'next';
import { LoginForm } from '../../src/components/LoginForm';

export const metadata: Metadata = { title: 'Logowanie' };

export default function LoginPage() {
  return (
    <section className="card">
      <h1>Logowanie</h1>
      <LoginForm />
    </section>
  );
}
