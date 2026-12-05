export const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[char]));
export const money = cents => '$' + (cents / 100).toFixed(2);
const day = value => new Intl.DateTimeFormat('en-US', {
  weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC'
}).format(new Date(value + 'T00:00:00Z'));

export function page(title, body, script = '') {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} | Kanarra Heights Homestead</title><link rel="icon" href="/icon-192.png">
<link rel="stylesheet" href="/styles.css">${script ? '<script src="' + script + '" defer></script>' : ''}</head><body>${body}</body></html>`;
}

const brand = `<a class="brand" href="/order"><img src="/khh-barn.svg" width="42" height="42" alt=""><span>Kanarra Heights<small>Homestead</small></span></a>`;

function breadCard(item, market) {
  const available = market.open && item.remaining > 0;
  return `<article class="bread">
    ${item.photo ? `<img class="bread-photo" src="${esc(item.photo)}" alt="" width="600" height="400" loading="lazy">` : ''}
    <div class="bread-content">
      <div class="spread"><h3>${esc(item.name)}</h3><strong>${money(item.price)}</strong></div>
      ${item.description ? `<p>${esc(item.description)}</p>` : ''}
      ${available ? `<div class="stepper" data-flavor="${item.id}" data-name="${esc(item.name)}" data-price="${item.price}" data-max="${Math.min(item.remaining, 99)}">
        <button type="button" data-change="-1" aria-label="Remove one ${esc(item.name)}" disabled>−</button>
        <output aria-label="${esc(item.name)} quantity">0</output>
        <button type="button" data-change="1" aria-label="Add one ${esc(item.name)}">+</button>
      </div>` : `<span class="availability">${market.open ? 'Sold out' : 'Orders closed'}</span>`}
    </div></article>`;
}

export function storefront({ markets, market, menu }) {
  const ordering = market?.open && menu.some(item => item.remaining > 0);
  return page('Market sourdough', `<header class="site-header"><div class="shell masthead">${brand}
    <a class="cart-link" href="#basket">Basket <span id="basket-count">0</span></a></div></header>
  <main>
    <section class="shell hero">
      <div class="hero-copy"><p class="eyebrow">Cedar City, Utah</p><h1>Handcrafted<br>market sourdough.</h1>
      <p>Preorder your loaves from Kanarra Heights Homestead and pick them up at the market.</p>
      <a class="button" href="#menu">See the market menu <span aria-hidden="true">↓</span></a></div>
      <img class="hero-image" width="1100" height="780" src="/images/bakery.jpg" alt="Rustic loaves of freshly baked bread">
    </section>
    <div class="shell market">
      <div><p class="eyebrow">Market pickup</p><strong>${market ? esc(day(market.date)) : 'Next date to be announced'}</strong></div>
      ${market ? `<p>${esc(market.location)}<br>${esc(market.hours)} <small>Mountain Time</small></p>` : ''}
      ${markets.length > 1 ? `<form action="/order" method="get" class="market-select"><label>Pickup date
        <select name="market">${markets.map(row => `<option value="${row.date}" ${row.date === market.date ? 'selected' : ''}>${esc(day(row.date))}</option>`).join('')}</select></label><button type="submit" class="secondary">View</button></form>` : ''}
    </div>
    <div class="shell shop">
      <section id="menu"><div class="menu-heading"><h2>The market menu</h2>
        ${market && !market.open ? '<p>Ordering for this market is closed.</p>' : ''}
        ${!menu.length ? '<p>Check back when the next menu is posted.</p>' : ''}</div>
        <div class="bread-grid">${menu.map(item => breadCard(item, market)).join('')}</div>
      </section>
      <aside id="basket" class="panel basket">
        <h2>Your basket</h2>
        <div id="cart" aria-live="polite"><p>Choose a loaf to start your order.</p></div>
        <div class="spread total"><span>Order total</span><strong id="order-total">$0.00</strong></div>
        ${!ordering ? '<p>Pickup orders are currently unavailable for this date.</p>' : ''}
        ${market ? `<form id="checkout" data-market="${market.date}" ${ordering ? '' : 'hidden'}>
          <h3>Pickup details</h3>
          <label>Name<input name="name" required maxlength="100" autocomplete="name"></label>
          <label>Email<input name="email" type="email" required maxlength="254" autocomplete="email"></label>
          <label>Phone <small>optional</small><input name="phone" type="tel" maxlength="40" autocomplete="tel"></label>
          <label>Order note <small>optional</small><textarea name="notes" rows="2" maxlength="500"></textarea></label>
          <label class="trap" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>
          <p id="checkout-error" role="alert" hidden></p>
          <button id="place-order" type="submit" disabled>Place pickup order</button>
          <noscript><p>Enable JavaScript to place an order.</p></noscript>
        </form>` : ''}
        <section id="receipt" tabindex="-1" hidden></section>
      </aside>
    </div>
  </main>
  <footer class="shell footer">${brand}<p>Market pickup in Cedar City, Utah</p></footer>`, '/store.js');
}

const hidden = (name, value) => `<input type="hidden" name="${esc(name)}" value="${esc(value)}">`;
const field = (name, label, value = '', type = 'text', extra = '') =>
  `<label>${label}<input name="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const button = (text, type = '') => `<button type="submit" class="${type}">${text}</button>`;
