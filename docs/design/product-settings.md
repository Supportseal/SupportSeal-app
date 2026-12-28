# Product settings — V1 design

Status: design direction for the build thread. Grounded in [PRD](../PRD.md)
(journeys 1–3), [FRD](../FRD.md) (FR-ACC-01, FR-PROD-01, FR-PROD-02,
FR-CHAT-01, FR-CTX-01, FR-EMAIL-01, FR-EMAIL-02, FR-SEC-02) .

**UI kit:** the in-repo kit (`src/components`, `src/styles/tokens.css`; paths below are relative to `src/`). Colours only via `--vx-*` tokens. `ProductMark`,
`ProductChip`, `CopyButton`, `EmptyState` and `Skeleton` are SupportSeal
additions following kit conventions.

## Scope

Admin-only pages to list, create, edit, archive, unarchive and delete
Products, and to configure each Product's identity, widget/domains, support
email and developer-context setup (FR-PROD-01). Agents cannot open these
pages (FR-ACC-01); the server enforces this too. Onboarding reuses the
create form (`onboarding.md`).

## Layout

Settings pages use the shell's `page` mode: document scroll, content
`max-w-4xl`.

### Products list (`/settings/products`)

- `SettingsHeader` "Products" with a "Create product" button (admins).
- One bordered list, one row per product: `ProductMark`, name, domains and a
  chevron. The whole row links to the product. Only archived products have a
  badge.
- Empty: "No products yet" with the "Create product" button.

### Create product (dialog)

Name, colour (hex and picker) and domains, with a checkbox for each www or
apex counterpart. `/settings/products?create=1` opens it, which is where the
sidebar and the setup checklist link. On create, go to the product.

### Product detail (`/settings/products/<id>`)

The product name is the page heading, with "All products" on the right. The
settings tabs are hidden here. Below are three lists of settings and an
"Archive product" button. Each row shows the setting's name and its current
value, so the page can be read without opening anything.

| List | Settings |
| --- | --- |
| Chat widget | Name and colour, Greeting, Allowed domains, Install |
| Email | Support address, Mail domain, Alerts for unanswered messages |
| For developers | Customer details, Contact form, Verified customers, Browser diagnostics |

`SettingRow` (`setting-row.tsx`) is the whole row as one button. It opens in
place, one at a time, and the open setting is in the URL
(`?open=greeting`), so links and Back work. A form is mounted on first open
and then hidden, so an unsaved draft is still there after opening another
setting. Rules:

- One filled button per setting, naming what it saves. The new value in the
  row confirms the save.
- Explanations go in an `InfoTip` beside the label.
- Amber text in a row marks something that stops the product from working: no
  allowed domains, a blocked domain, a mail domain that is not verified.
- A failed reply in the last 30 days shows an alert at the top with a link to
  the inbox (FR-EMAIL-03).
- **Agents** see every value. Install, Customer details and Contact form
  open, because they hold code to copy. The other rows are read-only and one
  line at the top says who can change them. The identity secret never reaches
  an agent's browser (FR-CTX-03).
- **Archived:** one alert at the top with "Unarchive product". Keys cannot be
  created or rotated. Admins can still delete stored browser
  diagnostics.

What each setting holds:

- **Greeting:** the text beside the real widget in preview mode, Live or
  Away ([branding.md](branding.md)).
- **Allowed domains:** one list, exact hostnames. `*.example.com` covers
  subdomains but not the apex. Adding a domain offers its www or apex
  counterpart.
- **Install:** the embed code, where the widget loaded, domains it was
  blocked on with "Allow", and "Rotate widget key".
- **Support address:** the address customers write to, the generated address
  to forward it to, and when the last email arrived (FR-EMAIL-01). See
  [Support email](#support-email-productsupportemail).
- **Mail domain:** [mail-setup.md](mail-setup.md).
- **Alerts for unanswered messages:** [escalation.md](escalation.md).
- **Customer details:** `identify()`, `context()` and `reset()` code
  (FR-CTX-01).
- **Contact form** (issue #154): a `curl` example with the endpoint and the
  public form key, for posting from a server.
- **Verified customers** (issue #20): the identity secret and signing code.
- **Browser diagnostics:** [diagnostics.md](diagnostics.md).

**Delete Product** (FR-SEC-02; Admins only) is not built. It would be offered
only for archived Products, with the Product name typed to confirm.

## Not in V1

Logo/avatar, launcher position, greeting (V2) · launcher icon, custom
online/offline wording, required contact fields (V3) · custom CSS (never in
V1) · verified custom sending domains, SPF/DKIM guidance, Product-specific
senders (V2) · widget key rotation · per-Product agents/teams or
permissions · business-hours schedules · webhooks, integrations, API keys ·
per-Product usage analytics · Product duplication/templates.

## Decisions and defaults

See `docs/open-questions.md`, "Design decisions (2026-09-25)".
The maintainer's answers are marked (maintainer); *defaults* are maintainer-overridable.

- **Archived email** (maintainer): inbound email to an archived Product bounces.
  *Default:* existing Conversations are read-only until unarchived.
- **Delete permission** (maintainer): only Admins delete Products (and
  Conversations).
- **Delete precondition**: *default:* a Product must be archived before it
  can be deleted, plus typed-name confirmation.
- **Domains vs allowlist**: *default:* one "Allowed domains" list, exact
  hostname match, explicit `*.` wildcard for subdomains (not the apex).
- **Availability** (maintainer): Workspace-wide; not a Product setting.

## Support email (`Product.supportEmail`)

Optional, zero-config: a Product works with none. The customer's public
support address forwards *into* SupportSeal, so it is a loop hazard, never a
destination. Decided behaviour:

- **Shown**: the chat widget offers it as an alternative contact when the
  team is away ("Prefer email? Write to …"). Nothing else displays it.
- **Never a send target and never the Reply-To.** Replies keep a
  per-Conversation `reply+token@` Reply-To, which threads reliably and
  cannot route through the customer's own mailbox. Any recipient equal to the
  support address, the generated forwarding address, the managed sender or a
  `reply+…` address is refused (the delivery is recorded `FAILED` with the
  reason); a visitor/contact address that matches stays chat-only, and the
  widget refuses it as a visitor email.
- **Inbound loop guard** (recorded as an `IGNORED` delivery with the reason,
  never bounced, checked before the archived-Product bounce): the mail is
  automatic (`Auto-Submitted` other than `no`, `Precedence`
  bulk/junk/list/auto_reply, `X-Autoreply`); carries the `X-SupportSeal`
  header stamped on all our outbound mail (replies, bounces, system mail);
  has a `Message-ID` of the form `<uuid@our mail domain>`; or is sent *from*
  the Product's own addresses. `References` is deliberately not inspected: a
  genuine reply quotes our Message-IDs there and that is how it threads.
- Validation: a single, well-formed address; it cannot be the generated
  forwarding address, the managed sender or a `reply+…` address.

## Open points

- **Self-hosted outbound**: the exact configuration surface (environment
  variables vs admin UI) depends on the email provider comparison
  (ADR-0004).
