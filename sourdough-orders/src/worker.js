import { createRemoteJWKSet, jwtVerify } from 'jose';
import { storefront, dashboard, page, esc } from './views.js';

const keys = new Map();
const today = () => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Denver', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(new Date());
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' https:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Robots-Tag': 'noindex'
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const fail = (status, message) => { throw new HttpError(status, message); };
const json = (value, status = 200) => Response.json(value, { status, headers });
const html = (value, status = 200) => new Response(value, {
  status, headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' }
});
const redirect = Location => new Response(null, { status: 303, headers: { ...headers, Location } });
const sql = (env, statement, ...values) => env.DB.prepare(statement).bind(...values);
const rows = async (env, statement, ...values) => (await sql(env, statement, ...values).all()).results;

function str(value, max, label, optional = false) {
  if (typeof value !== 'string') fail(400, 'Enter a valid ' + label + '.');
  const clean = value.trim();
  if ((!clean && !optional) || clean.length > max) fail(400, 'Enter a valid ' + label + '.');
  return clean;
}

function integer(value, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) fail(400, 'Enter a valid number.');
  return value;
}

function date(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail(400, 'Enter a valid pickup date.');
  const parsed = new Date(value);
  if (Number.isNaN(+parsed) || parsed.toISOString().slice(0, 10) !== value) fail(400, 'Enter a valid pickup date.');
  return value;
}

async function authorize(request, env) {
  if (env.LOCAL_ADMIN === '1' && ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(request.url).hostname)) return;
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  const issuer = env.ACCESS_TEAM_URL?.replace(/\/$/, '');
  const permitted = env.ADMIN_EMAILS?.toLowerCase().split(',').map(email => email.trim());
  if (token && /^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer ?? '') &&
      env.ACCESS_AUD && permitted?.length) {
    if (!keys.has(issuer)) keys.set(issuer, createRemoteJWKSet(new URL(issuer + '/cdn-cgi/access/certs')));
    try {
      const { payload } = await jwtVerify(token, keys.get(issuer), {
        algorithms: ['RS256'], issuer, audience: env.ACCESS_AUD, requiredClaims: ['exp', 'iat']
      });
      if (typeof payload.email === 'string' && permitted.includes(payload.email.toLowerCase())) return;
    } catch {
      // Invalid and expired Access assertions fail closed.
    }
  }
  fail(403, 'Bakery staff access required.');
}

async function readBody(request, contentType, limit) {
  if (request.headers.get('Origin') !== new URL(request.url).origin) fail(403, 'Reload the page and try again.');
  if (request.headers.get('Content-Type')?.split(';')[0] !== contentType) fail(415, 'Unsupported request format.');
  const reader = request.body?.getReader();
  const chunks = [];
  let size = 0;
  if (reader) {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        fail(413, 'The request is too large.');
      }
      chunks.push(value);
    }
  }
  return new Response(new Blob(chunks)).text();
}

async function catalogue(env, requestedDate) {
  const markets = await rows(env, 'SELECT * FROM markets WHERE date >= ? AND published=1 ORDER BY date LIMIT 20', today());
  let market = markets.find(entry => entry.date === requestedDate);
  if (!market && typeof requestedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) {
    market = await sql(env, 'SELECT * FROM markets WHERE date=? AND published=1', requestedDate).first();
    if (market && market.date < today()) market.open = 0;
  }
  market ??= markets.find(entry => entry.open) ?? markets[0];
  const menu = market ? await rows(env, `SELECT f.*, m.capacity - m.sold AS remaining
    FROM menu m JOIN flavors f ON f.id=m.flavor WHERE m.market=? ORDER BY f.name, f.id`, market.date) : [];
  return { markets, market, menu };
}

