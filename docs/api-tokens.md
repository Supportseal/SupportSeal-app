# API tokens

API tokens let scripts, CI and agents call the Workspace API without a
dashboard login or a session cookie. A token acts for its **whole Workspace**,
never as a person, and it can never see another Workspace. Tokens work the same
on the hosted tier and on a self-hosted installation, and need no external
service.

Only Workspace **admins** can create, see and revoke tokens. Other members do
not see the **API tokens** tab.

## Create a token

1. Sign in as an admin and open **Settings → API tokens**.
2. Choose **Create token** and enter a **Name** that says what uses it (for
   example `Provisioning script`). Optionally set an **Expires** date; the token
   stops working at the end of that day (UTC).
3. Under **Permissions**, choose what the token may do. **Read only**,
   **Support agent** and **Full access** fill in common sets; tick or untick
   single permissions to adjust them. Give an agent only what it needs: a
   token that only reads conversations cannot email a customer.
4. Choose **Create token** in the dialog, then **Copy token**.

The full token is shown **once**. SupportSeal stores only a SHA-256 hash, so it
cannot show the token again; if you lose it, revoke it and create another. The
list afterwards shows each token's name, its last four characters, when it was
created and last used, its expiry, and whether it is revoked.

A token looks like `ss_live_` followed by 43 random characters. The fixed
prefix lets secret scanners find leaked tokens. Keep tokens out of source
control and client-side code.

## Change a token's permissions

Choose **Edit permissions** next to an active token. The same picker opens,
ticked with what the token can do now; change it and choose **Save
permissions**. The token keeps its secret, name and expiry, so whatever uses it
carries on and gets the new permissions from its next request. Each change is
recorded in the Workspace's API audit log. Revoked and expired tokens cannot be
changed.

## Revoke a token

Choose **Revoke** next to the token. It stops working immediately, and the row
stays in the list as **revoked**. Revoking twice is harmless. Remove a token
you no longer trust, and rotate by creating the new one before revoking the
old one.

## Use a token

Send it as a Bearer token:

```sh
curl -H "Authorization: Bearer ss_live_..." https://dashboard.example.com/api/products
curl -H "Authorization: Bearer ss_live_..." https://dashboard.example.com/api/products/PRODUCT_ID
```

Each Product comes back with its `widgetKey` (public, for the chat snippet) and
its `formKey` (`fk_…`, for a server-side contact form; keep it out of page HTML).
Replace `dashboard.example.com` with your installation's public URL (the hosted
tier is `https://dashboard.supportseal.app`). To create and edit Products, follow
the [API quickstart](api-quickstart.md); the contract is [openapi.json](openapi.json).

A request that sends an `Authorization` header is judged on the token alone; a
browser session cookie is not used as a fallback. **Writes (`POST`, `PATCH`)
accept tokens only**, never a session cookie.

## Scopes

