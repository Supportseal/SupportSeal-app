# Widget integration

Adding a new Product to an existing instance? Follow the [add-a-Product runbook](add-product.md), or the [API quickstart](api-quickstart.md) to create it and read its widget key over HTTP.

## Start with the widget key

In the dashboard, open **Settings → Products → your Product → Widget**.
Copy the install snippet or the **Widget key** below it. This key is public;
there is no secret-key step for a hosted widget installation. To find the
generated support email address, open the same Product's **Email** tab.

Add the hostname visitors actually use under **General → Domains**:

- `example.com` and `www.example.com` are separate exact entries.
- `*.example.com` covers subdomains such as `www.example.com` and
  `app.example.com`, but does **not** cover `example.com` (the root or apex).
  Add the apex separately if visitors use it.
- Onboarding accepts a pasted URL and keeps its hostname. Allow localhost
  explicitly when testing locally.

Saving allowed domains requires no DNS changes. Once the snippet is installed
and the site's hostname is allowed, reload the site to test the widget.
Custom mail-domain verification does not gate chat.

## Get the widget key without the dashboard

Workspace **admins** can read Product widget keys over the API, for scripts,
CI and agents that install the widget without opening the dashboard. Requests
authenticate with the same session cookie as the dashboard, or with a
Workspace [API token](api-tokens.md) sent as `Authorization: Bearer`.
Non-admin members and other Workspaces get no key.

```sh
# 1. Sign in as an admin; the session cookie is saved in cookies.txt.
curl -c cookies.txt -H "Origin: https://dashboard.example.com"   -H "Content-Type: application/json"   -d '{"email":"admin@example.com","password":"..."}'   https://dashboard.example.com/api/auth/sign-in/email

# 2. List Products with their keys, or fetch one by id.
curl -b cookies.txt https://dashboard.example.com/api/products
curl -b cookies.txt https://dashboard.example.com/api/products/PRODUCT_ID
```

Replace `dashboard.example.com` with your installation's public URL. The list
returns:

```json
{
  "products": [
    {
      "id": "3f6c0a52-...", "name": "Acme App", "archived": false,
      "primaryColor": "#7367f0", "supportEmail": null, "greeting": null,
      "domains": ["acme.example"], "widgetKey": "pk_...", "formKey": "fk_...",
      "inboundEmail": "k7m2q9x4@in.example.com",
      "escalation": { "enabled": true, "afterMinutes": 20 }, "diagnosticsEnabled": false
    }
  ]
}
```

