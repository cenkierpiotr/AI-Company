type Env = Record<string, string | undefined>;

export type NatsAuth = { token: string } | { user: string; pass: string };

/**
 * Uwierzytelnienie klienta NATS. Z NATS_USER (+ NATS_PASSWORD_FILE) uzytkownik z ACL per usluga
 * (infra/nats/nats.users.conf); bez NATS_USER dotychczasowy wspolny token z NATS_TOKEN_FILE.
 */
export function natsAuthFromEnv(env: Env, readSecret: (envName: string) => string): NatsAuth {
  const user = env['NATS_USER']?.trim();
  if (user) return { user, pass: readSecret('NATS_PASSWORD_FILE') };
  return { token: readSecret('NATS_TOKEN_FILE') };
}
