# Kanarra Heights Homestead ordering

Version 2 uses one Cloudflare Worker for the public storefront and the private bakery dashboard. Cloudflare D1 stores market menus, inventory, orders and the confirmation queue. Resend delivers the customer and bakery emails. See [Cloudflare deployment and migration](DEPLOYMENT.md) for account setup, cutover and rollback.

| Path | Use |
| --- | --- |
| `/` or `/order` | Browse published markets, build a basket and place a pickup order |
| `/admin` | Manage flavors, markets, baking quantities, payments and pickups |
| `/admin?view=archive` | Read archived V1 order details |

## Bakery workflow

1. Add a flavor in **Flavor library** with a price in USD, a description and an optional public HTTPS image URL. A flavor edit updates that flavor on all menus. Each submitted order keeps its original item names and prices.
2. In **Markets**, create a draft and enter the exact pickup date, location and hours in Mountain Time. Add individual flavors with inventory limits or choose **Copy previous menu** to copy missing flavors and their limits from the most recent earlier date. New markets start with zero reservations. Copying preserves any flavors already configured for the target market.
3. Choose **Open ordering** to publish the market. Customers can select from published markets. Close ordering manually when the cutoff arrives. Dates before the current Mountain Time date stop accepting orders automatically.
4. Use **Orders & baking** to see all reserved loaves for the selected date, reconcile Venmo payments and record pickups. Customers receive a reference to include in their Venmo note. Payment is recorded by staff after reconciliation.
5. Set a flavor's limit to its sold count to mark it sold out. Flavor prices and capacity are revalidated when customers submit. If availability changes during checkout, the storefront refreshes the basket for review.

## Local demo

The demo uses the published V1 names and prices. Market dates, pickup details, inventory and orders in the demo are mock data. Use a fresh local D1 state directory when switching from the earlier placeholder menu.

From this directory, use Node.js 22 or newer and Python 3. Install Chromium for browser tests.

```sh
npm ci
cp .dev.vars.example .dev.vars
npm run db:local
npm run demo
npm run dev
```

Open `http://localhost:3000/order` for the mock storefront and `http://localhost:3000/admin` for the dashboard. The example bindings let loopback requests access the local dashboard and mock email delivery. The browser suite starts its own Worker and fresh local D1 database.

```sh
npm test
CHROMIUM_PATH=/usr/bin/chromium npm run test:browser
```

`npm test` first builds the deployable Worker with Wrangler's dry-run mode, then runs D1 and Worker integration tests, including mock Access signatures and Resend responses. Browser tests exercise the public and staff workflows at 320, 375, 390, 768 and 1440 pixels. Set `SCREENSHOT_DIR` to an existing directory to capture the storefront at mobile size.

The local photo assets are illustrative [Unsplash bread photographs](https://unsplash.com/license) served with the Worker. Fraunces and DM Sans are local files distributed under their included SIL Open Font Licenses. Use bakery photos on production flavor cards when available.
