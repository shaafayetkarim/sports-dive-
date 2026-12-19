# Implementation Plan: Phone-Verified Orders to Shopify + Meta CAPI

For: Antigravity (AI coding agent) working inside the existing Next.js + Shopify headless repo.

## 1. Goal

Today the customer is sent to Shopify's hosted checkout. Shopify then fires Purchase events to Meta automatically, so fake or unconfirmed orders pollute CAPI.

New behaviour:

1. The customer fills a **custom checkout form inside the Next.js app**.
2. The order is saved in **our own database** as `PENDING`. Nothing goes to Shopify or Meta as a purchase.
3. An admin **phones the customer** to verify.
4. On **Confirm**, the server creates the order in Shopify (Admin API) and sends the **Purchase** event to Meta CAPI using the tracking data captured at submit time.
5. On **Cancel / No answer**, nothing is sent anywhere.

Verification is by **phone call only**. There is no OTP, no SMS, no email verification.

## 2. Rules for the agent

- **Do not rewrite the project.** Extend the existing code. Reuse existing folder structure, ORM, auth, UI components, styling, and naming conventions.
- **Step 0 (discovery) comes first.** Do not write code until you have answered the questions in section 3.
- If something here conflicts with how the codebase already works, follow the codebase and note the deviation in the final summary.
- All Shopify Admin, Meta CAPI, and DB writes happen **server-side only**. No tokens in client code.
- Never read tracking data (fbp, fbc, IP, user agent) from the admin's request at confirm time. Always read it from the saved order.
- Make every change small and reviewable. One phase per commit.

**Naming and types rule (highest priority).** Every field, variable, type, enum, function, file, route, and environment variable name in this plan is a **logical placeholder** that describes meaning only. It is not a required name. Use the names and data types the project already has.

- If the project already has an equivalent (for example `phone` instead of `phoneRaw`, `total_price` as a Decimal, snake_case columns, a plain string `status` instead of an enum), keep the existing name and type exactly. Do not rename, retype, or "clean up" anything that exists.
- Follow the project's conventions for casing (camelCase or snake_case), ID type (cuid, uuid, int, ObjectId), money type and unit, date type, enum style, file and folder names, API response shape, and error handling.
- Add a new field only when no existing field serves the purpose. Name it in the project's own style and give it a type that matches its neighbouring fields.
- Never change the type of an existing column or variable. If an existing type truly blocks the feature, stop and report it instead of migrating.
- Fill the name mapping table in section 6.5 during Step 0 and use those names in all code.

## 3. Step 0: Discovery checklist

Inspect the repo and write down the answers before coding:

1. What is the database and ORM (Prisma, Drizzle, Mongoose, Supabase, other)? Is there already an Order or Customer model?
2. How is the current checkout started? Find where the cart is turned into a Shopify checkout URL or `cartCreate` redirect, and what the Storefront API client looks like.
3. How is the cart stored (context, zustand, cookie, Shopify cart ID)? What shape do cart lines have (variant ID, quantity, price)?
4. Is there an existing admin area or auth (NextAuth, Clerk, custom, none)? How are admin routes protected?
5. Where is the Meta Pixel loaded today? Which events are fired and where (`fbq` calls)?
6. Is there already a Meta CAPI call, a Shopify Admin API client, or a webhook handler?
7. Which Next.js version and router (App Router or Pages Router)? Use the matching conventions below.
8. Which store currency does Shopify use (assumed BDT)?

Output a short list of findings together with the name mapping table from section 6.5, then proceed.

## 4. Target architecture

```
Customer browser                    Next.js server                      External
----------------                    --------------                      --------
Pixel: PageView, ATC, IC
Custom checkout form ---POST--->    /api/orders
                                    validate + price re-check
                                    save Order (PENDING)
                                    + fbp, fbc, IP, UA, URL
Thank-you page, fires Lead

Admin dashboard (/admin/orders)
  calls customer by phone
  [Confirm] ---POST--->             /api/admin/orders/:id/confirm
                                    1. atomic lock
                                    2. Shopify orderCreate  --------->  Shopify Admin API
                                    3. Meta Purchase (CAPI) --------->  Meta Graph API
                                    4. mark CONFIRMED / sync flags
  [Cancel] / [No answer]            status change only

Cron /api/cron/sync-retries         retries failed Shopify or Meta syncs
```

