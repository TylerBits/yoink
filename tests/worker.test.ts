import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COMMANDS } from '../worker/commands.ts';
import { safeEqual, verifyDiscordRequest } from '../worker/verify.ts';

const hex = (b: ArrayBuffer) => Buffer.from(b).toString('hex');

test('Ed25519 interaction signatures verify, and tampering fails', async () => {
  const keys = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as unknown as { publicKey: any; privateKey: any };
  const publicKey = hex(await crypto.subtle.exportKey('raw', keys.publicKey));
  const body = JSON.stringify({ type: 1 });
  const ts = '1700000000';
  const sig = hex(await crypto.subtle.sign('Ed25519', keys.privateKey, new TextEncoder().encode(ts + body)));
  const req = (b: string, s = sig) =>
    new Request('https://x/interactions', { method: 'POST', body: b, headers: { 'x-signature-ed25519': s, 'x-signature-timestamp': ts } });

  assert.equal(await verifyDiscordRequest(req(body), publicKey), body);
  assert.equal(await verifyDiscordRequest(req(body.replace('1', '2')), publicKey), null);
  assert.equal(await verifyDiscordRequest(req(body, '00'.repeat(64)), publicKey), null);
});

test('safeEqual', () => {
  assert.ok(safeEqual('abc', 'abc'));
  assert.ok(!safeEqual('abc', 'abd'));
  assert.ok(!safeEqual('', ''));
});

test('commands: install contexts, no Administrator, setup needs Manage Server', () => {
  const byName: Record<string, any> = Object.fromEntries(COMMANDS.map((c) => [c.name, c]));
  for (const name of ['deal', 'drops', 'patch']) assert.deepEqual(byName[name].integration_types, [0, 1], name);
  assert.deepEqual(byName.setup.integration_types, [0]);
  assert.equal(byName.setup.default_member_permissions, '32');
  for (const c of COMMANDS) {
    assert.match(c.name, /^[a-z-]{1,32}$/);
    assert.ok(c.description.length <= 100, c.name);
  }
});