async function checkout(request, env, ctx) {
  let raw;
  try {
    raw = JSON.parse(await readBody(request, 'application/json', 13000));
  } catch (error) {
    if (error instanceof HttpError) throw error;
    fail(400, 'Invalid order.');
  }
  if (!raw || typeof raw.id !== 'string' || !uuid.test(raw.id) || raw.website) fail(400, 'Invalid order.');
  const market = date(raw.market);
  const name = str(raw.name, 100, 'name');
  const email = str(raw.email, 254, 'email');
  if (!/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(email)) fail(400, 'Enter a valid email.');
  const phone = str(raw.phone, 40, 'phone', true);
  const notes = str(raw.notes, 500, 'note', true);
  const id = raw.id;
  if (!Array.isArray(raw.items) || raw.items.length < 1 || raw.items.length > 30) fail(400, 'Choose between 1 and 30 flavors.');
  const items = raw.items.map(item => {
    if (!item || typeof item !== 'object') fail(400, 'Invalid item.');
    return {
      flavor: integer(item.flavor, 1, Number.MAX_SAFE_INTEGER),
      qty: integer(item.qty, 1, 99),
      price: integer(item.price, 1, 100000)
    };
  }).sort((a, b) => a.flavor - b.flavor);
  if (new Set(items.map(item => item.flavor)).size !== items.length ||
      items.reduce((sum, item) => sum + item.qty, 0) > 99) fail(400, 'Choose up to 99 loaves without duplicate lines.');

  const payload = JSON.stringify({ market, name, email, phone, notes, items });
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(payload));
  const fingerprint = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
  const prior = () => sql(env, 'SELECT fingerprint FROM orders WHERE id=?', id).first();

  if (!(await prior())) {
    try {
      await env.DB.batch([
        sql(env, `INSERT INTO orders(id,fingerprint,market,location,hours,name,email,phone,notes)
          SELECT ?,?,date,location,hours,?,?,?,? FROM markets WHERE date=? AND open=1 AND date>=?`,
        id, fingerprint, name, email, phone, notes, market, today()),
        ...items.map(item => sql(env, `INSERT INTO lines(order_id,flavor,name,price,qty)
          VALUES (?, ?, (SELECT name FROM flavors WHERE id=? AND price=?), ?, ?)`,
        id, item.flavor, item.flavor, item.price, item.price, item.qty)),
        sql(env, "INSERT INTO email_outbox(order_id,audience) VALUES (?,'customer'),(?,'bakery')", id, id)
      ]);
    } catch (error) {
      if (!(await prior())) {
        if (/inventory_unavailable|CONSTRAINT|NOT NULL/.test(String(error))) {
          fail(409, 'Availability or prices changed. Review the refreshed menu before ordering.');
        }
        throw error;
      }
    }
  }
  if ((await prior())?.fingerprint !== fingerprint) fail(422, 'This reference belongs to an earlier order. Check your email before ordering again.');
  const receipt = await sql(env, `SELECT o.id,o.market,o.location,o.hours,SUM(l.price*l.qty) AS total
    FROM orders o JOIN lines l ON l.order_id=o.id WHERE o.id=? GROUP BY o.id`, id).first();
  ctx.waitUntil(sendOutbox(env, id).catch(() => console.error('Order email dispatch failed')));
  return json({ ...receipt, venmo: env.VENMO_USERNAME });
}

async function sendOutbox(env, orderId = null) {
  const pending = await rows(env, `SELECT order_id,audience,attempts FROM email_outbox
    WHERE sent=0 AND next_attempt<=unixepoch() AND (? IS NULL OR order_id=?)
    ORDER BY next_attempt LIMIT 10`, orderId, orderId);
  for (const entry of pending) {
    const { order_id: id, audience, attempts } = entry;
    const claim = await sql(env, `UPDATE email_outbox SET attempts=attempts+1,next_attempt=unixepoch()+?
      WHERE order_id=? AND audience=? AND sent=0 AND next_attempt<=unixepoch()`,
    Math.min(21600, 60 * 2 ** Math.min(attempts, 9)), id, audience).run();
    if (!claim.meta.changes) continue;
    const order = await sql(env, 'SELECT * FROM orders WHERE id=?', id).first();
    const items = await rows(env, 'SELECT name,price,qty FROM lines WHERE order_id=? ORDER BY name', id);
    const customer = audience === 'customer';
    const money = cents => '$' + (cents / 100).toFixed(2);
    const total = money(items.reduce((sum, item) => sum + item.price * item.qty, 0));
    const text = [
      'Kanarra Heights Homestead', '', 'Order ' + id, order.name,
      ...(customer ? [] : [order.email, order.phone]),
      'Pickup: ' + order.market + ' · ' + order.hours, order.location, '',
      ...items.map(item => item.qty + ' × ' + item.name + ' · ' + money(item.price * item.qty)),
      'Total: ' + total, order.notes && 'Note: ' + order.notes, '',
      customer && env.VENMO_USERNAME && 'Pay via https://account.venmo.com/u/' + env.VENMO_USERNAME + ' and include ' + id + ' in the note.'
    ].filter(line => typeof line === 'string').join('\n');
    try {
      if (env.MOCK_EMAIL !== '1') {
        if (!env.RESEND_API_KEY || !env.FROM_EMAIL || !env.ADMIN_NOTIFY_EMAIL) throw Error('Email configuration missing');
        const response = await fetch('https://api.resend.com/emails', {
          method: 'POST', signal: AbortSignal.timeout(4500),
          headers: {
            Authorization: 'Bearer ' + env.RESEND_API_KEY, 'Content-Type': 'application/json',
            'Idempotency-Key': 'order/' + id + '/' + audience
          },
          body: JSON.stringify({
            from: env.FROM_EMAIL, to: [customer ? order.email : env.ADMIN_NOTIFY_EMAIL],
            subject: customer ? 'Your Kanarra Heights sourdough order is confirmed' : 'New Kanarra Heights sourdough order',
            text
          })
        });
        await response.body?.cancel();
        if (!response.ok) throw Error('Email provider rejected request');
      }
      await sql(env, 'UPDATE email_outbox SET sent=1 WHERE order_id=? AND audience=?', id, audience).run();
    } catch {
      console.warn('Order email queued for retry', audience);
    }
  }
}

