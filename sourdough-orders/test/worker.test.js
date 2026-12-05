import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { after, before, test } from 'node:test';
import { Miniflare } from 'miniflare';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

const origin = 'http://localhost';
const issuer = 'https://mock-bakery.cloudflareaccess.com';
const market = '2099-06-06';
const nextMarket = '2099-06-13';
const contacts = { name: 'Mock Baker Customer', email: 'customer@example.test', phone: '', notes: '' };
let mf;
let db;
let token;
let privateKey;
let emailFails = false;
const deliveries = [];
let report;
let testDirectory;

const sql = (statement, ...args) => db.prepare(statement).bind(...args);
const fetch = (path, options = {}) => mf.dispatchFetch(origin + path, options);
const admin = (data, assertion = token) => fetch('/admin', {
  method: 'POST', redirect: 'manual',
  headers: { 'Cf-Access-Jwt-Assertion': assertion, Origin: origin },
  body: new URLSearchParams(data)
});
const item = (flavor, qty = 1, price = 1000) => ({ flavor, price, qty });
const order = (items, data = {}) => ({
  id: crypto.randomUUID(), ...contacts, items, market, ...data
});
const checkout = (data, requestOrigin = origin) => fetch('/api/order', {
  method: 'POST', headers: { Origin: requestOrigin, 'Content-Type': 'application/json' },
  body: JSON.stringify(data)
});

function assertion(email, audience = 'test-audience', expires = '5m') {
  return new SignJWT({ email }).setProtectedHeader({ alg: 'RS256', kid: 'test' })
    .setIssuer(issuer).setAudience(audience).setIssuedAt().setExpirationTime(expires).sign(privateKey);
}

before(async () => {
  const pair = await generateKeyPair('RS256');
  privateKey = pair.privateKey;
  const publicJwk = { ...await exportJWK(pair.publicKey), kid: 'test', alg: 'RS256' };
  token = await assertion('staff@example.test');
  mf = new Miniflare({
    unsafeTriggerHandlers: true,
    modules: true,
    scriptPath: './dist/worker.js',
    compatibilityDate: '2026-07-30',
    d1Databases: { DB: 'test-db' },
    bindings: {
      ACCESS_TEAM_URL: issuer, ACCESS_AUD: 'test-audience', ADMIN_EMAILS: 'staff@example.test',
      VENMO_USERNAME: 'mock-bakery', RESEND_API_KEY: 'mock', FROM_EMAIL: 'bakery@example.test',
      ADMIN_NOTIFY_EMAIL: 'staff@example.test'
    },
    serviceBindings: { ASSETS: () => new Response(null, { status: 404 }) },
    outboundService: async request => {
      if (request.url === issuer + '/cdn-cgi/access/certs') return Response.json({ keys: [publicJwk] });
      if (request.url === 'https://api.resend.com/emails') {
        deliveries.push({ key: request.headers.get('idempotency-key'), body: await request.json() });
        return new Response(null, { status: emailFails ? 503 : 200 });
      }
      return new Response(null, { status: 404 });
    }
  });
  db = await mf.getD1Database('DB');
  for (const filename of ['0001_ordering.sql', '0002_archive_verification.sql']) {
    await db.exec((await readFile('migrations/' + filename, 'utf8')).trim().replace(/\n(?!(?:CREATE|$))/g, ' '));
  }
});

after(async () => {
  await mf?.dispose();
  if (testDirectory) await rm(testDirectory, { recursive: true, force: true });
});

