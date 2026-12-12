import { ScreenPage, screenMetadata } from '../../src/operacje-ludzie/ScreenPage';

export const metadata = screenMetadata('production');

export default function Page() {
  return <ScreenPage slug="production" />;
}
