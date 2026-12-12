import postgres from 'postgres';

export function createClient(url: string | undefined = process.env.DATABASE_URL): postgres.Sql {
  if (!url) throw new Error('Brak DATABASE_URL');
  return postgres(url, { max: 5, onnotice: () => {} });
}
