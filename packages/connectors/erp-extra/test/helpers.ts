import type { HttpRequest, HttpResponse, HttpTransport, SecretStore } from '@acos/connector-sdk';

export const secrets: SecretStore = {
  get: async (name: string) => Buffer.from(name.startsWith('odoo') ? 'TESTKEY-odoo-secret' : 'TESTKEY-optima-secret'),
};

export type Handler = (req: HttpRequest, n: number) => HttpResponse | Promise<HttpResponse>;

/** Transport skryptowany: handler dostaje zadanie i numer wywolania; zapisuje wszystkie zadania. */
export class ScriptedTransport implements HttpTransport {
  readonly calls: HttpRequest[] = [];
  constructor(private readonly h: Handler) {}
  async request(req: HttpRequest): Promise<HttpResponse> {
    this.calls.push(req);
    return this.h(req, this.calls.length);
  }
  count(path: string): number {
    return this.calls.filter((c) => c.path === path).length;
  }
}

export const json = (status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse => ({
  status,
  headers,
  body: JSON.stringify(body),
});

export const noSleep = async (): Promise<void> => undefined;
