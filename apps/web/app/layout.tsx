import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { LogoutButton } from '../src/components/LogoutButton';
import { PwaRegister } from '../src/pwa/PwaRegister';
import { SystemBar } from '../src/system/SystemBar';
import { visibleNav } from '../src/nav';
import { currentSession } from '../src/lib/current-session';
import { MotionProvider } from '../src/ui/motion';
import { ToastProvider } from '../src/ui/Toast';
import { LevelChip } from '../src/ui/LevelChip';
import { ShellNav } from '../src/ui/Shell';
import { PRIMARY } from '../src/ui/primary';
import './globals.css';
import './ui-v2.css';
import './ui-v2-modules.css';
import './ui-v2-hr.css';
import './ui-v2-inbox.css';
import './ui-v2-b.css';

export const metadata: Metadata = {
  title: { default: 'AI Company OS', template: '%s | AI Company OS' },
  applicationName: 'AI Company OS',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const result = await currentSession();
  const session = result.kind === 'ok' ? result.session : undefined;
  const offline = result.kind === 'error';
  const nav = session ? visibleNav(session.role) : [];
  const primary = PRIMARY.filter((p) => nav.some((n) => n.href === p.href)).map((p) => p.href);
  const more = nav.filter((n) => !primary.includes(n.href));
  return (
    <html lang="pl">
      <body data-ui="v2">
        <a className="skip-link" href="#tresc">
          Przejdź do treści
        </a>
        <MotionProvider>
          <ToastProvider>
            <PwaRegister />
            <div className={session ? "shell" : "shell shell-anon"}>
              {session ? <ShellNav primary={primary} more={more} login={session.login} logout={<LogoutButton />} /> : null}
              <div className="shell-main">
                <div className="shell-top">
                  {session ? <SystemBar isAdmin={session.role === 'admin'} /> : null}
                  {session ? <LevelChip /> : null}
                </div>
                {offline ? (
                  <div className="offline-banner" role="alert" data-testid="offline-banner">
                    Brak połączenia z serwerem. Odśwież stronę za chwilę. <a href="">Odśwież</a>
                  </div>
                ) : null}
                <main id="tresc" tabIndex={-1}>
                  {children}
                </main>
              </div>
            </div>
          </ToastProvider>
        </MotionProvider>
      </body>
    </html>
  );
}
