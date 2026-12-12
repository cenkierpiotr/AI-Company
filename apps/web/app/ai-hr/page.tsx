import { ScreenPage, screenMetadata } from '../../src/operacje-ludzie/ScreenPage';
import { BigButton } from '../../src/ui/components';
import { HireWizard } from '../../src/ui/HireWizard';

export const metadata = screenMetadata('ai-hr');

export default function Page() {
  return (
    <>
      <section className="ui-page">
        <p className="muted">Zatrudnij agenta w czterech krokach. Ostatnie słowo zawsze należy do Ciebie.</p>
        <HireWizard />
        <p className="muted">Brakuje Ci rąk do pracy w biurze albo roli, której nie ma w katalogu?</p>
        <div className="hr-nav"><BigButton href="/ai-hr/maly-zespol" variant="ghost">Kogo Ci brakuje?</BigButton><BigButton href="/ai-hr/wlasna-rola" variant="ghost">Zatrudnij własną rolę</BigButton></div>
      </section>
      <details className="ui-page ah-more">
        <summary>Szczegóły i historia ról</summary>
        <ScreenPage slug="ai-hr" />
      </details>
    </>
  );
}