| Scope | Grants |
| --- | --- |
| `products:read` | Read Products (`GET /api/products`, `GET /api/products/[id]`), including their widget and form keys, inbound address, alert settings and whether an identity secret is set (never the secret). |
| `products:write` | Everything `products:read` grants, and create or edit Products (`POST /api/products`, `PATCH /api/products/[id]`: name, colour, support email, greeting, domains, unanswered-request alerts and archiving), rotate the widget key and allocate the inbound address. |
| `conversations:read` | List the Workspace's Conversations (`GET /api/v1/conversations`), read one on its own (`GET /api/v1/conversations/{id}`), read a Conversation's Messages (`GET /api/v1/conversations/{id}/messages`) and list the Workspace's tags (`GET /api/v1/tags`). The three conversation scopes below imply it. |
| `conversations:reply` | Send a reply to the customer (`POST /api/v1/conversations/{id}/messages` with `kind: "reply"`). A reply emails or chats a customer under the Product's name. |
| `conversations:write` | Add an internal note (`kind: "note"`), and close, reopen or tag a Conversation (`PATCH /api/v1/conversations/{id}`). |
| `conversations:delete` | Permanently delete a Conversation and its attachments (`DELETE /api/v1/conversations/{id}`). |
| `contacts:read` | List the Workspace's Contacts (`GET /api/v1/contacts`, with the `email` exact-match filter) and read one by id (`GET /api/v1/contacts/{id}`). |
| `contacts:write` | Everything `contacts:read` grants, and block or unblock a sender (`PATCH /api/v1/contacts/{id}`). |
| `webhooks:read` | List and read webhook endpoints (`GET /api/v1/webhooks`, `GET /api/v1/webhooks/{id}`). Never their secrets. |
| `webhooks:write` | Everything `webhooks:read` grants, and add, change, delete webhook endpoints and rotate their secrets ([quickstart step 12](api-quickstart.md#12-get-notified-with-webhooks)). |
| `products:secrets` | Create or replace a Product's identity-verification secret and read it once (`POST /api/v1/products/{id}/rotate-identity-secret`, [quickstart step 13](api-quickstart.md#13-set-up-verified-identity)). Implies nothing else and is in no preset: tick it on its own. |

The dashboard's permission picker offers each of these, with these presets:

| Preset | Scopes |
| --- | --- |
| Read only | `conversations:read`, `contacts:read`, `products:read` |
| Support agent | `conversations:reply`, `conversations:write`, `contacts:read`, `products:read` |
| Full access | every scope above except `products:secrets` |

The picker starts with `products:write`, `conversations:reply`,
`conversations:write` and `contacts:read`, the set every token got before the
picker existed. A token keeps its scopes until an admin changes them with
**Edit permissions**; it never gains one on its own. The token list shows what each token
can do. A token acts for the whole Workspace and cannot reach another one. A
token without the scope an endpoint needs gets `403 insufficient_scope`, and
`GET /api/v1/whoami` lists the scopes a token holds.

> **Planned, not yet available:** a `tokens:admin` scope that lets a token create and revoke other tokens through the API. Until it ships, tokens are created in the dashboard only. See the [agent-first API plan](agent-api-plan.md).

## Errors

Every error from the Workspace API, for tokens and sessions alike, has one JSON
shape:

```json
{ "error": { "code": "invalid_request", "message": "The request body is invalid.",
             "details": [{ "field": "name", "message": "Product name must be between 1 and 60 characters." }] } }
```

`code` is stable and meant for programs; `message` is for people and may change;
`details` (field-level, naming the offending field) appears only on `invalid_request` and on a `conflict`
that names a field. Responses are `private, no-store`.

| Status | `code` | Meaning |
| --- | --- | --- |
| `400` | `invalid_request` | The body is not valid JSON, is too large (64 KiB), has an unknown field, a domain list longer than 100 entries, a value fails validation, or a `PATCH` names no change (none of `name`, `primaryColor`, `supportEmail`, `greeting`, a non-empty `addDomains`, a non-empty `removeDomains`, `archived` or `escalation`). Sending a field with its current value, such as `archived: false` on a live Product, is accepted and changes nothing. `details` names the offending field. |
| `400` | `invalid_cursor` | Every paginated list (`/api/v1/conversations`, `/api/v1/conversations/{id}/messages`, `/api/v1/contacts`, `/api/v1/tags`): the `cursor` is garbage, tampered or truncated, was minted for another Workspace, endpoint or filter set, or is reused with different filters. Start again from the first page. |
| `401` | `unauthorized` | The token is missing the `Bearer` scheme, malformed, unknown, revoked or expired, or a write came without a token. All token failures look identical on purpose. Carries `WWW-Authenticate: Bearer`. |
| `403` | `insufficient_scope` | The token is valid but lacks the scope the endpoint needs. |
| `403` | `forbidden` | A signed-in session that is not a Workspace admin (reads only). |
| `404` | `not_found` | The id does not exist **or belongs to another Workspace**; the two cannot be told apart. |
| `409` | `conflict` | The request clashes with current state: adding a domain the Product already has, or removing one it does not have. Nothing is applied. |
| `409` | `product_limit_reached` | `POST /api/products` only: the Workspace already has 100 Products (archived ones count), the most the API will create. Nothing is created. This is an abuse guard for leaked tokens, applied the same way on self-hosted deployments; the dashboard has no such cap, so create further Products there. |
| `429` | `rate_limited` | Too many failed token attempts from this IP in the last minute, or more than 30 writes per minute with this token. `Retry-After` gives the seconds to wait. |
| `500` | `internal_error` | The server could not complete the request (an unexpected failure, or no free inbound address); the message is generic and the detail is only in the server log. Retry. |

`409 conflict` detection is best-effort under concurrent requests: two simultaneous
`PATCH`es adding the same domain can both succeed, and the data stays consistent
(a domain is stored once per Product). `PATCH` is safe to retry.

Status `405` (a method the route does not have) comes from the framework and has
no JSON body.
