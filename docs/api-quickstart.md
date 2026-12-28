# API quickstart: create a Product and install the widget

Create a Product, allow its domains and read its **widget key** and **form key**
with plain HTTP, without opening the dashboard. This works the same on the hosted tier and on a
self-hosted installation; only the base URL changes. It needs no Stripe, hosted
API or other external service.

The full machine-readable contract is [openapi.json](openapi.json) (OpenAPI
3.1). The live spec for your installation is `$SUPPORTSEAL_URL/api/openapi.json`
(public, no token needed; its server default is already your installation's
address). Other guides: [api-tokens.md](api-tokens.md) (token lifecycle and error
reference), [widget-integration.md](widget-integration.md) (the snippet in
depth), [add-product.md](add-product.md) (the dashboard path, plus email setup).

You need `curl` 7.76 or newer (for `--fail-with-body`), [`jq`](https://jqlang.github.io/jq/)
(it only saves you copying ids by hand), and a Workspace **admin** account to
create the token.

## 0. Set your variables

```sh
# Hosted tier:
export SUPPORTSEAL_URL=https://dashboard.supportseal.app
# Self-hosted: your installation's public URL (its NEXT_PUBLIC_APP_URL). No trailing slash:
# "$SUPPORTSEAL_URL//api/products" answers a 308 redirect that curl does not follow without -L.
# export SUPPORTSEAL_URL=https://support.example.com

export SUPPORTSEAL_TOKEN=ss_live_...   # created in step 1
```

Check the URL before you go further. The live spec needs no token:

```sh
curl --fail-with-body -sS "$SUPPORTSEAL_URL/api/openapi.json" | jq -e '.info.title, .servers[0].variables.baseUrl.default'
```

It prints `"SupportSeal Workspace API"` and your own base URL.

## 1. Create an API token (a human does this, in the dashboard)

1. Sign in as a Workspace admin and open **Settings → API tokens**.
2. Choose **Create token**. Enter a **Name** (for example `Provisioning script`), optionally an
   **Expires** date, leave **Permissions** as they start (this guide needs
   them), and choose **Create token**.
3. Copy the token (`ss_live_…`) now. It is shown **once**; only its hash is
   stored, so a lost token cannot be recovered. Revoke it and create another.

Tokens **cannot be created through the API**, on purpose. Minting a token needs
a signed-in human admin; if a token could mint tokens, one leaked token would
let an attacker create copies that survive its revocation. Likewise, writes
never accept a browser session cookie, only a token. A token acts for the whole
Workspace and can never see another one. Details: [api-tokens.md](api-tokens.md).

Check that the token works. It lists the Workspace's Products (`{"products":[]}`
while there are none):

```sh
curl -sS "$SUPPORTSEAL_URL/api/products" -H "Authorization: Bearer $SUPPORTSEAL_TOKEN"
```

```json
{ "products": [] }
```

To see which Workspace the token acts in and which scopes it holds, ask
`/api/v1/whoami`. Any valid token may call it:

```sh
curl -sS "$SUPPORTSEAL_URL/api/v1/whoami" -H "Authorization: Bearer $SUPPORTSEAL_TOKEN"
```

```json
{
  "workspace": { "id": "9b2d4c1e-7a3f-4e8b-9c1d-2f6a8e0b4d17", "name": "Acme Support" },
  "token": { "id": "c4e8a2f0-1b3d-4f5a-8e7c-6d9b0a2e4f81", "name": "Provisioning script", "scopes": ["products:write"], "expiresAt": null }
}
```

The `/api/v1` endpoints accept only the `Authorization` header, never a
dashboard session cookie.

## 2. Create the Product

Only `name` is required. `primaryColor` defaults to `#2563eb` and accepts `#rgb`
or `#rrggbb`. `supportEmail` is the public address your customers write to, with
the dashboard's rules: trimmed, lower-cased, never the Product's generated
forwarding address. Blank or `null` stores none; send `{"supportEmail":null}` in a
`PATCH` later to remove it. `greeting` (`PATCH` only) is the plain-text greeting
the widget shows in a new chat: at most 240 characters on 3 lines; blank or
`null` restores the built-in one.

```sh
# responses carry keys; only write them to a private file
install -m 600 /dev/null product.json && \
curl --fail-with-body -sS -X POST "$SUPPORTSEAL_URL/api/products" \
  -H "Authorization: Bearer $SUPPORTSEAL_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"Acme App","primaryColor":"#7367f0"}' -o product.json; cat product.json
export PRODUCT_ID=$(jq -r '.id // empty' product.json)
: "${PRODUCT_ID:?Product was not created; see the error above}"
```