## 5. Order status flow

```
PENDING ──> CONFIRMING ──> CONFIRMED
   │            │
   │            └──> (on failure) back to PENDING with error saved
   ├──> NO_ANSWER ──> PENDING (retry call) / CANCELLED
   └──> CANCELLED
```

- `PENDING`: submitted, waiting for a call.
- `NO_ANSWER`: called, no pickup. Can be called again.
- `CONFIRMING`: transient lock state while the server talks to Shopify and Meta.
- `CONFIRMED`: verified by phone and the Shopify order exists.
- `CANCELLED`: rejected, fake, or customer declined.

Shopify sync and Meta sync are tracked by **separate fields** (section 6), so a Meta failure never causes a second Shopify order.

## 6. Data model changes

Adapt types to the ORM found in Step 0. The names and types below are placeholders that describe meaning only. Use the project's existing names, casing, and types for anything it already has (see the naming and types rule in section 2). If an Order model already exists, **add the missing fields instead of creating a duplicate model**.

### 6.1 Order

| Field | Type | Notes |
|---|---|---|
| id | string (cuid/uuid) | Primary key. Used in `event_id`. |
| orderNumber | int, auto-increment, unique | Short human number for the admin to read to the customer. |
| status | enum OrderStatus | PENDING, NO_ANSWER, CONFIRMING, CONFIRMED, CANCELLED |
| customerName | string | |
| phoneRaw | string | Exactly as typed. |
| phoneNormalized | string, indexed | Digits only with country code, e.g. `8801XXXXXXXXX`. Used for hashing, duplicate checks, rate limits. |
| email | string, nullable | Optional field on the form. |
| address | string | Street address. |
| city / district | string | Match whatever the shipping form needs. |
| country | string, default `BD` | |
| note | string, nullable | Customer note. |
| items | JSON | Array of line items, see 6.2. Snapshot, not a live reference. |
| subtotal | integer (or Decimal) | Store money consistently with existing code. Prefer integer minor units, or Decimal. Never float. |
| shippingFee | integer / Decimal | |
| total | integer / Decimal | Computed on the server. |
| currency | string, default `BDT` | |
| paymentMethod | string, default `COD` | |
| fbp | string, nullable | Raw `_fbp` cookie value. Not hashed. |
| fbc | string, nullable | Raw `_fbc` cookie value. Not hashed. |
| clientIp | string, nullable | Customer's IP at submit time. |
| userAgent | string, nullable | Customer's UA at submit time. |
| sourceUrl | string, nullable | Page URL at submit time. |
| consentMarketing | boolean, nullable | Only if the store requires cookie consent. |
| callAttempts | int, default 0 | Incremented on each logged call. |
| lastCallAt | DateTime, nullable | |
| callNotes | string / JSON, nullable | Free-text notes or an array of `{at, by, outcome, note}`. |
| confirmedAt | DateTime, nullable | Set when verification succeeds. This is the Meta `event_time` source. |
| confirmedBy | string, nullable | Admin user ID or name. |
| cancelReason | string, nullable | |
| shopifyOrderId | string, nullable, unique | Shopify GID. Presence means the Shopify order already exists. |
| shopifyOrderName | string, nullable | e.g. `#1042`. |
| shopifySyncStatus | enum: NONE, SYNCED, FAILED | Default NONE. |
| shopifySyncError | string, nullable | |
| metaEventId | string, unique | Set to `order_<id>` at creation. |
| metaSyncStatus | enum: NONE, SENT, FAILED | Default NONE. |
| metaEventSentAt | DateTime, nullable | |
| metaSyncError | string, nullable | |
| syncAttempts | int, default 0 | For the retry job. |
| createdAt / updatedAt | DateTime | |

Indexes: `phoneNormalized`, `status`, `createdAt`, `shopifyOrderId`.

