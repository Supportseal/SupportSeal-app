# Onboarding — V1 design

Status: design direction for the build thread. Grounded in [PRD](../PRD.md)
(principle "Make the first real customer message easy to receive; make the
second Product easy to add"; journeys 1, 2, 3, 6), [FRD](../FRD.md)
(FR-ACC-01, FR-PROD-01, FR-CHAT-01, FR-EMAIL-01, FR-HOST-01, acceptance
path), [product-positioning.md](../product-positioning.md) ("First-use
promise").

**UI kit:** the in-repo kit (`src/components`, `src/styles/tokens.css`; paths below are relative to `src/`). Colours only via `--vx-*` tokens.

## Scope

From "no account" to "first real message answered" (first aha), then
"second Product in the same inbox" (second aha). Covers registration, the
short blocking setup, the persistent setup checklist, invited-user
onboarding and self-hosted first run. Detailed settings forms live in
`product-settings.md`; the widget itself in `chat-widget.md`.

## Principles applied

- **Block only on what's required to test**: Product name and colour (with
  the pre-filled Workspace name on the same form) → domain. Everything else
  (email, second Product, teammates) is a checklist item, not a gate (do not
  force customers through ten settings pages).
- Sensible defaults (preset colour, Workspace name suggestion), copy
  buttons, live preview, test actions, visible success, one clear next step.

## Flow

```
Register ─▶ 1 Product ─▶ 2 Domain ─▶ 3 Install & test ─▶ Inbox
 (auth)      (name, colour,  (domains,   (snippet, test page,   (checklist
              live preview,   localhost)  wait for message)       continues)
              Workspace name)
```

### Register (auth layout)

Centred card (`app/(auth)/register/page.tsx` structure; simplified
`app/(auth)/layout.tsx`): name, email, password, a Create account button,
and a link to sign in. Email/password is local auth (ADR-0002). No plan
picker: hosted Workspaces start on the default plan (billing is managed
later under Settings → Billing). A visitor arriving from a paid plan's
button on the pricing page (`/register?plan=pro`) sees a notice that the
account starts on Free with no card; the pick is saved on the Workspace
(`src/lib/plan-offer.ts`) and nothing asks for payment during setup.

### Setup wizard: steps 1–2 (`/onboarding`)

A focused full-page layout **without** the sidebar: logo top-left, "Sign
out" top-right, content `max-w-2xl` centred. `WizardShell` shows 3 numbered steps: Product, Domain, Install
(maintainer decision 2026-12-15: the separate Workspace and Mail steps were
removed to shorten sign-up to first message). Each step has one filled
button.

1. **Product** ("Create your first product"): two columns on `≥ md`.
   Submitting creates the workspace (when the account has none) and then the
   product.
   - Left: "Product name"; "Primary colour" as eight swatches and a custom
     colour input in one row (names are tooltips and accessible labels; the
     presets are the ones in `brand.md`, blue `#2563EB` preselected). A
     colour under 3:1 against white shows a warning that does not block.
     While the account has no workspace, "Workspace name" is pre-filled with
     "{First name}'s workspace" (FR-ACC-01). `/onboarding` with no workspace
     forwards here. A plan picked on the pricing page is saved on the
     workspace when this step creates it.
   - Right: a preview of the real widget (static, no network) that follows
     the name and colour.
   - Button: "Create product".
2. **Domain** ("Where will the widget run?"): one "Allowed domains" field.
   Entries are normalised to hostnames (a pasted URL becomes
   `app.example.com`). The matching rule is in a tooltip: exact hostnames,
   and `*.` covers subdomains but not the apex (see `product-settings.md`).
   "Allow localhost for development" is ticked by default (FR-CHAT-01). The
   list may be left empty; the Install step then warns. Hosted accounts also
   get the optional "How did you find us?" question here
   (`src/lib/signup-source.ts`).

### Step 3: Install (still in the wizard)

- **Snippet**: the script tag with the widget key and a `CopyButton`, plus
  one link to [the integration guide](../widget-integration.md) for
  frameworks, script origins, contact forms and verified identity.
- **No allowed domain yet**: `DomainAllowlistWarning` above the snippet.
- **Waiting**: "Waiting for your first message." with "Open test page" (new
  tab), the one filled button. The page polls for the product's first
  conversation. The test page is a SupportSeal-hosted page that embeds the
  widget. *Default* security model: the link carries a **signed,
  single-product test token** (admin only, expires after 30 minutes), and
  the service accepts its own origin for that product **only** with a valid
  token. No allowlist entry is added. Test conversations are ordinary
  conversations and count for usage. A server with no signing secret hides
  the button.
- **Received**: "First message received", the start of the message and "Open
  inbox". This completes the wizard. Hosted, when a paid plan was picked
  before sign-up, the step also links "Continue to {plan} checkout". The
  same offer shows as a dismissible banner above dashboard pages for admins
  once a first conversation exists, except on Settings → Billing, which
  makes the offer next to the checkout buttons; a usage banner takes its
  place when both apply. The offer ends when an admin dismisses it or the
  workspace is on a paid plan (FR-USE-03).
- Mail is not a wizard step: the checklist tracks "Set up a support email address",
  and `/onboarding/mail` redirects here for old links.

### Setup checklist (persistent, after the wizard)

A `Card` (`components/ui/card.tsx`) with an "n of 6 complete" line and a
`Progress` bar (`components/ui/progress.tsx`). It appears:

- at the top of the inbox list's empty state while there are no
  Conversations, and
- as a sidebar footer entry "Setup n/6" that opens the checklist in a
  `Popover`/`Sheet` at any time.

Items (each: status icon, title, action button; completed items
collapse to a single struck-through line):

| # | Item | Done when | Action |
| --- | --- | --- | --- |
| 1 | Install the widget | A widget config request arrives from an allowed origin (or item 2 completes) | Show snippet (Product settings → Widget) |
| 2 | Send a test message | First Conversation exists for any Product | Open test page |
| 3 | Reply from your inbox | First agent reply sent | Open the Conversation |
| 4 | Set up a support email address | First inbound email received at the Product's forwarding address (FR-EMAIL-01) | Open email settings |
| 5 | Create a second product | Workspace has ≥ 2 Products | New Product flow; afterwards the inbox opens at All Products (second aha) |
| 6 | Invite a teammate | An invite has been sent | Open team settings |

- Agents don't see the checklist (all items are Admin actions except 3).
- When all items are done, the card shows a brief success state ("You're
  set up") and the sidebar entry disappears. The user can dismiss the
  checklist at any time ("Hide setup guide"); it stays reachable under
  Settings → Workspace.
- State is derived server-side from real data where possible, not from
  clicks, so it stays true across devices and teammates.

### Invited teammate

Accept-invite page (auth layout): shows "{Inviter} invited you to
{Workspace}" and asks for name and password (email is prefilled and
read-only). Then it lands directly in the inbox. No wizard, no checklist.
Expired/used invite: "This invitation is no longer valid. Ask {Workspace}'s
admin for a new one."

### Self-hosted first run (FR-HOST-01, the maintainer: single Workspace, blocked)

- Fresh install with no Workspace: `/` redirects to `/register`, headed
  "Set up SupportSeal". The first account becomes the Admin, and step 1
  (Product, with the Workspace name) is part of this first run.
- After the Workspace exists, public registration closes: `/register`
  shows "Registration is closed. Ask your administrator for an invitation."
- No billing, plan or hosted-service references anywhere in self-hosted
  onboarding. The test page is served by the self-hosted instance itself.

## Components

| Need | Source | Notes |
| --- | --- | --- |
| Step progress | `components/ui/form-wizard.tsx` (`FormWizard`, `WizardNav`) | Numbered, horizontal, `modern` |
| Fields | `components/ui/input.tsx`, `components/ui/label.tsx`, `components/ui/form-field.tsx` (`Field`, `FieldHint`) | |
| Colour swatches | `components/ui/radio-group.tsx` | Custom swatch rendering |
| Domains | `components/ui/tag-input.tsx` | Add remove-button aria-labels; hostname normalisation |
| Localhost toggle | `components/ui/switch.tsx` | |
| Checklist | `components/ui/card.tsx`, `components/ui/progress.tsx`, `components/ui/button.tsx` | |
| Success / errors | `components/ui/alert.tsx` | |
| Waiting state | `components/ui/spinner.tsx` or a pulsing dot | Reduced motion → static dot |
| Copy | new `CopyButton` | |
| Auth card | `app/(auth)/layout.tsx`, `app/(auth)/register/page.tsx` | Drop illustration/template copy |
| Widget preview | widget bundle in preview mode | See `chat-widget.md` |

Reference patterns (not code to copy): healthprovider
`DashboardActivationCard.tsx` (numbered activation steps tied to real
data), sealaudit `workspace-onboarding.tsx` (focused full-page onboarding
shell).

## States

| State | Behaviour |
| --- | --- |
| Validation | Inline field errors below each input on blur and submit; Continue stays enabled and focuses the first invalid field |
| Submitting | Button shows `Spinner` and "Creating…"; inputs disabled; no double submit |
| Server error | `Alert` danger above the actions; values preserved |
| Invalid domain entry | Chip rejected with inline message "Enter a hostname like app.example.com" |
| Duplicate Product name | Allowed (unrelated Products may share names); no error |
| Refresh mid-wizard | Resume at the first incomplete step (state comes from the server: Product exists? Domains exist?) |
| Waiting timed out | Troubleshooting disclosure (see step 3) |
| Realtime unavailable | Waiting card falls back to polling silently |
| Clipboard blocked | CopyButton error label; the snippet text is selectable |

## Responsive

- Wizard content `max-w-2xl`. The Product step is two columns on `≥ md`,
  one column below, with a launcher-only preview.
- `FormWizard` on `< md`: show only numbered circles with the current step
  title (the theme hides connector lines below `md`).
- Code blocks scroll horizontally and never wrap the key.
- The checklist card is full width in the list pane; on `< lg` it opens in
  a bottom `Sheet` from the sidebar entry.

## Accessibility

- Wizard steps: `<ol>` with `aria-current="step"`; the step heading is an
  `<h1>` focused on step change so screen readers announce it.
- Colour swatches are radio inputs with names ("Blue", "Violet"…) and a
  visible selected ring; custom hex has a label.
- The waiting card uses `role="status"` (polite) so the success is
  announced.
- The checklist is an `<ol>`; completed items expose "completed" in text.
- All actions are keyboard reachable; no drag-only interactions.

## Not in V1

Demo/seeded data (out of V1 by decision) · onboarding analytics funnels
(Umami out of V1) · plan selection or payment in onboarding · framework-specific
install guides (React/Vue/Next tabs) · import from other help desks · custom
greeting, logo or launcher position in the preview (V2) · email/DNS
verification wizard for custom sender domains (V2) · product tours or
coach marks · required onboarding survey.

## Decisions and defaults

See `docs/open-questions.md`, "Design decisions (2026-09-25)".

- **Test page**: *default:* a signed, single-Product, 30-minute test token
  (step 3). It still needs security review in the widget PR against
  FR-CHAT-01 and FR-SEC-01. If rejected, fall back to localhost-only
  testing with a downloadable HTML file.
- **Domains**: *default:* one list, exact hostnames, `*.` wildcard for
  subdomains.

## Open points

- **"Widget installed" detection**: item 1 assumes the service can observe
  widget config loads per Product. Not an FRD requirement. If not built,
  merge items 1 and 2.
- **Free-tier agent limit**: if Free limits agents (open),
  the "Invite a teammate" item must reflect it in hosted mode.
- **Email setup completion**: this design uses "first inbound email
  received" as proof. If the provider offers a verification ping, that can
  replace it.