test('Access denies missing, forged, disallowed, expired and wrong-audience sessions', async () => {
  for (const candidate of ['', 'test', await assertion('other@example.test'),
    await assertion('staff@example.test', 'wrong-audience'),
    await assertion('staff@example.test', 'test-audience', '1s ago')]) {
    const result = await fetch('/admin?view=archive', { headers: { 'Cf-Access-Jwt-Assertion': candidate } });
    assert.equal(result.status, 403);
    assert.equal(result.headers.get('cache-control'), 'no-store');
  }
  const authenticated = await fetch('/admin', { headers: { 'Cf-Access-Jwt-Assertion': token } });
  assert.equal(authenticated.status, 200);
  const forgedPost = await fetch('/admin', {
    method: 'POST', body: new URLSearchParams({ action: 'create-market' }),
    headers: { Origin: 'https://other.example.test', 'Cf-Access-Jwt-Assertion': token }
  });
  assert.equal(forgedPost.status, 403);
});

test('staff can edit flavors, publish a market and copy a menu with fresh inventory', async () => {
  const flavor = (name, price, id = '') => admin({
    action: 'flavor', id, name, description: 'Mock sourdough', price, photo: 'https://example.test/loaf.jpg'
  });
  assert.equal((await flavor('Country', '10.00')).status, 303);
  assert.equal((await flavor('Garlic', '14.00')).status, 303);
  assert.equal((await flavor('Garlic & Herbs', '13.00', '2')).status, 303);
  assert.match(await (await fetch('/admin', { headers: { 'Cf-Access-Jwt-Assertion': token } })).text(), /Create a market/);
  for (const date of [market, nextMarket]) {
    assert.equal((await admin({ action: 'create-market', market: date, location: 'Mock market', hours: '9–12' })).status, 303);
  }
  assert.doesNotMatch(await (await fetch('/order')).text(), /Mock market/);
  assert.equal((await admin({ action: 'open', market, open: '1' })).status, 400);
  assert.equal((await admin({ action: 'menu', market, flavor: '1', capacity: '1' })).status, 303);
  assert.equal((await admin({ action: 'menu', market, flavor: '2', capacity: '4' })).status, 303);
  assert.equal((await admin({ action: 'open', market, open: '1' })).status, 303);
  assert.match(await (await fetch('/order')).text(), /Garlic &amp; Herbs/);
  assert.equal((await admin({ action: 'copy', market: nextMarket })).status, 303);
  assert.equal((await admin({ action: 'copy', market: nextMarket })).status, 409);
  assert.equal(await sql('SELECT sold FROM menu WHERE market=? AND flavor=1', nextMarket).first('sold'), 0);
});

test('checkout rejects malformed, cross-origin and stale-price orders without consuming inventory', async () => {
  assert.equal((await checkout(order([]))).status, 400);
  assert.equal((await checkout(order([item(1), item(1)]))).status, 400);
  assert.equal((await checkout(order([item(1)]), 'https://other.example.test')).status, 403);
  assert.equal((await checkout(order([item(1, 1, 10)]))).status, 409);
  assert.equal((await checkout(order([item(2, 1, 1300)], { market: nextMarket }))).status, 409);
  assert.equal(await sql('SELECT COUNT(*) AS n FROM orders').first('n'), 0);
  assert.equal(await sql('SELECT SUM(sold) AS n FROM menu').first('n'), 0);
});

test('concurrent orders cannot oversell and failed multi-item batches roll back', async () => {
  const inputs = [order([item(1)]), order([item(1)])];
  const responses = await Promise.all(inputs.map(data => checkout(data)));
  assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
  report = inputs[responses.findIndex(response => response.ok)];
  const invalid = order([item(2, 1, 1300), item(3)]);
  assert.equal((await checkout(invalid)).status, 409);
  assert.equal(await sql('SELECT sold FROM menu WHERE market=? AND flavor=2', market).first('sold'), 0);
  assert.equal(await sql('SELECT COUNT(*) AS n FROM orders').first('n'), 1);
  assert.match(await (await fetch('/order')).text(), /Sold out/);
  assert.equal((await admin({ action: 'menu', market, flavor: '1', capacity: '0' })).status, 409);
});