`--fail-with-body` makes curl exit non-zero on any `4xx`/`5xx` and still save the
error body. If `product.json` holds an error instead of a Product, `PRODUCT_ID`
is empty and the second line stops with a message (in a script with `set -e` it
aborts the script): fix the request using the [error table](#errors) before going
on.

`201 Created`, with a `Location: /api/products/<id>` header and the Product:

```json
{
  "id": "3f6c0a52-0b1e-4c52-9d1c-5f0e7a8f1c11",
  "name": "Acme App",
  "archived": false,
  "primaryColor": "#7367f0",
  "supportEmail": null,
  "greeting": null,
  "domains": [],
  "widgetKey": "pk_AbCdEfGhIjKlMnOpQrStUvWxYz012345",
  "formKey": "fk_ZyXwVuTsRqPoNmLkJiHgFeDcBa987654",
  "inboundEmail": "k7m2q9x4@in.supportseal.app",
  "escalation": { "enabled": true, "afterMinutes": 20 },
  "diagnosticsEnabled": false,
  "identityVerification": { "secretSet": true }
}
```

You can also pass `domains` here (hostnames or URLs, reduced to the hostname)
and `includeSiblings: true`; step 3 does the same on an existing Product. Each
domain list takes at most 100 entries.

## 3. Allow the site's domains

The widget loads only on allowed hostnames. `PATCH` **edits**: `addDomains` adds,
`removeDomains` removes, omitted fields stay as they are, and all changes in one
request apply together or not at all. `includeSiblings: true` also allows the
apex/`www.` counterpart of each added domain, like the dashboard's checkbox.

```sh
curl --fail-with-body -sS -X PATCH "$SUPPORTSEAL_URL/api/products/$PRODUCT_ID" \
  -H "Authorization: Bearer $SUPPORTSEAL_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"addDomains":["acme.example"],"includeSiblings":true}'
```

`200 OK` returns the whole Product:

```json
{
  "id": "3f6c0a52-0b1e-4c52-9d1c-5f0e7a8f1c11",
  "name": "Acme App",
  "archived": false,
  "primaryColor": "#7367f0",
  "supportEmail": null,
  "greeting": null,
  "domains": ["acme.example", "www.acme.example"],
  "widgetKey": "pk_AbCdEfGhIjKlMnOpQrStUvWxYz012345",
  "formKey": "fk_ZyXwVuTsRqPoNmLkJiHgFeDcBa987654",
  "inboundEmail": "k7m2q9x4@in.supportseal.app",
  "escalation": { "enabled": true, "afterMinutes": 20 },
  "diagnosticsEnabled": false,
  "identityVerification": { "secretSet": true }
}
```

Entries match the **exact hostname**: `acme.example` does not cover
`www.acme.example` (hence `includeSiblings`), and `*.acme.example` covers
subdomains but not `acme.example`. `localhost` works without being listed only
while the server runs in development (`next dev`); a production build (Docker,
`npm run start`) needs `"addDomains":["localhost"]` first.

To replace one hostname with another, send both in one request, for example
`{"addDomains":["app.acme.example"],"removeDomains":["www.acme.example"]}`. The
same hostname in both lists is a `400 invalid_request` (`"x" cannot be both added and
removed.`, field `removeDomains`); to remove and re-add a hostname, make two
calls. A request that changes nothing (an empty body, only empty lists, or
`includeSiblings` alone) is also rejected with `400 invalid_request`.

## 4. Read the keys

Every Product has two keys, both in the responses above. To read them later,
from any machine with a token:

```sh
if install -m 600 /dev/null product.json && \
   curl --fail-with-body -sS "$SUPPORTSEAL_URL/api/products/$PRODUCT_ID" \
  -H "Authorization: Bearer $SUPPORTSEAL_TOKEN" -o product.json; then
  cat product.json
  export WIDGET_KEY=$(jq -r '.widgetKey // empty' product.json)
  export FORM_KEY=$(jq -r '.formKey // empty' product.json)
  : "${WIDGET_KEY:?No widget key; see the error above}"
else
  unset WIDGET_KEY FORM_KEY
  echo "Product read failed; retry before using a key." >&2
  false  # nonzero status for set -e scripts; does not close an interactive shell
fi
```

`GET /api/products` lists every Product with its keys.

| Key | Field | Used for | Where it lives |
| --- | --- | --- | --- |
| **Widget key** (`pk_…`) | `widgetKey` | The chat widget's `data-key` (step 5). | In your page source. It is public and grants no access to conversations or Workspace data. |
| **Form key** (`fk_…`) | `formKey` | Your own contact form: a server-side handler posts a visitor's message to `POST /api/widget/form` with the key in an `x-ss-form-key` header and gets a Conversation (see below). | On your server only, never in page HTML. Possession authorises posting, so anyone who has it can create Conversations; rotate it in the dashboard if it leaks. |

Treat the **token** as the secret, not the widget key. An archived Product still
appears in `GET` responses with `"archived": true`, but its keys stop working
(the widget probe below answers `404`, and form posts are rejected).

`formKey` is `null` for a Product created before form keys existed. Products
created through the API always have one. A missing key can only be generated by a
Workspace admin in the dashboard (Product settings, **Verified customers**), not through the API.

If the widget key is abused or leaked, rotate it. The old key stops working on
every widget route at once (there is no grace period), so update the `data-key`
in your snippet straight after. Visitors keep their open chats, and a live-update
stream that is already open runs until it reconnects. Every call rotates again, so
after a timeout read the Product to see the current key before you retry — a read can race a rotation that is still in flight, so if the Product still shows the old key, wait briefly and read again before retrying or embedding a key. The call takes no
body, needs the `products:write` scope, and answers `409 conflict` for an archived
Product:

```sh
if install -m 600 /dev/null product.json && \
   curl --fail-with-body -sS -X POST "$SUPPORTSEAL_URL/api/products/$PRODUCT_ID/widget-key/rotate" \
  -H "Authorization: Bearer $SUPPORTSEAL_TOKEN" -o product.json; then
  NEW_KEY=$(jq -r '.widgetKey // empty' product.json)
  : "${NEW_KEY:?Rotation response had no widgetKey; see product.json. WIDGET_KEY is unchanged}"
  export WIDGET_KEY=$NEW_KEY
else
  echo "Rotation call failed; WIDGET_KEY is unchanged. A timeout may still have rotated the key server-side — and can complete after you look: read the Product, and if it still shows the old key, read it again after a short wait before retrying or embedding a key." >&2
  false  # nonzero status for set -e scripts; does not close an interactive shell
fi
```

To use the form key (skip this if you only want the widget), post from your
server. `email` and `message` are required; `name` and `subject` are optional:

```sh
curl --fail-with-body -sS -X POST "$SUPPORTSEAL_URL/api/widget/form" \
  -H "content-type: application/json" -H "x-ss-form-key: $FORM_KEY" \
  -d '{"email":"visitor@example.com","name":"Sam","subject":"Login issue","message":"I cannot log in since yesterday."}'
```

The response carries the Conversation's `ticketRef` for your confirmation
screen. This endpoint predates the Workspace API and has its own, simpler error
shape (an unknown, rotated or archived-Product key answers `404`). On the
hosted Free plan, once a Workspace's 7-day grace period after going over its
monthly allowance ends, the form answers `402` with
`{"error":"service_paused","message":"…"}` until the Workspace upgrades; show the `message` to your visitor. Self-hosted installs
never return it.

## 5. Embed the widget and check the allowlist

The snippets below use two placeholders: `WIDGET_SERVER_URL` is your
`$SUPPORTSEAL_URL` (the widget server, never your own site's URL) and `WIDGET_KEY` is
the `widgetKey` from step 4. This prints the plain tag with both filled in from
your environment, so a self-hosted install cannot ship the hosted URL by mistake:

```sh
printf '<script async src="%s/widget.js" data-key="%s"></script>\n' "$SUPPORTSEAL_URL" "$WIDGET_KEY"
```

Plain HTML, just before `</body>` on each page:

```html
<script
  async
  src="WIDGET_SERVER_URL/widget.js"
  data-key="WIDGET_KEY"
></script>
```

Next.js (App Router), rendered once in the root layout:

```jsx
"use client";

import Script from "next/script";

export default function SupportWidget() {
  return (
    <Script
      id="support-widget-script"
      src="WIDGET_SERVER_URL/widget.js"
      data-key="WIDGET_KEY"
    />
  );
}
```

For plain React, identifying signed-in users, and one codebase serving several
sites, see [widget-integration.md](widget-integration.md).

Prove the allowlist before you deploy. The widget boots by calling this public
endpoint, so a `200` here means the widget will load on that hostname:

```sh
curl -fsS "$SUPPORTSEAL_URL/api/widget/config?key=$WIDGET_KEY&host=www.acme.example"
curl -sS  "$SUPPORTSEAL_URL/api/widget/config?key=$WIDGET_KEY&host=other.example.net"
```

```json
{ "name": "Acme App", "color": "#7367f0", "availability": "LIVE" }
```

The probe has three outcomes (this public endpoint predates the Workspace API and
has its own, simpler error shape):

| Response | Meaning | Fix |
| --- | --- | --- |
| `200` with the Product's public configuration | The hostname is allowed; the widget will load. (`availability` depends on your Workspace.) | None. |
| `403 {"error":"origin_not_allowed"}` | The key is valid but the hostname is not on the allowlist. | Add the exact hostname with `addDomains` (step 3). |
| `404 {"error":"not_found"}` | The key is unknown, does not start with `pk_`, is unset (`$WIDGET_KEY` empty), or belongs to an **archived** Product. | Re-read the key (step 4); check `archived` in the `GET` response. |

Probe `acme.example` and `www.acme.example` separately: they are distinct entries.

## 6. Reply to a conversation

A token with `conversations:reply` can answer a customer, and one with
`conversations:write` can add a note or change status and tags. Set
`CONVERSATION_ID` to the Conversation's id. Sending a reply needs an
`Idempotency-Key` (1-128 characters of `A-Za-z0-9_-`), so a retry after a
timeout cannot email the customer twice:

```sh
curl -sS -X POST "$SUPPORTSEAL_URL/api/v1/conversations/$CONVERSATION_ID/messages" -H "Authorization: Bearer $SUPPORTSEAL_TOKEN" -H "Idempotency-Key: reply-2026-10-31-001" -H "Content-Type: application/json" -d '{"kind":"reply","body":"Thanks for reaching out. The fix is live; please refresh and tell us if it persists."}'
```

The `201` response shows how the reply travelled. `delivery.state` is `sent`
(emailed), `not_applicable` (a chat-only reply, or a note) or `failed` (the
email could not be sent; the reply is stored and the failure is recorded in the
dashboard):

```json
{
  "id": "5d1f7c3a-92b4-4e6d-8a10-3b7c9e2f4a68",
  "conversationId": "e0a4b6c8-1d2f-4a35-9c7e-8b1d3f5a7c92",
  "kind": "reply",
  "body": "Thanks for reaching out. The fix is live; please refresh and tell us if it persists.",
  "author": { "type": "token", "id": "c4e8a2f0-1b3d-4f5a-8e7c-6d9b0a2e4f81", "name": "Support agent" },
  "attachments": [],
  "delivery": { "state": "sent" },
  "createdAt": "2026-10-31T04:12:09.000Z"
}
```

Sending the same key and body again returns the stored response with
`Idempotent-Replayed: true`; the same key with a different body is
`409 idempotency_conflict`. A reply to a Closed Conversation reopens it, and
replies answer `402 service_paused` while a Free-plan Workspace is paused and
`409 conflict` when the Conversation's Product is archived (notes still work). The inbox shows the reply as `Support agent (API)`.

Close a Conversation and tag it in one call; either both changes apply or
neither does:

```sh
curl -sS -X PATCH "$SUPPORTSEAL_URL/api/v1/conversations/$CONVERSATION_ID" -H "Authorization: Bearer $SUPPORTSEAL_TOKEN" -H "Content-Type: application/json" -d '{"status":"CLOSED","addTags":["billing"]}'
```

### Draft a reply for a human to send

Instead of answering the customer yourself, a token with
`conversations:write` can leave a draft for a person to review. The
Conversation then shows a **Draft** marker in the inbox and the text waits in
the reply box, where a member edits it and presses Send. Nothing reaches the
customer, so no `Idempotency-Key` is needed:

```sh
curl -sS -X PUT "$SUPPORTSEAL_URL/api/v1/conversations/$CONVERSATION_ID/draft" -H "Authorization: Bearer $SUPPORTSEAL_TOKEN" -H "Content-Type: application/json" -d '{"kind":"reply","body":"Thanks for the details. We reset the session on our side; please sign in again and tell us if it persists."}'
```

The answer is the stored draft. Each Conversation has one draft, shared by
the Workspace: a `PUT` replaces whatever was there, including a member's unsent
text, and sending from the dashboard deletes it.

```json
{
  "conversationId": "e0a4b6c8-1d2f-4a35-9c7e-8b1d3f5a7c92",
  "kind": "reply",
  "body": "Thanks for the details. We reset the session on our side; please sign in again and tell us if it persists.",
  "author": { "type": "token", "id": "c4e8a2f0-1b3d-4f5a-8e7c-6d9b0a2e4f81", "name": "Support agent" },
  "createdAt": "2026-11-02T09:40:12.000Z",
  "updatedAt": "2026-11-02T09:41:00.000Z"
}
```

Read it back (or see what a member is typing; drafts autosave) with `GET`,
which answers `404 not_found` when there is no draft, and discard it with
`DELETE`, which answers `204` either way. `GET /api/v1/conversations?hasDraft=false`
lists the Conversations still waiting for one.

```sh
curl -sS "$SUPPORTSEAL_URL/api/v1/conversations/$CONVERSATION_ID/draft" -H "Authorization: Bearer $SUPPORTSEAL_TOKEN"
curl -sS -o /dev/null -w '%{http_code}\n' -X DELETE "$SUPPORTSEAL_URL/api/v1/conversations/$CONVERSATION_ID/draft" -H "Authorization: Bearer $SUPPORTSEAL_TOKEN"
```

## 7. Work the inbox

Step 6 assumed you already had `$CONVERSATION_ID`. A token with
`conversations:read` can list the Workspace's Conversations — the same list the
dashboard inbox shows, oldest last message first (a new message moves a
Conversation to the end, so while you page it can appear again on a later
page: dedupe by `id`). The default permission picks include it, because
`conversations:reply` and `conversations:write` both imply it.

```sh
curl -sS "$SUPPORTSEAL_URL/api/v1/conversations?status=OPEN&limit=2" \
  -H "Authorization: Bearer $SUPPORTSEAL_TOKEN"
```

`200 OK` returns one page of Conversations and the cursor for the next:

```json
{
  "items": [
    {
      "id": "e0a4b6c8-1d2f-4a35-9c7e-8b1d3f5a7c92",
      "ticket": "SS-12",
      "productId": "7b2d9f41-3c58-4e0a-b6d1-9a4e2c8f5017",
      "contactId": "a91c3e5f-7d02-4b68-8f14-2e6a0c9d3b75",
      "status": "OPEN",
      "channel": "EMAIL",
      "subject": "Login issue",
      "lastMessageAt": "2026-11-02T09:41:00.000Z",
      "tags": ["billing"],
      "hasDraft": false,
      "createdAt": "2026-11-01T08:12:00.000Z",
      "updatedAt": "2026-11-02T09:41:00.000Z"
    },
    {
      "id": "c3d94e60-8e5a-4f2b-9d31-0f7a5b1c6e84",
      "ticket": "SS-13",
      "productId": "7b2d9f41-3c58-4e0a-b6d1-9a4e2c8f5017",
      "contactId": "b62d8f4a-1c9e-4a73-8d52-9f3b7a1e5c06",
      "status": "PENDING",
      "channel": "CHAT",
      "subject": null,
      "lastMessageAt": "2026-11-02T10:03:00.000Z",
      "tags": [],
      "hasDraft": true,
      "createdAt": "2026-11-01T11:45:00.000Z",
      "updatedAt": "2026-11-02T10:03:00.000Z"
    }
  ],
  "nextCursor": "eyJpZCI6ImMzZDk0ZTYwLThlNWEtNGYyYi05ZDMxLTBmN2E1YjFjNmU4NCIsImNyZWF0ZWRBdCI6IjIwMjYtMTEtMDFUMTE6NDU6MDAuMDAwWiJ9.dVRkw4y6LpHsFqN2zE8OxzJmTuWc9bAgK1hR5Yo0fDg"
}
```

Each item is the same Conversation shape as the `PATCH` response in step 6.
Filters combine freely and match the dashboard's inbox filters:

| Parameter | Narrows to | Notes |
| --- | --- | --- |
| `status` | `OPEN`, `PENDING` or `CLOSED` | Omit it for every status. |
| `productId` | One Product's Conversations | An id that is unknown **or from another Workspace** answers `404 not_found`, never a quiet empty list. |
| `contactId` | One Contact's Conversations | Same rule: an unknown or foreign id answers `404`. |
| `tag` | Conversations carrying a tag | The name is trimmed and lower-cased like a tag write, so `Billing` and `billing` match the same tag. A tag no Conversation carries yields an empty `items` array. |
| `q` | The inbox search | Subject, ticket reference (`SS-12`, `#12`, `12`), the contact's name or email, and any message body — within this Workspace only. |
| `updatedAfter` | Conversations updated strictly after it | An ISO 8601 timestamp, for polling. |

An unknown query parameter is a `400 invalid_request` that names it
(`details[].field`), so a misspelling (`statues`) cannot silently widen a list.

A filter that matches nothing answers an empty page, not an error — `items`
is `[]` and `nextCursor` is `null`, so there is no next page to ask for. This
Workspace has no Conversation tagged `urgent` yet:

```sh
curl -sS "$SUPPORTSEAL_URL/api/v1/conversations?tag=urgent&limit=2" \
  -H "Authorization: Bearer $SUPPORTSEAL_TOKEN"
```

```json
{
  "items": [],
  "nextCursor": null
}
```

A page carries at most `limit` Conversations — default 25, maximum 100, and a
larger value is a `400 invalid_request`, not a silent cap. There is no total
count. While `nextCursor` is a string, another page exists; pass it back as
`cursor`, with the same filters, to continue:

```sh
curl -sS "$SUPPORTSEAL_URL/api/v1/conversations?status=OPEN&limit=2&cursor=$NEXT_CURSOR" \
  -H "Authorization: Bearer $SUPPORTSEAL_TOKEN"
```

The cursor is opaque and signed. It works only for this Workspace, this
endpoint and the same filters (you may change `limit` between pages); one
reused with different filters — or minted by another Workspace, or tampered
with or truncated — answers `400 invalid_cursor`, and so does garbage. An
empty `cursor` counts as no cursor, so forwarding an unset variable on the
first page is safe. Start again from the first page instead of editing a
cursor.

When you already know the id, the Conversation is also there on its own, in
exactly the list item's shape — one parser handles both:

```sh
curl -sS "$SUPPORTSEAL_URL/api/v1/conversations/$CONVERSATION_ID" \
  -H "Authorization: Bearer $SUPPORTSEAL_TOKEN"
```

An unknown id and one from another Workspace answer the same `404 not_found`.

The Messages come separately, oldest first — the customer's opening message
first, your newest reply last — with the same `limit`/`cursor` pagination as
the list:

```sh
curl -sS "$SUPPORTSEAL_URL/api/v1/conversations/$CONVERSATION_ID/messages?limit=50" \
  -H "Authorization: Bearer $SUPPORTSEAL_TOKEN"
```

`200 OK` returns the thread so far:

```json
{
  "items": [
    {
      "id": "f52a9e31-c48b-4d07-9a6e-1b8d4f0a3c57",
      "conversationId": "e0a4b6c8-1d2f-4a35-9c7e-8b1d3f5a7c92",
      "kind": "customer",
      "body": "I cannot sign in since this morning — the page says invalid credentials.",
      "author": { "type": "customer", "id": null, "name": null },
      "attachments": [],
      "delivery": { "state": "not_applicable" },
      "createdAt": "2026-11-01T08:12:00.000Z"
    },
    {
      "id": "8d3f6b0a-5c1e-4f2a-9b7d-6e8a1c3f5d92",
      "conversationId": "e0a4b6c8-1d2f-4a35-9c7e-8b1d3f5a7c92",
      "kind": "reply",
      "body": "We reset something on our side that was rejecting valid passwords. Please try again and tell us if it persists.",
      "author": { "type": "token", "id": "c4e8a2f0-1b3d-4f5a-8e7c-6d9b0a2e4f81", "name": "Support agent" },
      "attachments": [],
      "delivery": { "state": "sent" },
      "createdAt": "2026-11-02T09:41:00.000Z"
    }
  ],
  "nextCursor": null
}
```

Each Message is the same shape the `POST` in step 6 returns: `kind` is
`customer`, `reply` or `note`, and `author.type` says who wrote it
(`customer`, `user` for a dashboard agent, `token` for something written
through this API). `delivery.state` comes from the Workspace's delivery
ledger: an emailed reply reads `sent`, or `failed` when the email could not
be sent. While an emailed reply has no recorded outcome yet it reads
`queued`; after 10 minutes without one it reads `failed`, because the outcome
was never confirmed. The customer may still have that email, so check your
mail provider's log before sending the reply again. Everything else — a chat-only reply, a note, a customer message —
reads `not_applicable`.

A thread cursor works only for that Conversation: it is signed over the
Workspace, the endpoint and the Conversation id, so replaying it against
another Conversation answers `400 invalid_cursor`, like every other wrong
cursor. `limit` defaults to 25 here too; there is no total count.

The `tag` filter above and a `PATCH`'s `addTags` and `removeTags` both match
exact stored names, and the tags endpoint lists them (`conversations:read`
again):

```sh
curl -sS "$SUPPORTSEAL_URL/api/v1/tags" \
  -H "Authorization: Bearer $SUPPORTSEAL_TOKEN"
```

`200 OK` returns the Workspace's tag names, alphabetical:

```json
{
  "items": [
    { "id": "3f8b1c6a-9d24-4e7f-8a15-2c6d0b4e9f31", "name": "billing" },
    { "id": "d47c9e2f-6b18-4a03-8f52-9d1e7a5c3b08", "name": "vip" }
  ],
  "nextCursor": null
}
```

A tag is created on first use — the `PATCH` in step 6 created `billing` —
and stays in this list even after no Conversation carries it any more;
removing a tag from every Conversation does not delete it. Names are
trimmed and lower-cased on write (`Billing` and `billing` are the same tag),
unique within the Workspace and at most 40 characters. This list is the
vocabulary: a name that is not in it yet simply gets created by the next
`addTags`, and the `tag` filter with a name nothing carries answers an empty
page (the `urgent` example above). `limit` and `cursor` work here too, with
no other parameters to combine them with.

## 8. Look up the contact

Every Conversation carries the `contactId` of the person it belongs to. The
contact endpoints read that person (the `contacts:read` scope, which the
dashboard's permission picker starts with):

```sh
curl -sS "$SUPPORTSEAL_URL/api/v1/contacts?email=Dana@Example.TEST" \
  -H "Authorization: Bearer $SUPPORTSEAL_TOKEN"
```

```json
{
  "items": [
    {
      "id": "a91c3e5f-7d02-4b68-8f14-2e6a0c9d3b75",
      "name": "Dana Fisher",
      "email": "dana@example.test",
      "blocked": false,
      "createdAt": "2026-10-28T09:41:00.000Z"
    }
  ],
  "nextCursor": null
}
```

The `email` filter is an exact match, not a search: addresses are stored
lower-cased, so any case spelling finds the same Contact (the curl above used
mixed case). The filter accepts the same address shapes the Workspace itself
accepts — a customer can submit `a@b..com` in the chat widget or the contact
form, store it, and search for it — and a stored value has no strict mailbox
shape, so treat `email` in responses as an opaque string. A value that is not
an address shape the Workspace accepts is a `400 invalid_request`. There is no
length limit on top of the shape, because inbound email stores parsed senders
as-is: a sender longer than the widget's 254-character bound is a stored,
searchable Contact like any other, and a well-shaped address nobody carries
answers an empty `items` array. Anonymous chat visitors have `email: null`,
and the filter never matches them; they appear in the unfiltered list like
anyone else.

With the id (set `CONTACT_ID` to the Contact's id), read the Contact on its
own, in exactly the list item's shape:

```sh
curl -sS "$SUPPORTSEAL_URL/api/v1/contacts/$CONTACT_ID" \
  -H "Authorization: Bearer $SUPPORTSEAL_TOKEN"
```

```json
{
  "id": "a91c3e5f-7d02-4b68-8f14-2e6a0c9d3b75",
  "name": "Dana Fisher",
  "email": "dana@example.test",
  "blocked": false,
  "createdAt": "2026-10-28T09:41:00.000Z"
}
```

An unknown `contactId` and one from another Workspace answer the same `404
not_found`. The list paginates with the same `limit`/`cursor` contract as
every other list, oldest first; a cursor is signed over the Workspace, this
endpoint and the email filter, so reusing it with a different filter is a
`400 invalid_cursor`. To see the person's Conversations, filter the inbox
list by `contactId` (step 7).

## 9. Block a spammer

`PATCH` a Contact with `blocked` to stop a sender. This needs the
`contacts:write` scope (**Block customers** in the token permission picker; not in the default set):

```sh
curl -sS -X PATCH "$SUPPORTSEAL_URL/api/v1/contacts/$CONTACT_ID" \
  -H "Authorization: Bearer $SUPPORTSEAL_TOKEN" -H "Content-Type: application/json" -d '{"blocked":true}'
```

The answer is the Contact with `"blocked": true`. From then on their email,
contact form posts and widget messages are dropped silently: no bounce, no
error, nothing in the inbox. `{"blocked":false}` lifts the block.

## 10. Delete a conversation

Spam and test threads can be deleted for good. This needs a token with the
`conversations:delete` scope (**Delete conversations** in the token
permission picker, also part of **Full access**; it is not in the default set):

```sh
curl -sS -o /dev/null -w '%{http_code}\n' -X DELETE "$SUPPORTSEAL_URL/api/v1/conversations/$CONVERSATION_ID" \
  -H "Authorization: Bearer $SUPPORTSEAL_TOKEN"
```

`204` means it is gone, with its messages, notes, tags and attachments; a
Contact left with no other Conversation goes too. It cannot be undone, and
the ticket number is never reused. Deleting the same id again answers `404
not_found`, so a retry after a lost response can treat `404` as done.

## 11. Change a Product's other settings

Besides name, colour, support email, greeting and domains, the same `PATCH`
changes the settings an agent usually manages. All changes in one request apply
together or not at all.

- `escalation` turns the unanswered-request alert email on or off
  (`enabled`) and sets how long a new conversation may wait for a first reply
  (`afterMinutes`, 5 to 1440). Omitted parts stay as they are.
- `archived: true` archives the Product: its widget, form and inbound address
  stop taking new messages and history is kept. `false` brings it back.

```sh
curl --fail-with-body -sS -X PATCH "$SUPPORTSEAL_URL/api/products/$PRODUCT_ID" \
  -H "Authorization: Bearer $SUPPORTSEAL_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"escalation":{"enabled":true,"afterMinutes":30}}'
```

Every Product response carries `inboundEmail`, the address that customer mail
(or your support address's forward) goes to. A Product created before inbound
addresses existed has `null`; this call allocates one and returns the Product
(it changes nothing when the Product already has one):

```sh
curl --fail-with-body -sS -X POST "$SUPPORTSEAL_URL/api/products/$PRODUCT_ID/inbound-email" \
  -H "Authorization: Bearer $SUPPORTSEAL_TOKEN"
```

`diagnosticsEnabled` is read-only here. Browser diagnostics are switched on in
the dashboard, because enabling them records which person took on the
disclosure duties, and a token is not a person. Rotating the form key is
dashboard-only for now. Product responses carry the form key (keep it on your
server, see step 4) but never the identity secret; that has its own
permission (step 13).

## 12. Get notified with webhooks

Instead of polling, let SupportSeal call your agent the moment a customer
writes. This needs a token with **Manage webhooks** (`webhooks:write`; listing
needs `webhooks:read`). Your receiver must be reachable over `https` at a public
address: SupportSeal refuses `http`, loopback, private-network and cloud
metadata addresses, checks them again on every delivery and never follows a
redirect.

```sh
install -m 600 /dev/null webhook.json && \
curl --fail-with-body -sS -X POST "$SUPPORTSEAL_URL/api/v1/webhooks" \
  -H "Authorization: Bearer $SUPPORTSEAL_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"url":"https://agent.acme.example/hooks/supportseal","events":["message.received"],"description":"Support agent"}' -o webhook.json
export WEBHOOK_ID=$(jq -r '.id // empty' webhook.json)
export WEBHOOK_SECRET=$(jq -r '.secret // empty' webhook.json)
```

`201 Created` returns the endpoint with its signing secret. This is the only
time the secret is shown:

```json
{
  "id": "6b0f8e21-4c3a-4d9e-b1f7-2a5c8d0e9f13",
  "url": "https://agent.acme.example/hooks/supportseal",
  "description": "Support agent",
  "events": ["message.received"],
  "enabled": true,
  "disabledReason": null,
  "createdAt": "2026-12-05T09:00:00.000Z",
  "updatedAt": "2026-12-05T09:00:00.000Z",
  "secret": "whsec_Qm9vbXNoYWthbGFrYUJvb21zaGFrYWxha2FCb29tc2g"
}
```

There are two events. `message.received` fires for every customer message (chat,
email or contact form), the first one included. `conversation.created` fires once,
for the first message of a new conversation. Each delivery is a `POST` with this
body:

```text
{ "id": "evt_…", "type": "message.received", "createdAt": "…", "apiVersion": "2026-12-05",
  "workspaceId": "…", "data": { "conversation": { "id": "…", "ticket": "SS-42", "productId": "…",
  "contactId": "…", "status": "OPEN", "channel": "CHAT", "subject": null, "createdAt": "…" },
  "message": { "id": "…", "body": "…", "channel": "CHAT", "attachmentCount": 0, "createdAt": "…" } } }
```

It also carries three headers: `SupportSeal-Event` (the type),
`SupportSeal-Delivery` (unique per delivery) and
`SupportSeal-Signature: t=<unix seconds>,v1=<hex>`. Check the signature before
you trust the body. `v1` is HMAC-SHA256 of `<t>.<raw body>` with the secret.
Reject a `t` older than 5 minutes, and compare in constant time:

```text
const [t, v1] = header.split(",").map((part) => part.split("=")[1] ?? "");
const expected = crypto.createHmac("sha256", secret).update(`${t}.${rawBody}`).digest("hex");
const fresh = Math.abs(Date.now() / 1000 - Number(t)) < 300;
const wellFormed = /^[0-9a-f]{64}$/.test(v1); // timingSafeEqual throws on unequal lengths
const valid = fresh && wellFormed && crypto.timingSafeEqual(Buffer.from(v1, "hex"), Buffer.from(expected, "hex"));
```

Answer with any `2xx` status. The sender allows 5 seconds to connect, then 10
seconds for your response headers, 15 seconds in all; a `2xx` counts as soon as
its headers arrive, so acknowledge first and do slow work afterwards. Anything
else is retried after about 30
seconds, 2 minutes, 10 minutes, 1 hour, 6 hours and 24 hours, then dropped.
Delivery is at-least-once, so ignore a `SupportSeal-Delivery` you have already
handled. An endpoint whose deliveries all fail for 3 days is switched off, and
`disabledReason` says why. Then use the API to read what you missed
(`GET /api/v1/conversations?updatedAfter=…`, step 7).

Manage endpoints with the same token:

```sh
curl --fail-with-body -sS "$SUPPORTSEAL_URL/api/v1/webhooks" -H "Authorization: Bearer $SUPPORTSEAL_TOKEN"
curl --fail-with-body -sS "$SUPPORTSEAL_URL/api/v1/webhooks/$WEBHOOK_ID" -H "Authorization: Bearer $SUPPORTSEAL_TOKEN"
curl --fail-with-body -sS -X PATCH "$SUPPORTSEAL_URL/api/v1/webhooks/$WEBHOOK_ID" \
  -H "Authorization: Bearer $SUPPORTSEAL_TOKEN" -H "Content-Type: application/json" \
  -d '{"enabled":true,"events":["conversation.created","message.received"]}'
curl --fail-with-body -sS -X POST "$SUPPORTSEAL_URL/api/v1/webhooks/$WEBHOOK_ID/rotate-secret" \
  -H "Authorization: Bearer $SUPPORTSEAL_TOKEN"
curl --fail-with-body -sS -o /dev/null -w '%{http_code}\n' -X DELETE "$SUPPORTSEAL_URL/api/v1/webhooks/$WEBHOOK_ID" \
  -H "Authorization: Bearer $SUPPORTSEAL_TOKEN"
```

A rotated secret applies at once, so update your receiver straight after.
A Workspace can have up to 10 endpoints. Creating and rotating can't be safely
repeated with an `Idempotency-Key`, because the stored response would hold the
secret. If a create times out, list the endpoints and delete any duplicate.

Self-hosted: a receiver on your own network is refused unless its host name is
listed in `WEBHOOK_ALLOWED_HOSTS`. Secrets are stored encrypted, under
`WEBHOOK_SECRET_KEY` if set, otherwise under a key derived from
`BETTER_AUTH_SECRET`. If you change whichever of these is in use, rotate every
endpoint's secret afterwards.

## 13. Set up verified identity

If your app passes signed user ids to the widget's `identify()` (see
docs/widget-integration.md), each Product needs an identity secret on your
server. `identityVerification.secretSet` on every Product response tells you
whether one exists. To create or replace it, the token needs **Rotate identity
secrets** (`products:secrets`). No preset includes it, not even Full access:
tick it on its own, and only on a token you trust with secrets.

```sh
install -m 600 /dev/null identity-secret.json && \
curl --fail-with-body -sS -X POST "$SUPPORTSEAL_URL/api/v1/products/$PRODUCT_ID/rotate-identity-secret" \
  -H "Authorization: Bearer $SUPPORTSEAL_TOKEN" -o identity-secret.json
```

The answer is the only place the secret is ever shown:

```json
{
  "productId": "3f6c0a52-0b1e-4c52-9d1c-5f0e7a8f1c11",
  "identitySecret": "is_Qm9vbXNoYWthbGFrYUJvb21zaGFrYWxha2FCb29tc2g"
}
```

Store it in your backend's secrets, never in browser code, then delete the
file. The new secret applies at once: hashes signed with the old one stop
verifying on the visitor's next `identify()`, so deploy it straight after. An
archived Product answers `409 conflict`. Like webhook secrets, this call can't
be safely repeated with an `Idempotency-Key`. Every call is recorded in the
Workspace's API audit log (ids only, never the secret).

## Errors

Every failure from the API has one JSON shape. Branch on `code`, never on
`message`:

```json
{
  "error": {
    "code": "invalid_request",
    "message": "Product name must be between 1 and 60 characters.",
    "details": [{ "field": "name", "message": "Product name must be between 1 and 60 characters." }]
  }
}
```

| Status | `code` | Meaning | Fix |
| --- | --- | --- | --- |
| 400 | `invalid_request` | Body is not JSON, is over 64 KiB, has an unknown field, a domain list longer than 100 entries, a bad value, the same domain in `addDomains` and `removeDomains`, or (`PATCH`) changes nothing. `details[].field` names the field when one is at fault (not for invalid JSON or an oversized body). | Fix the named field and resend. |
| 400 | `invalid_cursor` | The `cursor` is not one this Workspace minted for this endpoint and filter set: garbage, tampered or truncated, from another Workspace, or reused with different filters. | Send back the previous response's `nextCursor` unchanged, with the same filters (step 7); otherwise start again from the first page. |
| 401 | `unauthorized` | Token missing, malformed, unknown, revoked or expired (all look identical), or a write came without a token. Carries `WWW-Authenticate: Bearer` (except for a cookie read that is not signed in). | Send `Authorization: Bearer $SUPPORTSEAL_TOKEN`; if it was revoked or expired, create a new token (step 1). |
| 403 | `insufficient_scope` | The token lacks the scope the call needs (`products:write` for Products, `conversations:read` for reading Conversations, their Messages and the Workspace's tags, `conversations:reply` for replies, `conversations:write` for notes, status and tags, `contacts:read` for Contacts). The admin picks a token's permissions when creating it, so this usually means a preset or pick without that permission (Read only and Support agent cannot change Products). | Check the token's `scopes` with `GET /api/v1/whoami` or its **Can:** line in **Settings → API tokens**, then have an admin tick the missing permission with **Edit permissions** there (the token keeps its secret and gets it on its next request). |
| 403 | `forbidden` | A signed-in session that is not a Workspace admin (reads with a cookie only). | Use an admin account, or a token. |
| 402 | `service_paused` | `POST …/messages` with `kind: "reply"` while a Free-plan Workspace has used its monthly allowance. Nothing was stored. Notes keep working. | Show the `message` to your user; the Workspace must upgrade or wait for the next period. |
| 404 | `not_found` | The id does not exist or belongs to another Workspace (indistinguishable). | Check the id and that the token belongs to the right Workspace. |
| 409 | `conflict` | `addDomains` names a domain already allowed, or `removeDomains` one that is not; or `POST …/messages` with `kind: "reply"` for a Conversation whose Product is archived (the reply would bounce). Nothing was applied or stored. The check is best-effort under concurrent requests (see below). | For domains: drop the entry or `GET` the Product to see its current domains. For a reply in an archived Product: ask a Workspace Admin to unarchive the Product, or send a note instead. |
| 409 | `product_limit_reached` | `POST /api/products` when the Workspace already has 100 Products (archived ones count). Nothing was created. | Retrying will not help. Archive-and-recreate does not help either; create further Products in the dashboard, which has no cap. |
| 409 | `idempotency_conflict` | The `Idempotency-Key` was already used with a different body, method or path. | Use a new key for a new request; resend the identical request to get the stored answer. |
| 409 | `idempotency_in_flight` | A request with the same key is still running. Carries `Retry-After`. | Wait `Retry-After` seconds and send the same request again. |
| 429 | `rate_limited` | 20 failed token attempts from your IP in a minute, more than 30 writes per minute with this token, or on `/api/v1` more than 120 reads per minute with this token or 300 requests per minute from your IP. | Wait `Retry-After` seconds (60), then retry. |
| 500 | `internal_error` | The server could not complete the request (an unexpected failure; the message is generic and the detail is only in the server log). Any endpoint can return it. | Retry with backoff; check the server logs if it persists. |

A method a route does not have returns `405` from the framework with no JSON
body.

## Retries, idempotency and limits

- **`PATCH` is safe to retry** after a timeout. If the first attempt succeeded,
  the retry returns `409 conflict` for a domain that is now present (or absent):
  that means the change is already in place. `GET` the Product to confirm. The
  `409` check is best-effort under concurrent requests: two simultaneous requests
  adding the same domain can both succeed, and the data stays consistent (a domain
  is stored once per Product).
- **Replies are idempotent when you send a key.** `POST …/messages` with `kind: "reply"` requires an
  `Idempotency-Key` (400 without one); notes and `PATCH /api/v1/conversations/{id}` accept one. A key is remembered
  for 24 hours. Replaying it with the same request returns the stored response plus `Idempotent-Replayed: true`
  and sends nothing again. Reuse a key only to retry the same request. Replies are limited to 20 per minute per token.
- **`POST /api/products` is not idempotent** and has no idempotency key. After a timeout, call
  `GET /api/products` and look for the name before posting again, or you create a
  duplicate.
- **A Workspace can hold at most 100 Products through the API** (`POST`
  answers `409 product_limit_reached` beyond that); the dashboard has no such cap.
  It is an abuse guard for leaked tokens, and the same on self-hosted deployments.
- Retry `429` (after `Retry-After`) and `5xx` with backoff. Do not retry other
  `4xx`; fix the request.
- **Limits:** 30 writes (`POST`/`PATCH`) per minute per token, and 20 failed
  token attempts per minute per client IP. On `/api/v1`, reads are also limited
  to 120 per minute per token, and all requests to 300 per minute per client IP.
  Successful reads of `/api/products` are not rate-limited.
  Limits are in-process, so a multi-process self-hosted deployment enforces them
  per process.
- Responses are `Cache-Control: private, no-store`.

## Using this from a coding agent

Give the agent these facts and nothing more; it needs no dashboard access once a
human has created the token.

- **Credential:** the token in the environment variable `SUPPORTSEAL_TOKEN`,
  the server in `SUPPORTSEAL_URL`. Never write the token into a file that is committed,
  a prompt, a log or client-side code; `ss_live_` is a fixed prefix so secret
  scanners can find leaks. If a token leaks, revoke it in **Settings → API
  tokens**.
- **Contract:** `GET $SUPPORTSEAL_URL/api/openapi.json` (no token needed, ETag-revalidated,
  CORS-open; the same file as [openapi.json](openapi.json) with the server
  default set to the address you called, so it works unchanged on any
  installation). Every request sends
  `Authorization: Bearer $SUPPORTSEAL_TOKEN`; bodies are JSON with
  `Content-Type: application/json`.
- **Flow:** `POST /api/products` (body `{"name": …}`), then
  `PATCH /api/products/{id}` with `{"addDomains": […], "includeSiblings": true}`,
  then `GET /api/products/{id}` to read `widgetKey` (and `formKey` for a contact
  form), then put the widget key in the snippet (step 5). To work the inbox:
  `GET /api/v1/conversations` (step 7) to find a Conversation,
  `GET /api/v1/conversations/{id}/messages` (step 7) to read the thread, then
  `POST /api/v1/conversations/{id}/messages` (step 6) to reply, or
  `PUT /api/v1/conversations/{id}/draft` (step 6) to leave a draft reply for a
  human to review and send.
- **Success:** `POST` returns `201`, `PATCH` and `GET` return `200`, the body's
  `domains` array contains every hostname you sent, and
  `GET $SUPPORTSEAL_URL/api/widget/config?key=<widgetKey>&host=<hostname>` returns
  `200` for each hostname (`403` means that hostname is not allowed, `404` means
  the key is wrong or its Product is archived).
  Each probe also shows up under **Install** in the Product settings
  (hostname and last-seen time only; refused hostnames get an **Allow** button),
  which is the quickest way to see what a deployed site is actually sending.
- **Failure:** branch on `error.code`. Stop and report on `unauthorized`,
  `insufficient_scope` and `forbidden`; do not retry them. Retry `rate_limited`
  after `Retry-After` and `internal_error` with backoff. On a timed-out `POST`,
  list Products before posting again.
- **Scope:** the token acts in its own Workspace only: it can create and edit
  Products, list, read, reply to, note and retag Conversations (steps 6-7) and
  read Contacts (step 8). It cannot read or create other tokens, or anything
  in another Workspace. A token keeps exactly the scopes an admin gave it:
  one minted before a scope was added never gains it on its own, so those
  calls answer `403 insufficient_scope`. Check the token's `scopes` with
  `GET /api/v1/whoami` first; if a scope you need is missing, a human has to
  add it with **Edit permissions** in **Settings → API tokens** (the API
  cannot change tokens; the token keeps its secret and gets the new scope on
  its next request).

## Self-hosted notes

- A self-hosted installation serves exactly one Workspace, so a token always
  works on that Workspace's Products and there is nothing to select.
- `SUPPORTSEAL_URL` is the public origin you set as `NEXT_PUBLIC_APP_URL`; use it
  without a trailing slash. See [self-hosting.md](self-hosting.md).
- Run the server behind a reverse proxy: the failed-token limit keys on the
  client IP the proxy reports (the last `X-Forwarded-For` entry, or
  `TRUSTED_PROXY_HEADER` when set) and is skipped when none is available; see
  [self-hosting.md](self-hosting.md#trusted-client-ip-header-trusted_proxy_header).
