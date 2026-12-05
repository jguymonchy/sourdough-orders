# Cloudflare deployment and migration

Run from the nested `sourdough-orders/` application directory. The branch uses Wrangler and includes a Vercel Git deployment guard. Keep the existing Vercel project, DNS values and Supabase project available until you have completed and reconciled the cutover.

## 1. Prepare account and staging resources

1. Confirm `kanarrahomestead.com` is active in Cloudflare DNS. Record the current `orders` DNS record, proxy setting, TTL, and Vercel hostname in a private rollback note. Keep the existing MX and Resend verification records in place.
2. Use the Cloudflare Workers/D1 Free plan, Cloudflare Zero Trust Free plan and the existing Resend account. Costs can stay at zero while usage fits those plans. Each order sends two emails and any existing Resend traffic uses the same quota. Check current limits before launch.
3. Authenticate and create distinct staging and production databases.

   ```sh
   npm ci
   npx wrangler login
   npx wrangler whoami
   npx wrangler d1 create kanarra-heights-orders-v2-stage
   npx wrangler d1 create kanarra-heights-orders-v2
   cp wrangler.jsonc wrangler.stage.jsonc
   cp wrangler.jsonc wrangler.production.jsonc
   ```

4. Set the corresponding `d1_databases[0].database_id` in each copy to the UUID printed by Wrangler. In the staging copy set both Worker `name` and D1 `database_name` to `kanarra-heights-orders-v2-stage`, and use a separate rate limit namespace such as `1002`. In the staging copy add the following top-level property.

   ```json
   "routes": [{ "pattern": "orders-preview.kanarrahomestead.com", "custom_domain": true }]
   ```

   Leave production without a `routes` property for now. Both configurations keep `workers_dev` and `preview_urls` disabled.
5. Apply the checked-in migrations.

   ```sh
   npx wrangler d1 migrations apply DB --remote --config wrangler.stage.jsonc
   npx wrangler d1 migrations apply DB --remote --config wrangler.production.jsonc
   ```

## 2. Configure Access and Resend

1. In **Cloudflare Zero Trust → Access controls → Applications**, add a **Self-hosted** app for the whole staging hostname `orders-preview.kanarrahomestead.com`. Configure the production Access app during the cutover window because applying its policy earlier could affect the existing proxied hostname.
2. Add an **Allow** policy scoped to the exact staff email addresses. Select an identity provider or Cloudflare One-time PIN, and record each app's **Application Audience (AUD)**. Record the full team URL, e.g. `https://your-team.cloudflareaccess.com`. The Worker checks the JWT signature, issuer, audience, expiration and staff allowlist on every dashboard request.
3. In **Resend → Domains**, confirm the sender's domain is verified. Use a sending API key restricted to the verified domain if available, and set the sender to a mailbox on that domain. Use a bakery inbox for admin notifications. Rotate the V2 key independently of the key used by V1.
4. Deploy staging and the un-routed production Worker. Both databases start with no published markets.

   ```sh
   npx wrangler deploy --config wrangler.stage.jsonc
   npx wrangler deploy --config wrangler.production.jsonc

   for key in ACCESS_TEAM_URL ACCESS_AUD ADMIN_EMAILS FROM_EMAIL ADMIN_NOTIFY_EMAIL RESEND_API_KEY; do
     npx wrangler secret put "$key" --config wrangler.stage.jsonc
   done
   ```

   Use the staging app's Access audience for these commands. `ADMIN_EMAILS` is a comma-separated list of allowed staff email addresses. For staging, use bakery-controlled email addresses and synthetic order details. `MOCK_EMAIL` and `LOCAL_ADMIN` are local-only demo bindings and should be absent in both deployed Workers. Check that `VENMO_USERNAME` matches the bakery account.

## 3. Rehearse

1. Open staging as an allowed staff user. Create a synthetic draft, add at least two sample flavors, copy a menu into a second date, and publish a market with a limit of one. Test checkout, both delivered Resend messages, sold-out rendering, order tracking and closing ordering. Use controlled inboxes. Check that an unauthenticated visitor cannot load staging and an unlisted identity cannot open the dashboard.
2. For a migration rehearsal, use mock order rows in an isolated local D1 or the protected staging database. Keep live order exports out of staging, version control, email and logs.
3. Gather the real flavor library and first market details for the cutover. Confirm the actual market address, hours, prices, limits and bakery photos before publishing. V2 accepts market pickup. Shipping orders and other historical fulfillment details are preserved in the archive and can still be fulfilled using their original records.

## 4. Export and import legacy orders