async function adminRead(env, url) {
  const markets = await rows(env, 'SELECT * FROM markets ORDER BY date DESC');
  const market = markets.find(row => row.date === url.searchParams.get('market')) ??
    markets.filter(row => row.date >= today()).at(-1) ?? markets[0];
  const flavors = await rows(env, 'SELECT * FROM flavors ORDER BY name,id');
  const section = ['flavors', 'orders', 'archive'].includes(url.searchParams.get('view')) ? url.searchParams.get('view') : 'market';
  const menu = market ? await rows(env, 'SELECT * FROM menu WHERE market=?', market.date) : [];
  const offset = Math.max(0, Math.min(100000, parseInt(url.searchParams.get('offset'), 10) || 0));
  const orders = section === 'orders' && market ? await rows(env, `SELECT o.*,
    (SELECT json_group_array(json_object('name',l.name,'qty',l.qty,'price',l.price)) FROM lines l WHERE l.order_id=o.id) AS items,
    (SELECT COUNT(*) FROM email_outbox e WHERE e.order_id=o.id AND e.sent=0) AS pending
    FROM orders o WHERE o.market=? ORDER BY o.created DESC,o.id DESC LIMIT 26 OFFSET ?`, market.date, offset) : [];
  const baking = section === 'orders' && market ? await rows(env, `SELECT f.name,SUM(l.qty) AS qty
    FROM lines l JOIN orders o ON o.id=l.order_id JOIN flavors f ON f.id=l.flavor
    WHERE o.market=? GROUP BY f.id ORDER BY f.name`, market.date) : [];
  const archive = section === 'archive' ? await rows(env, 'SELECT * FROM legacy_orders ORDER BY created DESC,id DESC LIMIT 26 OFFSET ?', offset) : [];
  return html(dashboard({ markets, market, flavors, section, menu, orders, baking, archive, offset, saved: url.searchParams.has('saved') }));
}