test('closing ordering blocks new orders, while a retry returns the original receipt', async () => {
  assert.equal((await admin({ action: 'open', market, open: '0' })).status, 303);
  assert.equal((await checkout(order([item(2, 1, 1300)]))).status, 409);
  const again = await checkout(report);
  assert.equal(again.status, 200);
  assert.equal((await again.json()).total, 1000);
  assert.equal((await checkout({ ...report, name: 'Changed' })).status, 422);
  assert.equal((await admin({ action: 'open', market, open: '1' })).status, 303);
});

test('transient email failures retry for both audiences with stable provider keys', async () => {
  const newOrder = order([item(2, 2, 1300)], { notes: '<script>mock note</script>' });
  emailFails = true;
  assert.equal((await checkout(newOrder)).status, 200);
  const pending = () => sql('SELECT sent FROM email_outbox WHERE order_id=? ORDER BY audience', newOrder.id).all();
  const waitFor = async predicate => {
    for (let attempt = 0; attempt < 70; attempt++) {
      if (await predicate()) return;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    assert.fail('Expected email state was not reached');
  };
  const sentForOrder = () => deliveries.filter(delivery => delivery.key.includes(newOrder.id));
  await waitFor(() => sentForOrder().length === 2);
  assert.deepEqual((await pending()).results.map(row => row.sent), [0, 0]);
  emailFails = false;
  await sql('UPDATE email_outbox SET next_attempt=0 WHERE order_id=?', newOrder.id).run();
  assert.equal((await fetch('/cdn-cgi/handler/scheduled')).status, 200);
  await waitFor(async () => (await pending()).results.every(row => row.sent === 1));
  const sent = sentForOrder();
  assert.equal(sent.length, 4);
  assert.equal(new Set(sent.map(delivery => delivery.key)).size, 2);
  assert.deepEqual(sent.slice(2).map(delivery => delivery.body.to[0]).sort(),
    ['customer@example.test', 'staff@example.test']);
  await admin({ action: 'track', market, id: newOrder.id, paid: '1', picked: '1' });
  const dashboard = await (await fetch('/admin?view=orders&market=' + market,
    { headers: { 'Cf-Access-Jwt-Assertion': token } })).text();
  assert.match(dashboard, /Garlic &amp; Herbs<\/span> <strong>2/);
  assert.match(dashboard, /name="paid" value="1" checked/);
  assert.match(dashboard, /name="picked" value="1" checked/);
  assert.match(dashboard, /&lt;script&gt;mock note&lt;\/script&gt;/);
});

test('legacy archive import is restartable, preserves legacy fields, and stays private', async () => {
  testDirectory = await mkdtemp(join(tmpdir(), 'khh-test-'));
  const source = join(testDirectory, 'sample.jsonl');
  const target = join(testDirectory, 'generated');
  const legacy = { id: 'legacy-1', created_at: '2025-09-15T09:15:00-06:00',
    customer_name: "Mock O'Loaf", ship: true, address_line1: 'Mock address', items: [{ qty: 2 }] };
  await writeFile(source, JSON.stringify(legacy) + '\n');
  execFileSync('python3', ['scripts/prepare-legacy.py', source, target]);
  const statements = (await readFile(join(target, 'import.sql'), 'utf8')).split(';').filter(statement => statement.trim());
  const apply = () => db.batch(statements.map(statement => sql(statement)));
  await apply();
  await apply();
  for (const check of (await readFile(join(target, 'verify.sql'), 'utf8')).split(';').filter(s => s.trim())) {
    const { matched, expected } = await sql(check).first();
    assert.equal(matched, expected);
  }
  assert.deepEqual(JSON.parse(await sql('SELECT payload FROM legacy_orders WHERE id=?', legacy.id).first('payload')), legacy);
  assert.doesNotMatch(await (await fetch('/order')).text(), /Mock address/);
  assert.equal((await fetch('/admin?view=archive')).status, 403);
  assert.match(await (await fetch('/admin?view=archive',
    { headers: { 'Cf-Access-Jwt-Assertion': token } })).text(), /Mock O&#39;Loaf/);
});
