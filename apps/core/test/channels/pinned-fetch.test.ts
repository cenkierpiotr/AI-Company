import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pinnedNodeFetch } from '../../src/channels/telephony/security.js';

describe('pinnedNodeFetch', () => {
  const srv = createServer((_req, res) => res.end('{"ok":true}'));
  let port = 0;
  beforeAll(async () => {
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
    port = (srv.address() as AddressInfo).port;
  });
  afterAll(() => new Promise<void>((r) => srv.close(() => r())));

  it('laczy sie z przypietym adresem mimo nazwy hosta (lookup all:true, Node >= 20)', async () => {
    const res = await pinnedNodeFetch(new URL(`http://pinned.invalid:${port}/`), { method: 'GET' }, '127.0.0.1');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });
});