async function adminWrite(request, env) {
  const form = new URLSearchParams(await readBody(request, 'application/x-www-form-urlencoded', 12000));
  const value = key => form.get(key) ?? '';
  const action = value('action');
  let market = '';
  let section = 'market';

  if (action === 'flavor') {
    section = 'flavors';
    const name = str(value('name'), 90, 'flavor name');
    const description = str(value('description'), 650, 'description');
    const priceText = value('price');
    if (!/^\d{1,4}(\.\d{1,2})?$/.test(priceText)) fail(400, 'Enter a price in dollars and cents.');
    const [dollars, cents = ''] = priceText.split('.');
    const price = integer(Number(dollars) * 100 + Number(cents.padEnd(2, '0')), 1, 100000);
    const photo = str(value('photo'), 1200, 'photo URL', true);
    if (photo) {
      let parsed;
      try { parsed = new URL(photo); } catch { fail(400, 'Enter a public HTTPS photo URL.'); }
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) fail(400, 'Enter a public HTTPS photo URL.');
    }
    if (value('id')) {
      const id = integer(Number(value('id')), 1, Number.MAX_SAFE_INTEGER);
      await sql(env, 'UPDATE flavors SET name=?,description=?,price=?,photo=? WHERE id=?', name, description, price, photo, id).run();
    } else {
      await sql(env, 'INSERT INTO flavors(name,description,price,photo) VALUES (?,?,?,?)', name, description, price, photo).run();
    }
  } else {
    market = date(value('market'));
    if (action === 'create-market' || action === 'market-details') {
      const location = str(value('location'), 160, 'pickup location');
      const hours = str(value('hours'), 100, 'pickup hours');
      if (action === 'create-market') {
        const created = await sql(env, 'INSERT OR IGNORE INTO markets(date,location,hours) VALUES (?,?,?)', market, location, hours).run();
        if (!created.meta.changes) fail(409, 'A market already exists on this date.');
      } else {
        await sql(env, 'UPDATE markets SET location=?,hours=? WHERE date=?', location, hours, market).run();
      }
    } else if (action === 'open') {
      const opening = value('open') === '1';
      const changed = await sql(env, `UPDATE markets SET open=?,published=1 WHERE date=?
        AND (?=0 OR (date>=? AND EXISTS (SELECT 1 FROM menu WHERE market=? AND capacity>0)))`,
      Number(opening), market, Number(opening), today(), market).run();
      if (!changed.meta.changes) fail(400, 'An upcoming market needs at least one flavor with capacity before opening.');
    } else if (action === 'copy') {
      const copied = await sql(env, `INSERT OR IGNORE INTO menu(market,flavor,capacity)
        SELECT ?, flavor, capacity FROM menu WHERE market=(SELECT max(date) FROM markets WHERE date < ?)`,
      market, market).run();
      if (!copied.meta.changes) fail(409, 'The previous market has no flavors to add, or they are already on this menu.');
    } else if (action === 'menu' || action === 'remove') {
      const flavor = integer(Number(value('flavor')), 1, Number.MAX_SAFE_INTEGER);
      if (action === 'menu') {
        if (!/^\d+$/.test(value('capacity'))) fail(400, 'Enter an inventory limit.');
        const capacity = integer(Number(value('capacity')), 0, 10000);
        const result = await sql(env, `INSERT INTO menu(market,flavor,capacity) VALUES (?,?,?)
          ON CONFLICT(market,flavor) DO UPDATE SET capacity=excluded.capacity WHERE menu.sold<=excluded.capacity`,
        market, flavor, capacity).run();
        if (!result.meta.changes) fail(409, 'Inventory cannot be set below the number already ordered.');
      } else {
        const result = await sql(env, 'DELETE FROM menu WHERE market=? AND flavor=? AND sold=0', market, flavor).run();
        if (!result.meta.changes) fail(409, 'Set the limit to the quantity sold to stop new orders for this flavor.');
      }
    } else if (action === 'track') {
      section = 'orders';
      if (!uuid.test(value('id'))) fail(400, 'Invalid order reference.');
      await sql(env, 'UPDATE orders SET paid=?,picked=? WHERE id=? AND market=?',
        Number(value('paid') === '1'), Number(value('picked') === '1'), value('id'), market).run();
    } else {
      fail(400, 'Unknown bakery action.');
    }
  }

  const next = new URLSearchParams({ view: section, saved: '1' });
  if (market) next.set('market', market);
  return redirect('/admin?' + next);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (path === '/' || path === '/order') {
        if (request.method !== 'GET') fail(405, 'Method not allowed.');
        return html(storefront(await catalogue(env, url.searchParams.get('market'))));
      }
      if (path === '/api/order') {
        if (request.method !== 'POST') fail(405, 'Method not allowed.');
        const ip = request.headers.get("CF-Connecting-IP");
        if (ip && env.CHECKOUT_LIMIT && !(await env.CHECKOUT_LIMIT.limit({ key: ip })).success) {
          fail(429, "Too many attempts. Please wait a minute and try again.");
        }
        return await checkout(request, env, ctx);
      }
      if (path === '/admin' || path.startsWith('/admin/')) {
        await authorize(request, env);
        if (path !== '/admin') return redirect('/admin');
        if (request.method === 'GET') return await adminRead(env, url);
        if (request.method === 'POST') return await adminWrite(request, env);
        fail(405, 'Method not allowed.');
      }
      return await env.ASSETS.fetch(request);
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      const message = status === 500 ? 'Something went wrong. Please try again.' : error.message;
      if (status === 500) console.error('Worker request failed', request.method, path === '/api/order' ? 'checkout' : 'page');
      if (path.startsWith('/api/')) return json({ error: message }, status);
      return html(page('Unable to continue', `<main class="shell"><h1>Unable to continue</h1><p>${esc(message)}</p><p><a href="${path.startsWith('/admin') ? '/admin' : '/order'}">Go back</a></p></main>`), status);
    }
  },
  scheduled(controller, env, ctx) {
    ctx.waitUntil(sendOutbox(env));
  }
};
