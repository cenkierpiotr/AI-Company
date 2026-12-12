import { spawn } from 'node:child_process';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { CryptoError } from './errors.js';

export interface SecretStore {
  get(name: string): Promise<Buffer>;
  set(name: string, value: Buffer): Promise<void>;
  has(name: string): Promise<boolean>;
}

function notFound(name: string): CryptoError {
  return new CryptoError(
    'SECRET_NOT_FOUND',
    `Brak sekretu o nazwie "${name}".`,
    'Utwórz sekret (np. KEK) w SecretStore przed użyciem.',
  );
}

export class InMemorySecretStore implements SecretStore {
  private readonly data = new Map<string, Buffer>();

  async get(name: string): Promise<Buffer> {
    const v = this.data.get(name);
    if (!v) throw notFound(name);
    return Buffer.from(v);
  }

  async set(name: string, value: Buffer): Promise<void> {
    this.data.set(name, Buffer.from(value));
  }

  async has(name: string): Promise<boolean> {
    return this.data.has(name);
  }
}

export interface SopsAgeOptions {
  filePath: string;
  ageRecipient: string;
  ageKeyFile: string;
  sopsBin?: string;
}

function run(bin: string, args: string[], input: string | undefined, env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d: Buffer) => (out += d.toString('utf8')));
    p.stderr.on('data', (d: Buffer) => (err += d.toString('utf8')));
    p.on('error', reject);
    p.stdin.on('error', () => undefined); // EPIPE, gdy proces kończy bez czytania stdin; wynik wyznacza kod wyjścia
    p.on('close', (code) => {
      if (code === 0) resolve(out);
      else reject(new Error(`${bin} zakończył się kodem ${code}: ${err.trim().slice(0, 300)}`));
    });
    p.stdin.end(input ?? '');
  });
}

/** Implementacja dev: plik JSON {nazwa: base64} szyfrowany SOPS + age. */
export class SopsAgeSecretStore implements SecretStore {
  private readonly bin: string;

  constructor(private readonly opts: SopsAgeOptions) {
    this.bin = opts.sopsBin ?? 'sops';
  }

  private env(): NodeJS.ProcessEnv {
    return { ...process.env, SOPS_AGE_KEY_FILE: this.opts.ageKeyFile };
  }

  private async load(): Promise<Record<string, string>> {
    try {
      await readFile(this.opts.filePath);
    } catch (e) {
      // Tylko brak pliku oznacza pusty magazyn; inny błąd (EACCES, EISDIR) nie może prowadzić do nadpisania sekretów.
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return {};
      throw e;
    }
    const out = await run(
      this.bin,
      ['decrypt', '--input-type', 'json', '--output-type', 'json', this.opts.filePath],
      undefined,
      this.env(),
    );
    return JSON.parse(out) as Record<string, string>;
  }

  async get(name: string): Promise<Buffer> {
    const data = await this.load();
    const v = data[name];
    if (v === undefined) throw notFound(name);
    return Buffer.from(v, 'base64');
  }

  async has(name: string): Promise<boolean> {
    return (await this.load())[name] !== undefined;
  }

  private queue: Promise<unknown> = Promise.resolve();

  /** Serializuje cykl odczyt-zmiana-zapis, żeby równoległe set() nie gubiły sekretów. */
  async set(name: string, value: Buffer): Promise<void> {
    const run = this.queue.then(() => this.setLocked(name, value));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async setLocked(name: string, value: Buffer): Promise<void> {
    const data = await this.load();
    data[name] = value.toString('base64');
    await mkdir(dirname(this.opts.filePath), { recursive: true });
    // sops 3.9 (Alpine) wymaga pliku wejściowego, a /dev/stdin nie działa na gnieździe z Node;
    // jawny plik tymczasowy (0600, zawsze usuwany) działa we wszystkich wersjach.
    const plain = `${this.opts.filePath}.plain.${process.pid}.tmp`;
    let enc: string;
    try {
      await writeFile(plain, JSON.stringify(data), { mode: 0o600 });
      enc = await run(
        this.bin,
        ['encrypt', '--age', this.opts.ageRecipient, '--input-type', 'json', '--output-type', 'json', '--filename-override', 'secrets.json', plain],
        undefined,
        this.env(),
      );
    } finally {
      await rm(plain, { force: true });
    }
    const tmp = `${this.opts.filePath}.tmp`;
    await writeFile(tmp, enc, { mode: 0o600 });
    await rename(tmp, this.opts.filePath);
  }
}