const post = (action, body, market = '', className = '') => `<form method="post" action="/admin" class="${className}">
  ${hidden('action', action)}${market ? hidden('market', market) : ''}${body}</form>`;
const link = (view, market, offset = 0) => esc('/admin?' + new URLSearchParams({
  view, ...(market ? { market: market.date } : {}), ...(offset ? { offset } : {})
}));

function flavorForm(flavor) {
  return post('flavor', `${flavor ? hidden('id', flavor.id) : ''}
  ${field('name', 'Flavor name', flavor?.name, 'text', 'required maxlength="90"')}
  ${field('price', 'Price in USD', flavor ? (flavor.price / 100).toFixed(2) : '', 'number', 'required step="0.01" min="0.01" max="1000"')}
  <label>Description<textarea name="description" rows="3" required maxlength="650">${esc(flavor?.description)}</textarea></label>
  ${field('photo', 'Public HTTPS photo URL', flavor?.photo, 'url', 'maxlength="1200"')}
  ${button(flavor ? 'Save flavor' : 'Add flavor')}`);
}

function manageMarket(market, markets, flavors, menu) {
  const previous = market && markets.find(row => row.date < market.date);
  const location = markets[0]?.location || 'Festival City Farmers Market, Cedar City';
  const hours = markets[0]?.hours || '';
  const entries = (market ? flavors : []).map(flavor => {
    const item = menu.find(row => row.flavor === flavor.id);
    return `<article class="panel menu-row">
      <div><h3>${esc(flavor.name)}</h3><p>${money(flavor.price)}${item ? ' · ' + item.sold + ' ordered' : ' · Off menu'}</p></div>
      ${post('menu', hidden('flavor', flavor.id) +
        field('capacity', 'Inventory limit', item?.capacity ?? '', 'number', 'required min="0" max="10000"') +
        button(item ? 'Save limit' : 'Add to menu', 'secondary'), market.date, 'inline-form')}
      ${item && !item.sold ? post('remove', hidden('flavor', flavor.id) + button('Remove', 'quiet'), market.date) : ''}</article>`;
  });
  return `<div class="admin-columns">
    <section class="panel"><h2>${market ? 'Market details' : 'Create a market'}</h2>
    ${market ? `<p><strong>${esc(day(market.date))}</strong><br><span>${market.open ? 'Ordering open' : market.published ? 'Ordering closed' : 'Draft'}</span></p>
      ${post('market-details',
        field('location', 'Pickup location and address', market.location, 'text', 'required maxlength="160"') +
        field('hours', 'Pickup hours (Mountain Time)', market.hours, 'text', 'required maxlength="100"') +
        button('Save details', 'secondary'), market.date)}
      ${post('open', hidden('open', market.open ? '0' : '1') + button(market.open ? 'Close ordering' : 'Open ordering'), market.date)}` :
      createMarket(location, hours)}</section>
    ${market ? `<details class="panel"><summary>Create a market</summary>${createMarket(location, hours)}</details>` : ''}</div>
    ${market ? `<div class="spread menu-heading"><h2>Weekly menu</h2>
      ${previous ? post('copy', button('Copy previous menu', 'secondary'), market.date) : ''}</div>
      ${entries.length ? entries.join('') : `<p>Add flavors to the <a href="${link('flavors', market)}">flavor library</a> first.</p>`}` : ''}`;
}

function createMarket(location, hours) {
  return post('create-market',
    field('market', 'Pickup date', '', 'date', 'required') +
    field('location', 'Pickup location and address', location, 'text', 'required maxlength="160"') +
    field('hours', 'Pickup hours (Mountain Time)', hours, 'text', 'required maxlength="100"') +
    button('Create draft'));
}

