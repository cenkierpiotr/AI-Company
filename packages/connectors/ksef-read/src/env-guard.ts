/** F-17: srodowisko nagrywania wskazuje jawna flaga KSEF_ENV (test|demo), nie regex po hoscie URL. */
export function assertKsefTestEnv(env: Record<string, string | undefined>): void {
  const v = env['KSEF_ENV'];
  if (v !== 'test' && v !== 'demo') {
    throw new Error('odmowa: ustaw KSEF_ENV=test lub KSEF_ENV=demo (jawna flaga srodowiska testowego)');
  }
}