### 6.2 Line item JSON shape

```ts
type OrderItem = {
  variantId: string;        // Shopify variant GID, gid://shopify/ProductVariant/...
  productId?: string;       // Shopify product GID
  title: string;            // snapshot
  variantTitle?: string;    // snapshot
  sku?: string;
  quantity: number;         // int >= 1
  unitPrice: number;        // same money type as Order, price at submit time
  imageUrl?: string;
};
```

### 6.3 Shared TypeScript types

Reuse existing types where they exist and extend them in the project's own style. The block below is illustrative only. Do not copy its names or shapes over existing ones:

```ts
export type OrderStatus = "PENDING" | "NO_ANSWER" | "CONFIRMING" | "CONFIRMED" | "CANCELLED";
export type SyncStatus = "NONE" | "SYNCED" | "FAILED"; // Shopify
export type MetaSyncStatus = "NONE" | "SENT" | "FAILED";

export type CreateOrderInput = {
  customerName: string;
  phone: string;
  email?: string;
  address: string;
  city: string;
  note?: string;
  items: { variantId: string; quantity: number }[]; // prices are NOT accepted from the client
  turnstileToken?: string;
  honeypot?: string;
};
```

Validate input with the schema library already in the repo (zod if present).

### 6.4 Migration

- Generate a migration that only **adds** columns, enums, and indexes.
- Backfill: if old orders exist, set `shopifySyncStatus = SYNCED` and `metaSyncStatus = SENT` so the retry job never touches them.
- Do not drop, rename, or change the type of existing columns or variables.

### 6.5 Name mapping table (required)