`formKey` is for a server-side contact form, not the page; see the
[API quickstart](api-quickstart.md#4-read-the-keys). The single endpoint returns one of those objects; the full field list is the `Product` schema in [openapi.json](openapi.json). Status codes: `401` without a
session, `403` for non-admins or accounts with no Workspace, `404` for an id
outside your Workspace; error bodies use the JSON envelope in
[api-tokens.md](api-tokens.md#errors). Responses are `private, no-store`, and the server never
logs keys. The widget key stays public by design (see above); this path only removes
the need for a browser.

## Script server and your site's origin

Keep the script URL from the dashboard snippet. New hosted snippets use
`https://dashboard.supportseal.app/widget.js`. Existing snippets using
`https://supportseal.app/widget.js` still work through the legacy widget routes.
For self-hosting, use your installation's public URL.

The script server is different from the **embedding origin**: the address
visitors open, such as `https://www.example.com`. That origin's hostname must
match your Product's allowed domains. Your site does not need the same origin
as the widget server. Do not change the script URL to your own site's URL.

## Plain HTML

Paste the dashboard's script tag just before `</body>` on each page where you
want the widget. It contains the server URL and your Product's widget key.
Send a chat from your site, or use **Open test page** during onboarding to test
before deployment. If the built-in test page is unavailable, you can still
test from an allowed site or an explicitly allowed localhost page.

## Next.js (App Router)

Use `next/script` **instead of** the HTML script tag. Save this as
`SupportWidget.jsx`, render `<SupportWidget />` once in your root layout, and
keep it mounted across route changes. `next/script` deduplicates the loader by
`id`, and the loader also guards itself against double loads, so development
re-mounts are harmless.

Replace `WIDGET_SERVER_URL` with the origin from your install snippet (no
trailing slash) and `WIDGET_KEY` with your Product's widget key. This is the
same example shown in onboarding, where those values are filled in.

```jsx
"use client";

import Script from "next/script";
import { useEffect } from "react";

export default function SupportWidget({ user }) {
  const id = user?.id;
  const email = user?.email;
  const name = user?.name;
  // Optional: computed on your server, never in this component — see
  // "Verified identity" below.
  const userHash = user?.userHash;

  // The queue accepts identity before the script loads and after it.
  useEffect(() => {
    window.SupportSealWidget = window.SupportSealWidget || { q: [] };
    // Optional: pass your app's signed-in user, not a placeholder user.
    if (id) {
      window.SupportSealWidget.q.push([
        "identify",
        { id, email, name, userHash },
      ]);
    }
  }, [id, email, name, userHash]);

  return (
    <Script
      id="support-widget-script"
      src="WIDGET_SERVER_URL/widget.js"
      data-key="WIDGET_KEY"
    />
  );
}
```

To identify a visitor, pass your own app's signed-in user object as
`<SupportWidget user={user} />`, with string `id`, `email` and `name` fields,
plus an optional `userHash` string your server computed for
[verified identity](#verified-identity-recommended-for-signed-in-apps) — the component forwards it
with the id whenever it is present and never computes it itself. There is no
global `user` object supplied by the widget. Omit the prop for anonymous
chat. Identity is optional support context, not authentication; never pass
passwords, session tokens or secrets.

### Sign out: reset the widget session

The widget keeps its own visitor session — a cookie on the widget server that
outlives your app's login. When your user signs out, end that session too;
otherwise the next person on a shared device resumes the previous user's
conversation and identity:

```js
// In your sign-out handler:
window.SupportSealWidget = window.SupportSealWidget || { q: [] };
window.SupportSealWidget.q.push(["reset"]);

// Redirect only after the widget confirms the server revoked the session.
// Keep a timeout so an unreachable widget cannot block sign-out entirely.
const finishSignOut = () => window.location.assign("/sign-in"); // your destination
const fallback = setTimeout(finishSignOut, 2000);
window.addEventListener(
  "supportseal:reset-acknowledged",
  () => {
    clearTimeout(fallback);
    finishSignOut();
  },
  { once: true },
);
```

- **Queue the reset instead of calling `reset()`.** The loader script
  installs its methods when it runs. Before that, `window.SupportSealWidget`
  is the stub above (or nothing at all), and a direct `reset()` call throws.
  The queue works in both states: entries pushed before the script loads are
  replayed once it loads, and afterwards they run immediately.
- **Wait for `supportseal:reset-acknowledged`.** The reset is complete only
  when the widget panel has revoked the session **on the server**; the widget
  fires this event on `window` exactly then. The panel (a hidden iframe)
  performs the revocation, so a redirect that beats the acknowledgement can
  tear the iframe down first and drop the request. A reset the panel did
  receive survives a slow network: the panel records it durably and finishes
  the revocation before starting any new session on the next page load.
- **Keep the timeout.** If the widget never loaded (network outage, refused
  origin), no acknowledgement will ever arrive. Redirect anyway and accept
  that the previous widget session may then survive until a later sign-out.

Do all of this from your sign-out handler only — not from a page-load
effect. In particular, do **not** queue the reset in the `identify` effect
above: that effect also runs for anonymous visitors on every page load, and
resetting there would wipe their ongoing chat.

### Verified identity (recommended for signed-in apps)

By default an `identify()` call is unverified: anyone can open the browser
console and claim any email, name or user id, so your team cannot tell a real
signed-in user from a spoofed one. Signing the user id on your server fixes
that. It matters for two reasons:

- **Your team can trust who is chatting.** The Conversation view shows a
  **Verified** badge next to the user id only when the signature matches,
  so you can safely discuss account details, billing or data with that
  person. Without it, a "user id" or email in the side panel is just what
  the browser claimed.
- **Returning customers keep one thread.** A verified user who comes back
  on another device or browser, or after their browser storage was
  cleared, continues their chat from the last 14 days, with its full
  history, instead of starting a new Conversation. This only works with a
  verified user id: an email or an unsigned id is never used to link
  visitors, because then anyone who typed a customer's address would see
  that customer's earlier messages.

Set it up in four steps:

1. **Get the Product's identity secret.** In the dashboard, open
   **Settings → Products → your Product → Developer → Verified identity**
   and copy the secret (Products created before this feature show
   **Generate identity secret** first).
2. **Store it on your server only**, for example as the environment variable
   `SUPPORTSEAL_IDENTITY_SECRET` or in your secret manager. It must never
   appear in page HTML, browser code or a client bundle: anyone holding it
   can prove any user id of your Product.
3. **Sign the signed-in user's id on your server** with HMAC-SHA256, hex
   encoded, over exactly the id you will pass to `identify()`:

   ```js
   // Node.js
   import { createHmac } from "node:crypto";
   const userHash = createHmac("sha256", process.env.SUPPORTSEAL_IDENTITY_SECRET)
     .update(String(user.id)) // exactly the id you pass to identify()
     .digest("hex");
   ```

   ```python
   # Python
   import hashlib, hmac, os
   user_hash = hmac.new(
       os.environ["SUPPORTSEAL_IDENTITY_SECRET"].encode(),
       str(user.id).encode(),
       hashlib.sha256,
   ).hexdigest()
   ```

   ```php
   // PHP
   $userHash = hash_hmac('sha256', (string) $user->id, getenv('SUPPORTSEAL_IDENTITY_SECRET'));
   ```

   ```ruby
   # Ruby
   user_hash = OpenSSL::HMAC.hexdigest("SHA256", ENV.fetch("SUPPORTSEAL_IDENTITY_SECRET"), user.id.to_s)
   ```

4. **Send the hash to the page with the user and pass it to `identify()`.**
   Render it into the page from your server (a server component, template
   or the response of your "current user" endpoint), never compute it in the
   browser:

   ```js
   // On the page, with the hash your server computed:
   window.SupportSealWidget = window.SupportSealWidget || { q: [] };
   window.SupportSealWidget.q.push([
     "identify", { id: user.id, email: user.email, name: user.name, userHash },
   ]);
   ```

   In Next.js, compute it in a server component and hand it to the client
   widget as a prop:

   ```tsx
   // app/layout.tsx (server component)
   import { createHmac } from "node:crypto";
   import SupportWidget from "./support-widget";

   export default async function RootLayout({ children }) {
     const user = await getSignedInUser(); // your auth helper
     const widgetUser = user && {
       id: user.id,
       email: user.email,
       name: user.name,
       userHash: createHmac("sha256", process.env.SUPPORTSEAL_IDENTITY_SECRET!)
         .update(user.id)
         .digest("hex"),
     };
     return (
       <html lang="en">
         <body>
           {children}
           <SupportWidget user={widgetUser} />
         </body>
       </html>
     );
   }
   ```

**Check it works:** sign in to your app, open the widget and send a message.
In the dashboard the Conversation's side panel shows the user id with a
**Verified** badge. No badge means the hash did not match: check that you
signed the exact same id string, with the current secret of this Product.

Notes:

- Sign the user id exactly as you pass it to `identify()` (`id` or `userId`),
  UTF-8 encoded, hex-encoded HMAC-SHA256. A hash for a different id never
  verifies — including one computed over a trimmed or shortened variant of
  the id you send: the hash is always checked against the id exactly as
  supplied. User ids are capped at 128 characters; a longer id rejects the
  `identify()` call with a 400 error rather than silently failing to verify.
- An absent or blank `userHash` (empty string or `null`) is treated as "no
  proof": the rest of the identity is still stored, unverified. Send it for
  visitors you have not signed. Any other malformed value — not a string of
  64 hex characters, including a non-string such as a serialised object or
  number — rejects the `identify()` call with a 400 error so integration
  bugs surface instead of silently losing verification.
- The badge attests the **user id only**. Email and name travel alongside
  and remain unverified context, and the hash is replayable by the visitor
  it belongs to — but it cannot be used to prove someone else's id.
- Verified or not, the identity belongs to the browser's widget session,
  which outlives your app's login. Reset the widget session from your
  sign-out handler (see [Sign out](#sign-out-reset-the-widget-session)) so
  an identified — let alone verified — visitor never survives into the next
  person's browser session on a shared machine.
- Products created before this feature have no identity secret yet; generate
  one from the Developer tab, or with an API token that has `products:secrets`
  (see [api-quickstart.md](api-quickstart.md#13-set-up-verified-identity)). Rotating the secret stops hashes signed with
  the old one from verifying on the visitor's next `identify()` call.
- Keep the secret server-side (environment variable or secret manager).
  Anyone holding it can prove any user id of your Product. Unlike the widget
  and form keys, it must never appear in page HTML or a client bundle.


## Plain React (no Next.js)

Without `next/script`, inject the loader yourself with an effect. Save this
as `SupportWidget.jsx` and render `<SupportWidget />` once in your app shell.
Keep it mounted across route changes. The `WIDGET_SERVER_URL` and
`WIDGET_KEY` placeholders are the same as above.

```jsx
"use client";

import { useEffect } from "react";

export default function SupportWidget({ user }) {
  const id = user?.id;
  const email = user?.email;
  const name = user?.name;
  // Optional: computed on your server, never in this component — see
  // "Verified identity" above.
  const userHash = user?.userHash;

  useEffect(() => {
    window.SupportSealWidget = window.SupportSealWidget || { q: [] };
    // Optional: pass your app's signed-in user, not a placeholder user.
    if (id) {
      window.SupportSealWidget.q.push([
        "identify",
        { id, email, name, userHash },
      ]);
    }

    // Install once, including during React development effect re-runs.
    if (document.getElementById("support-widget-script")) return;
    const script = document.createElement("script");
    script.id = "support-widget-script";
    script.async = true;
    script.src = "WIDGET_SERVER_URL/widget.js";
    script.dataset.key = "WIDGET_KEY";
    document.body.appendChild(script);
  }, [id, email, name, userHash]);

  return null;
}
```

The [sign-out guidance above](#sign-out-reset-the-widget-session) applies
here too: queue the reset and redirect on `supportseal:reset-acknowledged`
(or a timeout) from your sign-out handler, never from this effect.

## Astro

Astro renders pages to HTML on the server, so a plain script tag fits. Save
this as `src/components/SupportWidget.astro` and render `<SupportWidget />`
once in your root layout (for example just before `</body>` in
`src/layouts/Layout.astro`), so every page that uses the layout loads the widget
once. `WIDGET_SERVER_URL` and `WIDGET_KEY` are the same placeholders as above,
taken from the dashboard snippet under **Settings → Products → your Product →
Widget**.

```astro
---
const { user } = Astro.props;
const { id, email, name, userHash } = user ?? {};
// Optional: userHash is computed on your server, never in this component —
// see "Verified identity" above. Pass the signed-in user, not a placeholder.
const identity = id ? { id, email, name, userHash } : null;
---

<script is:inline define:vars={{ identity }}>
  window.SupportSealWidget = window.SupportSealWidget || { q: [] };
  if (identity) {
    window.SupportSealWidget.q.push(["identify", identity]);
  }
</script>
<script is:inline async src="WIDGET_SERVER_URL/widget.js" data-key="WIDGET_KEY"></script>
```

Use `is:inline` on both scripts: without it, Astro tries to bundle the
script, and the widget loader must stay a plain tag that reads its own
`data-key`. Pass the signed-in user as `<SupportWidget user={Astro.locals.user} />`
(however your auth integration exposes it), with string `id`, `email` and
`name` fields plus the optional `userHash`. Omit the prop for anonymous chat.

- **Identity needs a server-rendered page.** Identify values come from the
  request, so they exist only on pages rendered on demand (`output: "server"`
  or `export const prerender = false`). A prerendered page has no signed-in
  user at build time; it loads the widget for anonymous chat.
- **Navigation.** This section assumes ordinary page loads. If you enable
  Astro's `<ClientRouter />` (view transitions), check on your site that the
  widget survives navigation before shipping.

The [sign-out guidance](#sign-out-reset-the-widget-session) applies here too:
queue the reset from your sign-out handler, not from the identify script.

## Vue 3

Save this as `SupportWidget.vue` and render `<SupportWidget :user="user" />`
once in your app shell (`App.vue`, outside `<RouterView>`), so route changes
never remount it. `WIDGET_SERVER_URL` and `WIDGET_KEY` are the same
placeholders as above.

```vue
<script setup>
import { onMounted, watchEffect } from "vue";

const props = defineProps({ user: { type: Object, default: null } });

// onMounted runs only in the browser, so this is safe with SSR.
onMounted(() => {
  // The queue accepts identity before the script loads and after it.
  watchEffect(() => {
    // Optional: userHash is computed on your server, never in this
    // component — see "Verified identity" above.
    const { id, email, name, userHash } = props.user ?? {};
    window.SupportSealWidget = window.SupportSealWidget || { q: [] };
    if (id) {
      window.SupportSealWidget.q.push([
        "identify",
        { id, email, name, userHash },
      ]);
    }
  });

  // Install once, including during hot-reload remounts.
  if (document.getElementById("support-widget-script")) return;
  const script = document.createElement("script");
  script.id = "support-widget-script";
  script.async = true;
  script.src = "WIDGET_SERVER_URL/widget.js";
  script.dataset.key = "WIDGET_KEY";
  document.body.appendChild(script);
});
</script>

<template></template>
```

The user object is your app's signed-in user, with string `id`, `email` and
`name` fields plus the optional `userHash` your server computed. `watchEffect`
re-runs when any of them change, including `userHash` arriving after sign-in.
Omit the prop for anonymous chat. In Nuxt, render the component in `app.vue`
the same way; no `<ClientOnly>` wrapper is needed because nothing runs during
server rendering.

The [sign-out guidance](#sign-out-reset-the-widget-session) applies here too:
queue the reset from your sign-out handler, never from this effect.

## Svelte

These examples target Svelte 5 (runes). Save this as `SupportWidget.svelte` and
render `<SupportWidget {user} />` once in your root layout (`+layout.svelte`
in SvelteKit), so navigation never remounts it. `WIDGET_SERVER_URL` and
`WIDGET_KEY` are the same placeholders as above.

```svelte
<script>
  import { onMount } from "svelte";

  let { user = null } = $props();

  // $effect and onMount run only in the browser, so this is safe with SSR.
  // The queue accepts identity before the script loads and after it.
  $effect(() => {
    // Optional: userHash is computed on your server, never in this
    // component — see "Verified identity" above.
    const { id, email, name, userHash } = user ?? {};
    window.SupportSealWidget = window.SupportSealWidget || { q: [] };
    if (id) {
      window.SupportSealWidget.q.push([
        "identify",
        { id, email, name, userHash },
      ]);
    }
  });

  onMount(() => {
    // Install once, including during hot-reload remounts.
    if (document.getElementById("support-widget-script")) return;
    const script = document.createElement("script");
    script.id = "support-widget-script";
    script.async = true;
    script.src = "WIDGET_SERVER_URL/widget.js";
    script.dataset.key = "WIDGET_KEY";
    document.body.appendChild(script);
  });
</script>
```

In SvelteKit, return the signed-in user from `+layout.server.js` (including
a `userHash` your server computed) and pass `data.user` from `+layout.svelte`:
`<SupportWidget user={data.user} />`. The user has string `id`, `email` and
`name` fields plus the optional `userHash`; `$effect` re-runs when any of them
change. Omit the prop for anonymous chat.

The [sign-out guidance](#sign-out-reset-the-widget-session) applies here too:
queue the reset from your sign-out handler, never from this effect.

## One codebase, many sites

Every site you support gets its own Product, with its own widget key, domain
allowlist and branding. When one codebase serves several hostnames — a second
brand, per-tenant subdomains, a staging deployment — read the widget key from
an environment variable instead of hard-coding it, and render nothing when it
is unset:

```jsx
"use client";

import Script from "next/script";

export default function SupportWidget() {
  const widgetKey = process.env.NEXT_PUBLIC_SUPPORTSEAL_WIDGET_KEY;
  if (!widgetKey) return null; // no key for this deployment: render nothing

  return (
    <Script
      id="support-widget-script"
      src="WIDGET_SERVER_URL/widget.js"
      data-key={widgetKey}
    />
  );
}
```

The script server origin stays the same for every site; only the key differs.
Keep the form key (`fk_…`, Developer tab) out of this: it authorises
server-side form posts and is a separate credential.

Build-time inlining caveat: `NEXT_PUBLIC_*` values are inlined when Next.js
builds or dev-serves the app, so a changed key needs a rebuild and redeploy,
and one build cannot serve a different key per request. Vite behaves the same
way with `VITE_*` variables (`import.meta.env.VITE_SUPPORTSEAL_WIDGET_KEY`).

## Test the domain allowlist from CI

The widget boots by calling `GET /api/widget/config` — the same request you
can send to prove an allowlist entry works before (or after) deploying. It is
the supported public probe, with or without a browser:

```sh
# Allowed hostname → 200 {"name":…,"color":…,"availability":…}
curl "https://dashboard.example.com/api/widget/config?key=pk_YOUR_KEY&host=www.example.com"

# Anything else → 403 {"error":"origin_not_allowed"}
curl "https://dashboard.example.com/api/widget/config?key=pk_YOUR_KEY&host=other.example.net"
```

For a CI gate, fail on any non-200 response (an unknown or archived key
returns `404 {"error":"not_found"}`):

```sh
curl -fsS "https://dashboard.example.com/api/widget/config?key=$WIDGET_KEY&host=www.example.com" >/dev/null
```

Notes:

- `host` is the embedding hostname visitors use. Send it without a `Referer`
  header (plain `curl` does), so the probe tests exactly that allowlist entry;
  the widget itself sends its page origin here.
- Probe `www.example.com` and `example.com` separately: they are distinct
  allowlist entries, and `*.example.com` does not cover the apex.
- The response body is the Product's public configuration only; it never
  includes conversations or visitor data.

### Verify the install in the dashboard

Every config request from a valid hostname is also recorded, so you can check
an install without reading server logs: open **Settings → Products → your
Product → Widget** and look at the **Installation** panel.

- **Loaded from** lists the hostnames the widget loaded from, with the time of
  the last load (updated at most once an hour per hostname).
- **Refused hostnames** lists hostnames the widget was refused on in the last
  30 days (a domain you forgot to allow, or a CI probe like the one above),
  with an **Allow** button for Workspace admins. It adds the hostname to the
  Product's domains, with the same apex/`www.` option as the Domains card.

Only the hostname and a timestamp are stored: no IP address, user agent,
cookie or page path. At most 50 hostnames are kept per Product and list, and
this works the same on hosted and self-hosted installations (nothing leaves
your database).

## Widget abuse model

The widget key is public by design, and that is the whole model:

- **What the key grants:** starting visitor sessions and sending messages on
  that Product — what any visitor can do. It grants no read access to
  conversations, the inbox or Workspace data.
- **What the allowlist proves:** the embedding host a browser declares is
  allowlisted. That stops the widget quietly running on a site you did not
  list; it does not stop a scripted client, which can declare any hostname.
  The allowlist is an origin hygiene check, not authentication.
- **What bounds abuse:** rate limits on the endpoints a visitor can drive —
  session start, message sends, stream reconnects and polls, context fetches,
  attachment uploads and session reset (for example 240 reads and 60 writes
  per visitor per minute, plus an overall per-IP cap of 300 requests per
  minute across those endpoints). Endpoints that only mint new sessions or
  accept keyed contact-form submissions have their own IP-only buckets (30
  per minute each), and the preflight check shares the overall per-IP cap.
  Static files — the config probe, `widget.js`, the panel bundle and the
  diagnostics build — are deliberately not rate-limited; they serve no tenant
  data. Limits are enforced in-process, so multi-process deployments get them
  per process.
- **If a key is abused:** a Workspace Admin rotates it. In the dashboard,
  open the Product's **Widget** tab and choose **Rotate widget key**; over the
  API, `POST /api/products/{id}/widget-key/rotate` with a `products:write`
  token. The change is immediate: the old key stops working on the boot
  `config` call, `session` and `messages` at once (a `404`), and the new key must
  go into your embed snippet. There is no grace period, so expect a short
  outage on sites until they are updated. Visitors who already have a chat
  keep their session and conversation, because a session belongs to the
  Product, not to the key; a live-update stream that is already open keeps
  running until it reconnects, and the reconnect must pass the new key's
  lookup. Rotation is also how you revoke a key: there is no
  separate "revoked" state, and the retired key can never be reused. A
  rotation changes only the widget key; the form key, identity secret and
  domain allowlist are left alone. You can also narrow the allowed domains
  when the abuse routes through a hostname you control, or archive the
  Product (its keys stop working until it is unarchived).
- **What rotation does not do:** it cannot tell a real visitor from an abuser
  who read the new key off your page, so pair it with the allowlist and the
  rate limits above. Open decisions (a grace period, a revoke without a
  replacement) are in
  [open-questions.md](open-questions.md#widget-key-rotation-issue-19-2026-11-06).

## Email and DNS timing

The included inbound support address needs no DNS changes from you. Copy it
from **Settings → Products → your Product → Email** and send a test email.
Self-hosters must first configure the installation's inbound email provider
as described in the [self-hosting guide](self-hosting.md#email-setup).

Only a custom mail domain needs DNS setup: enter a dedicated domain, choose
**Show DNS records**, add those records at your DNS provider, then choose
**Verify records**. DNS changes may appear within minutes; cached records can
take longer depending on your provider and their time to live (TTL). Retry
verification later if necessary. Continue with the widget and generated email
address while you wait.

## Advanced: self-hosting secrets

Hosted users do not generate server secrets. Self-hosters configure
`BETTER_AUTH_SECRET` in the server environment: it is a random private value
used to sign login sessions and test-page links, not a widget key.

Generate one in a terminal:

```sh
openssl rand -base64 32
```

Save the output as `BETTER_AUTH_SECRET` in your server's environment and restart
the app. Keep it out of browser code and source control. See the
[environment reference](self-hosting.md#environment-reference) for the full
self-hosting setup.
