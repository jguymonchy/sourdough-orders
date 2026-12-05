const checkout = document.querySelector('#checkout');
const receipt = document.querySelector('#receipt');
const cart = document.querySelector('#cart');
const total = document.querySelector('#order-total');
const count = document.querySelector('#basket-count');
const error = document.querySelector('#checkout-error');
const submit = document.querySelector('#place-order');
const steppers = Array.from(document.querySelectorAll('.stepper'), node => ({
  node, flavor: Number(node.dataset.flavor), name: node.dataset.name,
  price: Number(node.dataset.price), max: Number(node.dataset.max), qty: 0
}));
const format = cents => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
const key = 'khh-order-' + checkout?.dataset.market;
let pending;
let busy = false;
let complete = false;

function load() {
  try {
    return JSON.parse(sessionStorage.getItem(key)) || {};
  } catch {
    return {};
  }
}

function persist() {
  try {
    if (complete) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify({
      pending, quantities: Object.fromEntries(steppers.map(item => [item.flavor, item.qty]))
    }));
  } catch {
    // The cart still works for the current page when storage is unavailable.
  }
}

function node(tag, text) {
  const element = document.createElement(tag);
  element.textContent = text;
  return element;
}

function render() {
  const items = steppers.filter(item => item.qty);
  const quantity = items.reduce((sum, item) => sum + item.qty, 0);
  count.textContent = quantity;
  total.textContent = format(items.reduce((sum, item) => sum + item.price * item.qty, 0));
  cart.replaceChildren();
  if (!quantity) cart.append(node('p', 'Choose a loaf to start your order.'));
  else {
    const list = document.createElement('ul');
    for (const item of items) {
      const line = node('li', item.qty + ' × ' + item.name);
      line.append(node('strong', format(item.price * item.qty)));
      list.append(line);
    }
    cart.append(list);
  }
  for (const item of steppers) {
    item.node.querySelector('output').value = item.qty;
    item.node.querySelector('[data-change="-1"]').disabled = busy || complete || !!pending || !item.qty;
    item.node.querySelector('[data-change="1"]').disabled = busy || complete || !!pending ||
      item.qty >= item.max || quantity >= 99 || (!item.qty && items.length >= 30);
  }
  if (submit) {
    submit.disabled = busy || complete || (!quantity && !pending);
    submit.textContent = busy ? 'Placing order…' : pending ? 'Retry confirmation' : 'Place pickup order';
  }
}

function showError(message) {
  error.textContent = message;
  error.hidden = false;
}

if (checkout) {
  const saved = load();
  pending = saved.pending;
  let remaining = 99;
  for (const item of steppers) {
    const previous = Number(saved.quantities?.[item.flavor]) || 0;
    item.qty = Math.max(0, Math.min(item.max, remaining, previous));
    remaining -= item.qty;
    item.node.addEventListener('click', event => {
      const change = event.target.closest('[data-change]');
      if (!change || change.disabled) return;
      item.qty += Number(change.dataset.change);
      persist();
      render();
    });
  }
  if (pending) {
    checkout.hidden = false;
    showError('An earlier submission may have gone through. Re-enter the same contact details and retry confirmation.');
  }
  if (load().quantities && new URLSearchParams(location.search).has('updated')) {
    showError('Availability or prices changed. Review your basket before ordering.');
  }

  checkout.addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || complete) return;
    const contact = Object.fromEntries(new FormData(checkout));
    pending ||= {
      id: crypto.randomUUID(),
      items: steppers.filter(item => item.qty).map(({ flavor, qty, price }) => ({ flavor, qty, price }))
    };
    persist();
    busy = true;
    error.hidden = true;
    render();
    try {
      const response = await fetch('/api/order', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(18000),
        body: JSON.stringify({ ...contact, ...pending, market: checkout.dataset.market })
      });
      const order = await response.json();
      if (!response.ok) {
        if (response.status === 409) {
          pending = undefined;
          persist();
          const refresh = new URL(location.href);
          refresh.searchParams.set('updated', '1');
          location.replace(refresh);
        } else {
          showError(order.error || 'Try confirming your order again.');
        }
        return;
      }
      complete = true;
      persist();
      checkout.hidden = true;
      checkout.reset();
      const date = new Intl.DateTimeFormat('en-US', { dateStyle: 'full', timeZone: 'UTC' })
        .format(new Date(order.market + 'T00:00:00Z'));
      receipt.append(node('h3', 'Order confirmed'), node('p', date + ' · ' + order.hours),
        node('p', order.location), node('p', 'Total due ' + format(order.total)),
        node('p', 'Order reference'), node('p', order.id));
      receipt.lastChild.className = 'reference';
      if (/^[a-zA-Z0-9_-]+$/.test(order.venmo || '')) {
        const pay = node('a', 'Pay with Venmo');
        pay.href = 'https://account.venmo.com/u/' + order.venmo;
        pay.className = 'button';
        receipt.append(pay, node('p', 'Include your order reference in the Venmo note.'));
      }
      receipt.append(node('p', 'A confirmation email has been queued.'));
      receipt.hidden = false;
      receipt.focus();
    } catch {
      showError('We couldn’t confirm the order. Retry with the same details to avoid placing a duplicate.');
    } finally {
      busy = false;
      render();
    }
  });
}
render();

// Wake the retired service worker for existing storefront visitors.
navigator.serviceWorker?.getRegistration().then(registration => registration?.update()).catch(() => {});