Before writing code, fill this table for every field, type, helper, route, and environment variable the work touches, and include it in the Step 0 report. The rows below are examples of the format. Action is one of: use existing, add new (named in the project's style), or not needed.

| Placeholder in this plan | Name in the project | Existing data type | Action |
| --- | --- | --- | --- |
| phoneNormalized | e.g. `mobile_no` | e.g. String | add new, named in the project's style |
| total | e.g. `total_price` | e.g. Decimal | use existing |
| status | e.g. `order_status` | e.g. String | use existing, add new values only if missing |

## 7. Phone normalization (Bangladesh)

If the project already has a phone helper, reuse it and keep its name. Otherwise create one helper in the existing `lib/` or `utils/` folder:

```ts
export function normalizeBdPhone(input: string): string | null {
  let d = input.replace(/\D/g, "");
  if (d.startsWith("8801") && d.length === 13) return d;
  if (d.startsWith("01") && d.length === 11) return "88" + d;
  if (d.startsWith("1") && d.length === 10) return "880" + d;
  return null; // invalid
}
```

The form rejects invalid numbers. Store both `phoneRaw` and `phoneNormalized`. All hashing, duplicate checks, and rate limits use `phoneNormalized`.

## 8. Customer side changes

### 8.1 Checkout form page

- Replace the current "go to Shopify checkout" action with a link to a new internal page (e.g. `/checkout`) containing the custom form.
- Fields: name, phone, address, city, optional email, optional note. Show the cart summary and total.
- Add a hidden honeypot field and Cloudflare Turnstile (or the equivalent already used in the project).
- Submit to `POST /api/orders`. Disable the button while submitting to prevent double submits.
- On success, clear the cart, redirect to `/thank-you?o=<orderNumber>`.
- Keep the old Shopify checkout code behind a feature flag (`USE_CUSTOM_CHECKOUT=true`) so it can be rolled back.

### 8.2 Pixel events (browser)

- Keep `PageView`, `ViewContent`, `AddToCart`, `InitiateCheckout` as they are.
- On the thank-you page fire **`Lead`** (or custom `OrderPlaced`), **never `Purchase`**.
- If a `Lead` is also sent through CAPI, use the same `event_id` in both for deduplication (optional).
- Search the repo for any existing `fbq('track', 'Purchase')` and remove or guard it.

### 8.3 fbc cookie middleware

If there is no middleware, add one (merge with the existing one if present). When the URL has `fbclid` and the `_fbc` cookie is missing or has a different fbclid, set:

`_fbc = fb.1.<Date.now()>.<fbclid>` with `maxAge` 90 days, `path=/`, `sameSite=lax`, `secure`. Keep the `fbclid` case exactly as received.

## 9. API endpoints

Use the router style found in Step 0. Paths below are App Router style and are placeholders: follow the project's existing route naming, folder layout, and response and error format.

### 9.1 `POST /api/orders` (public)

1. Validate body with schema. Reject if the honeypot is filled or Turnstile fails.
2. Normalize the phone. Reject if invalid.
3. Rate limit by IP and by `phoneNormalized` (e.g. 3 orders per hour per phone). Use the existing rate-limit tool if there is one, otherwise a simple DB count.
4. **Re-price on the server**: fetch each variant's current price and availability from the Shopify Storefront API. Never trust prices sent by the browser. Compute subtotal, shipping fee, total.
5. Duplicate check: same `phoneNormalized` with a `PENDING` order in the last N hours (configurable). Either block or flag it for the admin.
6. Capture tracking data: `_fbp` and `_fbc` cookies, `x-forwarded-for` (first value, prefer the IPv6 address if present), `user-agent`, and `referer` or a `sourceUrl` field in the body.
7. Create the Order with `status = PENDING`, `metaEventId = order_<id>`.
8. Return `{ orderNumber }`.

### 9.2 Admin endpoints (all behind existing admin auth)

- `GET /api/admin/orders?status=&q=&page=`: list with filters (status, phone search, date range).
- `GET /api/admin/orders/:id`: detail.
- `POST /api/admin/orders/:id/call-log`: body `{ outcome: "NO_ANSWER" | "SPOKE" , note }`. Increments `callAttempts`, sets `lastCallAt`, appends to `callNotes`. If outcome is `NO_ANSWER`, set status `NO_ANSWER`.
- `POST /api/admin/orders/:id/cancel`: body `{ reason }`. Allowed from `PENDING` or `NO_ANSWER`. Status becomes `CANCELLED`. Sends nothing anywhere.
- `PATCH /api/admin/orders/:id`: edit name, address, items, note **only while status is PENDING or NO_ANSWER** (customers often change details on the call). Recompute the total on the server when items change.
- `POST /api/admin/orders/:id/confirm`: the core flow, see section 10.

### 9.3 `POST /api/admin/orders/:id/retry-sync`

Manual button for orders where `shopifySyncStatus` or `metaSyncStatus` is `FAILED`. Calls the same sync functions as the cron job.

### 9.4 `GET /api/cron/sync-retries`

Protected by `CRON_SECRET` header. Picks `CONFIRMED` orders with failed syncs and `syncAttempts < 5`. Runs the missing steps only. See section 11.

## 10. Confirm algorithm

Put the logic in a service module (e.g. `lib/orders/confirmOrder.ts`) so the endpoint, the retry button, and the cron job share it.

```
confirmOrder(orderId, adminId):

  1. LOCK (atomic):
     updateMany where { id, status in [PENDING, NO_ANSWER] }
       set { status: CONFIRMING, confirmedBy: adminId }
     if count == 0 -> return 409 "already processed"

  2. SHOPIFY (skip if order.shopifyOrderId already set):
     call orderCreate (see 10.1)
     on userErrors / HTTP error:
        set status = PENDING, shopifySyncStatus = FAILED, shopifySyncError = message
        return error to admin (the order is not lost, they can click Confirm again)
     on success:
        save shopifyOrderId, shopifyOrderName, shopifySyncStatus = SYNCED,
        confirmedAt = now, status = CONFIRMED

  3. META (skip if metaSyncStatus == SENT):
     build Purchase event from the SAVED order (see 10.2)
     on failure: metaSyncStatus = FAILED, metaSyncError = message
                 (order stays CONFIRMED, cron will retry)
     on success: metaSyncStatus = SENT, metaEventSentAt = now

  4. return summary to the admin UI
```

Important: once the Shopify order exists, a Meta failure must **never** roll back or recreate the Shopify order.

### 10.1 Shopify `orderCreate`

- Use the Admin GraphQL API with a custom app token that has `write_orders` (plus `read_orders`, `read_products` if needed). Token only in server env.
- Check the API version in use in the repo. `orderCreate` must exist in that version. If it does not, use `draftOrderCreate` then `draftOrderComplete` with payment pending.
- Map fields:
  - `lineItems`: `variantId` + `quantity` (and a price override only if the confirmed price differs from the Shopify price).
  - `shippingAddress`, `billingAddress`: from the order. Include `phone`.
  - `phone`, `email` (optional), `currency`.
  - `financialStatus: PENDING` for COD.
  - `tags`: `["COD", "phone-verified", "custom-checkout"]`.
  - `note`: include our `orderNumber` and the customer note.
  - `options`: `inventoryBehaviour: DECREMENT_OBEYING_POLICY`, `sendReceipt: false`, `sendFulfillmentReceipt: false`.
  - `customAttributes` or note attributes: store our internal order ID so Shopify orders can be traced back.
- Always handle `userErrors` in the response, not only HTTP errors.

### 10.2 Meta CAPI Purchase

Build with the saved order only:

```ts
{
  event_name: "Purchase",
  event_time: Math.floor(Date.now() / 1000),   // confirmation time, must be within 7 days
  event_id: order.metaEventId,                  // stable, order_<id>
  action_source: "website",
  event_source_url: order.sourceUrl,
  user_data: {
    ph: [sha256(order.phoneNormalized)],
    em: order.email ? [sha256(lowercaseTrim(order.email))] : undefined,
    fn / ln: optional, hashed, lowercase
    external_id: [sha256(order.id)],
    fbp: order.fbp ?? undefined,                // NOT hashed
    fbc: order.fbc ?? undefined,                // NOT hashed
    client_ip_address: order.clientIp ?? undefined,   // NOT hashed
    client_user_agent: order.userAgent ?? undefined,  // NOT hashed
  },
  custom_data: {
    currency: order.currency,
    value: order.total,                         // number in major units, not minor units
    content_type: "product",
    content_ids: items.map(i => numeric variant or product ID),
    num_items: totalQuantity,
  },
}
```

Rules:

- Hash only: phone, email, names, and other personal identifiers. Do not hash fbp, fbc, IP, or user agent.
- Omit missing fields. Never send empty strings or fake values.
- If the order is older than 7 days from the confirmation moment, the event time is still "now", but log a warning. Never backdate beyond what Meta accepts.
- Support `META_TEST_EVENT_CODE` env var: when set, add `test_event_code` to the request body.
- Use a short timeout and capture Meta's error message for `metaSyncError`.

## 11. Retry job

- Query: `status = CONFIRMED` and (`shopifySyncStatus = FAILED` or `metaSyncStatus = FAILED`) and `syncAttempts < 5`.
- For each: run only the missing step. If `shopifyOrderId` exists, skip Shopify. If `metaSyncStatus = SENT`, skip Meta.
- Increment `syncAttempts`. After 5 failures leave the flags as FAILED and show a red badge in the dashboard.
- Trigger with Vercel Cron or whatever scheduler the project already uses, every 10 to 15 minutes.
- Meta events for orders confirmed more than 7 days ago are skipped and marked `FAILED` with a clear error.

## 12. Admin dashboard

Build inside the existing admin area and reuse its table, button, and layout components.

- **Orders list**: columns for order number, time, customer, phone (tap-to-call `tel:` link), city, total, status badge, call attempts, sync badges (Shopify, Meta).
- **Filters**: status tabs (Pending, No answer, Confirmed, Cancelled), phone search, date range.
- **Order detail drawer or page**: customer data, editable items and address (while not confirmed), call log timeline, tracking data summary (show whether fbp, fbc, IP exist), Shopify order link, Meta sync state with the error message if any.
- **Actions**: Call (tel link), Log call outcome, Confirm, Cancel with reason, Retry sync.
- Confirm button: show a confirmation dialog with the final total, disable while the request is in flight, handle a 409 gracefully ("already processed").
- Highlight duplicate or suspicious orders (same phone with multiple pending orders).

## 13. Environment variables

Add to `.env.example` (do not commit real values):

```
SHOPIFY_STORE_DOMAIN=
SHOPIFY_ADMIN_ACCESS_TOKEN=
SHOPIFY_ADMIN_API_VERSION=
META_PIXEL_ID=
META_CAPI_ACCESS_TOKEN=
META_TEST_EVENT_CODE=          # only during testing
TURNSTILE_SECRET_KEY=
NEXT_PUBLIC_TURNSTILE_SITE_KEY=
CRON_SECRET=
USE_CUSTOM_CHECKOUT=true
```

The names above are placeholders. Use the project's existing environment variable names wherever they already exist, and name new ones in the same style.

## 14. Security and privacy

- Admin routes must use the project's existing admin auth. If none exists, add a minimal protected layer and flag it in the summary.
- Public `POST /api/orders` accepts no prices and no status from the client.
- Do not log full phone numbers or tokens in plain text server logs.
- If the store needs cookie consent, only save `fbp`/`fbc` and send them when consent is true.
- Sanitize all text fields before display in the admin UI.

## 15. Implementation order

Work in these phases. Each phase must run and build before the next starts.

1. **Discovery**: answer section 3, report findings.
2. **Schema and types**: migration, enums, TS types, phone helper.
3. **Order creation API**: validation, re-pricing, tracking capture, anti-spam, duplicate check.
4. **Customer checkout page**: custom form, thank-you page, `Lead` event, removal of any browser `Purchase`, fbc middleware, feature flag.
5. **Shopify service**: Admin API client and `createShopifyOrder`, tested against a dev store.
6. **Meta service**: `sendPurchaseEvent` with hashing helpers and test event code.
7. **Confirm service and endpoint**: atomic lock, step skipping, error states.
8. **Admin dashboard**: list, detail, call log, cancel, confirm, edit.
9. **Retry job and manual retry button.**
10. **QA pass** against section 16.

## 16. Acceptance tests

1. Submitting the form creates a `PENDING` order with `fbp`, `fbc`, IP, UA, and source URL saved. No order appears in Shopify. No Purchase appears in Meta Events Manager.
2. A tampered request with a lower price still saves the correct server-computed total.
3. Invalid phone numbers, honeypot hits, and more than 3 orders per hour per phone are rejected.
4. Logging "no answer" increments call attempts and shows `NO_ANSWER`. The order can be called again and confirmed later.
5. Cancel changes status only. Nothing reaches Shopify or Meta.
6. Confirm creates exactly one Shopify order with the right items, address, phone, COD pending status, and tags. Inventory decrements.
7. Confirm sends exactly one Purchase to Meta (check Test Events with `META_TEST_EVENT_CODE`). `fbp`, `fbc`, `ph`, IP, and UA are listed as received. The event uses the customer's IP and UA, not the admin's.
8. Double-clicking Confirm, or two admins clicking at once, produces one Shopify order and one Meta event (the second call gets 409).
9. If Meta is down, the order is still `CONFIRMED` with `metaSyncStatus = FAILED`, and the retry job sends it later without creating another Shopify order.
10. If Shopify fails, the order returns to `PENDING` with an error shown, and nothing is sent to Meta.
11. **Duplicate Purchase check**: after an API-created order, check Events Manager. If Shopify's own Meta channel also fires a Purchase, report it so we can disconnect that channel's pixel or drop our CAPI call.
12. `next build` passes, lint passes, and the old Shopify checkout still works when `USE_CUSTOM_CHECKOUT=false`.

Also verify that no existing column, variable, or type was renamed or retyped, and that the migration only adds.

## 17. Final report expected from the agent

When finished, return:

- A list of files created and changed, plus the final mapping table of plan names to the names actually used.
- The migration name and how to run it.
- Any deviations from this plan, with reasons.
- Open issues, especially the result of acceptance test 11.
- Manual setup steps (Shopify custom app scopes, env vars, cron schedule, Meta test event code).