Schedule the cutover between market cycles where possible. At the start, use a reversible maintenance control on V1 to freeze new orders and changes, then verify the Vercel hostname and every public V1 order endpoint are frozen. Leave V2 ordering closed. Reconcile outstanding orders and confirm whether any must still be fulfilled. They appear in **Legacy orders**, and existing commitments need to be deducted from any new market's available inventory before opening it.

On an authorized machine with `psql` and Python 3, open a private shell. Load the Supabase connection parameters through an approved read-only Postgres profile and use the secure Supabase direct or session-pooler connection with TLS. Keep credentials out of shell history and the repository. The export reads the real `public.orders` schema at runtime and preserves every field, including V1 order references and addresses.

```sh
umask 077
archive_dir="$(mktemp -d)"
PGCLIENTENCODING=UTF8 psql -X -qAt -v ON_ERROR_STOP=1 \
  -f scripts/legacy-export.sql > "$archive_dir/orders.jsonl" &&
python3 scripts/prepare-legacy.py "$archive_dir/orders.jsonl" "$archive_dir/checked"
```

Cross-check the count in `checked/manifest.json` with `SELECT count(*) FROM public.orders;` while V1 is frozen. Keep the private export as a backup. The import upserts by original ID, compares every archived payload and timestamp with its source record, and aborts if the counts or records disagree. Repeating the same import is safe. The archive does not issue emails or reserve V2 inventory.

```sh
npx wrangler d1 execute DB --remote --config wrangler.production.jsonc \
  --file "$archive_dir/checked/import.sql"
npx wrangler d1 execute DB --remote --config wrangler.production.jsonc \
  --command 'SELECT count(*) AS legacy_orders FROM legacy_orders'
```

Check the reported count against the manifest. For a local rehearsal, run the import with `--local` against a fresh, separately persisted D1, then use `wrangler d1 execute DB --local --file "$archive_dir/checked/verify.sql" --json` with the same persistence directory. Save the JSON output and run `python3 scripts/verify-legacy.py "$archive_dir/checked/manifest.json" results.json`. The remote Wrangler file import returns execution metadata, so the SQL import itself contains the content assertions.

If the export, import, or reconciliation fails, keep V2 closed and investigate before moving DNS. Delete temporary copies according to the bakery's data retention policy and keep any retained backups encrypted and access-controlled.

## 5. Switch the hostname

1. In Zero Trust, create the production Self-hosted Access app for `orders.kanarrahomestead.com` with path `/admin*`. Verify it matches bare `/admin` and paths beneath it. Keep `/order` and `/api/order` public. Apply the same staff-only policy and use this app's separate audience when setting production secrets.

   ```sh
   for key in ACCESS_TEAM_URL ACCESS_AUD ADMIN_EMAILS FROM_EMAIL ADMIN_NOTIFY_EMAIL RESEND_API_KEY; do
     npx wrangler secret put "$key" --config wrangler.production.jsonc
   done
   ```

2. In `wrangler.production.jsonc`, add the following top-level property.

   ```json
   "routes": [{ "pattern": "orders.kanarrahomestead.com", "custom_domain": true }]
   ```

3. Once the owner approves the DNS change, remove or replace the conflicting `orders` DNS record as required by Cloudflare Workers Custom Domains. Deploy the production configuration with `npx wrangler deploy --config wrangler.production.jsonc`. In **Workers & Pages → Worker → Settings → Domains & Routes**, confirm the Custom Domain and certificate are active.
4. Verify `https://orders.kanarrahomestead.com/order` serves V2 over HTTPS. In a fresh browser, verify that `/admin` prompts for Access and a permitted user reaches the dashboard. Open **Legacy orders** and spot-check order references, dates and fulfillment details against the export.
5. Enter or verify the real market draft. Open ordering after the production hostname, inventory, order confirmation email flow and staff access have been verified. Check **Orders & baking** after the first orders and verify payment and pickup status reflect actual reconciliation.

## Rollback

Close V2 ordering first and retain its database. If needed, detach the Worker Custom Domain, restore the saved Vercel DNS record, and revert the cutover Access policy if it would block the original Vercel sign-in. Disabling the cutover maintenance control reopens V1 once the old hostname and TLS respond as expected. Both systems retain their orders. Reconcile all orders accepted by V2 during the cutover before accepting overlapping market inventory on V1.

Queued confirmations retry every ten minutes subject to backoff. Staff can see pending confirmations in the order cards. Resend's idempotency window is finite. For a long provider outage, check Resend delivery history and contact customers as needed.