function pager(entries, offset, section, market) {
  return `<nav class="pager" aria-label="Pagination">
    ${offset ? `<a href="${link(section, market, Math.max(0, offset - 25))}">Previous page</a>` : ''}
    ${entries.length > 25 ? `<a href="${link(section, market, offset + 25)}">Next page</a>` : ''}</nav>`;
}

function orderList({ orders, baking, market, offset }) {
  if (!market) return '<p>Create a market to start accepting orders.</p>';
  return `<section class="panel"><h2>Baking quantities</h2>
    ${baking.length ? `<ul class="baking-list">${baking.map(item => `<li><span>${esc(item.name)}</span> <strong>${item.qty}</strong></li>`).join('')}</ul>` : '<p>No loaves ordered yet.</p>'}</section>
    <h2 class="menu-heading">Pickup orders</h2>
    ${orders.length ? '' : '<p>No orders on this page.</p>'}
    ${orders.slice(0, 25).map(order => {
      const items = JSON.parse(order.items);
      const total = money(items.reduce((sum, item) => sum + item.price * item.qty, 0));
      return `<article class="panel order-details">
        <div class="spread"><h3>${esc(order.name)}</h3><strong>${total}</strong></div>
        <p>${esc(order.email)}${order.phone ? ' · ' + esc(order.phone) : ''}</p>
        <p>Pickup at ${esc(order.location)} · ${esc(order.hours)}</p>
        <p class="reference">${esc(order.id)}</p>
        <ul>${items.map(item => `<li>${item.qty} × ${esc(item.name)}</li>`).join('')}</ul>
        ${order.notes ? `<p><strong>Note</strong> ${esc(order.notes)}</p>` : ''}
        ${order.pending ? '<p>Confirmation email pending</p>' : ''}
        ${post('track', hidden('id', order.id) + `
          <label class="check"><input type="checkbox" name="paid" value="1" ${order.paid ? 'checked' : ''}>Paid</label>
          <label class="check"><input type="checkbox" name="picked" value="1" ${order.picked ? 'checked' : ''}>Picked up</label>
          ${button('Save status', 'secondary')}`, market.date, 'inline-form')}
      </article>`;
    }).join('')}
    ${pager(orders, offset, 'orders', market)}`;
}

export function dashboard(data) {
  const { market, markets, menu, flavors, section, saved, offset, archive } = data;
  const tabs = [['market', 'Markets'], ['flavors', 'Flavor library'], ['orders', 'Orders & baking'], ['archive', 'Legacy orders']];
  let content;
  if (section === 'flavors') {
    content = `<details class="panel" ${flavors.length ? '' : 'open'}><summary>Add a flavor</summary>${flavorForm()}</details>
      <div class="admin-columns">${flavors.map(flavor => `<details class="panel"><summary>${esc(flavor.name)} · ${money(flavor.price)}</summary>
        ${flavor.photo ? `<img class="admin-photo" src="${esc(flavor.photo)}" alt="" loading="lazy">` : ''}
        ${flavorForm(flavor)}</details>`).join('')}</div>`;
  } else if (section === 'orders') {
    content = orderList(data);
  } else if (section === 'archive') {
    content = `<h2>Legacy order archive</h2><p>Order records imported from the previous storefront.</p>
    ${archive.length ? '' : '<p>No imported orders on this page.</p>'}
    ${archive.slice(0, 25).map(row => {
      const record = JSON.parse(row.payload);
      return `<details class="panel"><summary>${esc(record.customer_name || row.id)} · ${esc(row.created.slice(0, 10) || 'Date unavailable')}</summary>
        <pre>${esc(JSON.stringify(record, null, 2))}</pre></details>`;
    }).join('')}${pager(archive, offset, section, market)}`;
  } else {
    content = manageMarket(market, markets, flavors, menu);
  }
  return page('Bakery dashboard', `<header class="site-header"><div class="shell masthead">${brand}<a href="/order">Storefront</a></div></header>
    <main class="shell admin"><h1>Bakery dashboard</h1><nav class="tabs" aria-label="Bakery dashboard">
    ${tabs.map(([key, label]) => `<a href="${link(key, market)}" ${section === key ? 'aria-current="page"' : ''}>${label}</a>`).join('')}</nav>
    ${saved ? '<p role="status" class="notice">Changes saved.</p>' : ''}
    ${market && ['market', 'orders'].includes(section) ? `<form method="get" action="/admin" class="market-select">
      ${hidden('view', section)}<label>Market date<select name="market">${markets.map(row =>
        `<option value="${row.date}" ${row.date === market.date ? 'selected' : ''}>${esc(day(row.date))}</option>`).join('')}</select></label>
      ${button('View', 'secondary')}</form>` : ''}
    ${content}</main>`);
}
