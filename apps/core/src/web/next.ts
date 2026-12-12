import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { WebHandler } from './handler.js';

interface NextServer {
  prepare(): Promise<void>;
  getRequestHandler(): WebHandler;
}
type NextFactory = (o: { dev: boolean; dir: string }) => NextServer;

// Ładuje Next dynamicznie, tylko gdy ustawiono WEB_DIR (katalog zbudowanej aplikacji apps/web).
// Next jest rozwiązywany z node_modules katalogu WEB_DIR, więc core nie zależy od Next w czasie
// kompilacji ani w obrazie bez UI.
export async function loadNextHandler(dir: string): Promise<WebHandler> {
  const requireFromWeb = createRequire(join(dir, 'package.json'));
  const next = (requireFromWeb('next') as NextFactory)({ dev: false, dir });
  await next.prepare();
  const handle = next.getRequestHandler();
  return async (req, res) => {
    await handle(req, res);
  };
}
