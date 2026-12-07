# Brand — V1 design

Status: design direction for the build thread. The maintainer decided (2026-09-25) that
**SupportSeal** is the product name. The brand colour was mint green until
2026-12-06, when the maintainer chose a **wax-seal red** on neutral greys
instead: mint with forest-green slabs and green-tinted greys read as a stock
AI-generated site palette. This doc defines the palette, design tokens and
logo direction. It replaces the kit's original placeholder violet primary
(`#7367f0`) and its purple-tinted neutrals everywhere in the SupportSeal app.

**Domain (maintainer, 2026-09-29):** the official domain is
[supportseal.app](https://supportseal.app) — the name stays SupportSeal after
a rename shortlist; `supportseal.com` is investor-held and not pursued. Host
layout (apex vs `app.` subdomain) is decided at deployment
([issue #5](https://github.com/Supportseal/SupportSeal-app/issues/5)).

**UI kit baseline:** `src/components` and `src/styles/tokens.css` (paths relative to `src/`). Tokens live in `styles/tokens.css`
(light on `:root`, dark on `.dark`) and are mapped to Tailwind in
`app/globals.css`. Keep the `--vx-*` names so kit components work
unchanged, apart from the component adjustments listed below.

## Brand in one line

A deep wax-seal red (`#B93A22`) as the one action colour, with a brighter
signature seal red (`#EA5A3F`) for the logo, dark mode and highlights, on
neutral charcoal and grey. Red is the accent, not the field: large slabs are
charcoal ink. All text and interactive states meet WCAG 2.2 AA in light and
dark mode.

## Palette

### Seal-red scale (reference)

| Step | Hex | Contrast vs white | Use |
| --- | --- | --- | --- |
| seal-50 | `#FDF0EC` | 1.11 | Tints |
| seal-100 | `#FBEBE7` | 1.16 | `--vx-primary-label` (selected rows, active nav) |
| seal-300 | `#F08F78` | 2.36 | Decorative |
| **seal-400** | **`#EA5A3F`** | 3.48 | **Signature seal red** (`--vx-brand-seal`): logo tile, highlights on ink. Large text or UI boundary only; never body text on light surfaces |
| seal-500 | `#C8402A` | 4.97 | Decorative |
| **seal-700** | **`#B93A22`** | **5.69** | **Light-mode primary**: buttons, links, focus, active states; wordmark accent ("Seal") on light surfaces |
| seal-800 | `#9E301B` | 7.26 | Light-mode primary hover/pressed |
| dark primary | `#FF7F66` | — | Dark-mode primary (6.99:1 on the dark surface); hover `#FF9A86` |
| **ink** | **`#15181A`** | 17.84 | **Brand ink** (`--vx-brand-ink`): code/snippet slabs, logo glyph on seal red (5.12:1), wordmark lead ("Support") on light surfaces |

Text on ink slabs uses `--vx-ink-text` (`#ECEEEF`, 15.32:1).

### Neutrals (true grey)

| Role | Light | Dark |
| --- | --- | --- |
| Page background (`--vx-body-bg`) | `#F6F7F7` | `#111314` |
| Surface (`--vx-surface`) | `#FFFFFF` | `#181B1D` |
| Surface 2 (`--vx-surface-2`) | `#F0F1F2` | `#141618` |
| Hover (`--vx-hover`) | `#ECEEEF` | `#212528` |
| Heading text (`--vx-heading`) | `#16191B` | `#ECEEEF` |
| Body text (`--vx-body`) | `#464C50` | `#C3C8CB` |
| Muted text (`--vx-muted`) | `#626A6F` | `#959CA0` |
| Divider (`--vx-border`) | `#E0E3E5` | `#2B3033` |
| Control border (`--vx-border-strong`) | `#7C8489` | `#686F74` |

The original kit `--vx-muted` (`#A5A3AE`, about 2.5:1) failed AA for the hints and
timestamps it's used for. The new muted value passes 4.5:1 on every surface.

### Status colours

Status hues are chosen to be distinguishable from the primary: danger is a
crimson (hue ≈ 340°), clearly bluer than the orange-leaning seal red
(≈ 10°), so a destructive button never reads as a normal primary action.
Status is never conveyed by colour alone (badge text or icon always
accompanies it).

| Status | Light fill/text | Light label bg | Dark fill/text | Dark label bg |
| --- | --- | --- | --- | --- |
| Success | `#1E7B34` | `#E5F3E8` | `#5AD17A` | `rgba(90,209,122,0.16)` |
| Danger | `#B0174A` | `#FCE8EE` | `#FF8FB0` | `rgba(255,143,176,0.16)` |
| Warning | `#8F5500` | `#FDF0DC` | `#F2B544` | `rgba(242,181,68,0.16)` |
| Info | `#0E6BA0` | `#E3F0F8` | `#5CB8EC` | `rgba(92,184,236,0.16)` |
| Secondary | `#626A6F` | `#EFF1F2` | `#959CA0` | `rgba(149,156,160,0.16)` |

## Design tokens (`styles/tokens.css`)

`src/styles/tokens.css` is the source of the values above (light on
`:root`, dark on `.dark`); the marketing site keeps a byte-identical copy
(its app-mirror test). Tailwind names in `app/globals.css` `@theme inline`:
`--color-brand-seal`, `--color-brand-ink`, `--color-ink-text`,
`--color-ink-soft`, `--color-ink-rule`, `--color-logo-lead`,
`--color-logo-accent`, `--color-border-strong` and
`--color-{primary,secondary,success,danger,warning,info}-contrast`. Keep the
sidebar, header, radius and spacing layout tokens exactly as in the original
kit.

## Contrast verification

Computed with the WCAG 2.x relative-luminance formula. Dark-mode label
backgrounds are the rgba values composited over `--vx-surface`.

| Pair | Light | Dark | Requirement |
| --- | --- | --- | --- |
| Heading on surface / page bg | 17.66 / 16.46 | 14.87 / 16.01 | 4.5 text |
| Body on surface / hover | 8.71 / 7.49 | 10.26 / 9.15 | 4.5 text |
| Muted on surface / page bg / hover | 5.51 / 5.13 / 4.74 | 6.21 / 6.69 / 5.55 | 4.5 text |
| Primary text on surface / page bg | 5.69 / 5.30 | 6.99 / 7.52 | 4.5 text |
| Primary text on primary-label (active nav, label buttons) | 4.91 | 5.60 | 4.5 text |
| Primary text on hover | 4.89 | 6.24 | 4.5 text |
| Contrast text on primary fill (solid button) | 5.69 | 7.67 | 4.5 text |
| Contrast text on primary hover fill | 7.26 | 9.24 | 4.5 text |
| Control border on surface / page bg | 3.81 / 3.55 | 3.39 / 3.65 | 3.0 UI boundary |
| Focus outline (primary) on surface | 5.69 | 6.99 | 3.0 UI |
| Success text on surface / label | 5.33 / 4.65 | 8.93 / 6.48 | 4.5 text |
| Danger text on surface / label | 6.85 / 5.84 | 8.08 / 5.98 | 4.5 text |
| Warning text on surface / label | 6.06 / 5.39 | 9.45 / 6.74 | 4.5 text |
| Info text on surface / label | 5.79 / 4.98 | 7.85 / 5.83 | 4.5 text |
| Contrast text on status fills | 5.33–6.85 | 8.45–10.18 | 4.5 text |
| Secondary: contrast text on fill / body on label | 5.51 / 7.69 | 6.69 / — | 4.5 text |
| Brand ink on signature seal red (logo glyph) | 5.12 | 5.12 | 4.5 (logos exempt; kept anyway) |
| Wordmark lead on surface / page bg | 17.84 / 16.62 | 14.87 / 16.01 | 4.5 (see "Logo contrast") |
| Wordmark accent on surface / page bg | 5.69 / 5.30 | 6.99 / 7.52 | 4.5 (see "Logo contrast") |

Notes:

- `--vx-border` (1.29 light / 1.30 dark) is for decorative dividers only.
  Inputs, selects, checkboxes, radios, switches (off state) and other
  control outlines use `--vx-border-strong`, to meet WCAG 1.4.11 non-text
  contrast.
- A selected list row's `bg-primary-label` fill is only 1.16:1 against
  white, so the selection must also carry the 3px primary inset border
  (5.69:1), as specified in `support-inbox.md`.
- Do not use seal-400 or lighter for body text on light surfaces.

## Required component adjustments (original kit → SupportSeal)

1. **Solid variants use contrast tokens, not `text-white`**: `button.tsx`,
   `badge.tsx`, `alert.tsx` (`solid`), `card.tsx` (`solid`), active
   `sidebar.tsx` links and `tabs.tsx` triggers switch `text-white` to
   `text-{color}-contrast`. Otherwise dark mode puts white text on
   `#FF7F66` (2.4:1).
2. **Remove hard-coded violet shadows**: the `rgba(115,103,240,…)` shadows in
   `button.tsx`, `sidebar.tsx` and `tabs.tsx` (and the status-coloured
   rgba shadows in `button.tsx`) become
   `color-mix(in srgb, var(--vx-primary) 35%, transparent)` (or the matching
   status token). Grep for `115,103,240` and `#7367f0`; neither may remain.
3. **Control borders**: `input.tsx`, `select.tsx`, `checkbox.tsx`,
   `radio-group.tsx`, `tag-input.tsx`, `switch.tsx` (off track) use
   `border-border-strong`.
4. **Fallbacks**: `lib/theme.ts` `FALLBACK` values mirror the new light
   tokens.
5. **Logo**: `components/layout/logo.tsx` gets the SupportSeal mark below;
   the placeholder violet gradient is removed.

## Logo direction

Refreshed 2026-10-04 from the maintainer's reference artwork (horizontal lockup with
"Support" in ink and "Seal" in the brand colour; icon-only tile with a seal face).
Recoloured 2026-12-06 from mint to seal red; the geometry is unchanged.

- **Mark: "support seal"**: a rounded-square tile (radius ≈ 28% of its size,
  the same family as the `ProductMark`) in signature seal red `#EA5A3F`, holding
  a white speech bubble with a brand-ink (`#15181A`) outline and its tail at
  the bottom-left. Inside the bubble sits a minimal seal face: two dot eyes,
  a rounded nose, a w-shaped mouth and two short whiskers per side. 64-unit
  grid, 4-unit outline (2px at 32px), flat colours, no gradients
  (no gradients, no decoration). The geometry lives once in
  `src/components/layout/logo.tsx`; `src/app/icon.svg` is generated from it
  (`sealMarkSvg()`, asserted equal in a unit test).
- **Wordmark**: the configured name (`siteConfig.name`, never hard-coded) in Public Sans Bold (700), `-0.02em` tracking. When the
  name ends in the brand short name, it splits in two tones (`--vx-logo-lead`
  and `--vx-logo-accent`, see "Logo contrast"): "Support" in brand ink and
  "Seal" in deep seal red on light surfaces; "Support" in the heading tone and
  "Seal" in dark-mode seal red on dark surfaces. Any other configured name
  renders in one colour (the lead tone).
- **Lockups**: horizontal (mark + wordmark: sidebar, auth pages, onboarding,
  marketing header and footer); mark-only (collapsed sidebar, favicon, app
  icon). Clear space = ¼ of the mark height.
- **Dark-surface variant** (reference 07, 2026-10-04): ink tile
  (`#15181A`) with the same bubble scaled to 74% inside a thick seal-red band,
  a thin ink ring and the white interior; the face stays ink. The in-app
  mark switches to it in dark mode (same SVG, `dark:` classes). On a dark
  field the ink tile blends in and the red-banded bubble carries the mark,
  so use it at 32px and up only; never as the favicon (see "Logo
  contrast").
- **Site assets** (rasterised from the SVG mark): `src/app/icon.svg` (seal-red
  tile in every colour scheme),
  `src/app/favicon.ico` (16/32/48 px), `src/app/apple-icon.png` (180 px,
  full-bleed seal red), `public/icons/icon-192.png`, `icon-512.png` and
  `icon-maskable-512.png` (content inside the 80% safe zone), referenced by
  `src/app/manifest.ts` (light variant; `favicon.ico` is the light-only
  legacy fallback). The brand card (`src/components/marketing/brand-card.tsx` in the private `supportseal-marketing` repository)
  is rendered at build time from the mark, the configured name and tagline,
  with flat corner waves: light for Open Graph
  (`src/app/(marketing)/opengraph-image.tsx`, same repository), dark-surface for X/Twitter
  (`twitter-image.tsx`).
- **Brand kit** (`public/brand/`, for README, press and partner use; the app
  itself renders the `Logo` component): `mark-light.svg` (seal-red tile, any
  surface), `mark-dark.svg` (dark-surface variant), and the horizontal
  lockups `logo-horizontal-light.svg` / `logo-horizontal-dark.svg`. The marks
  equal `sealMarkSvg()` output (unit test). The lockups are the mark plus the
  wordmark converted to Public Sans Bold outlines (64-unit height, 20-unit
  gap, 44-unit type, cap height centred on the mark), so they render the same
  without the font installed. They are the one deliberate exception to "the
  name never appears in image files" (`marketing-site.md`, now in the private `supportseal-marketing` repository): regenerate them
  after a rename; the unit test fails while their `aria-label` differs from
  `siteConfig.name`.
- **Widget**: no SupportSeal branding in V1 (unchanged).

### Logo contrast

Decided 2026-10-05 (re-measured for seal red 2026-12-06):

- **Wordmark text meets 4.5:1 on its surface in both tones**, even though
  logotypes are exempt from WCAG 1.4.3: the lockup sits at text size in the
  sidebar, auth pages and marketing chrome, where it is read as text.
- **Light surfaces** (`#FFFFFF`, `#F6F7F7`, `#F0F1F2`): "Support" in brand ink
  `#15181A` (17.84 / 16.62 / 15.77), "Seal" in seal-700 `#B93A22` (5.69 /
  5.30 / 5.03). Signature seal red (3.48:1) is never wordmark text on light.
- **Dark surfaces** (`#181B1D`, `#111314`, ink `#15181A`): "Support" in
  `#ECEEEF` (14.87 / 16.01 / 15.32), "Seal" in `#FF7F66` (6.99 / 7.52 / 7.20).
- **Tile**: signature seal red stays the tile colour everywhere (logos, app
  icons, favicon). The favicon does not switch with `prefers-color-scheme`:
  the red tile is 3.47:1 against `#35363A` and 4.62:1 against `#202124`
  (WCAG 1.4.11), and on light tab bars (`#DEE1E6`, white) the ink bubble
  outline carries the shape at 13.6 / 17.8:1.
- Tokens: `--vx-logo-lead` / `--vx-logo-accent` (`text-logo-lead`,
  `text-logo-accent`); standalone assets use the mirrored `WORDMARK_HEX` in
  `logo.tsx` (unit test keeps them in sync and asserts the ratios).

## Product colours vs the brand

- Product primary colours are customer data and never replace brand tokens
  in the dashboard chrome (`app-shell.md`, `product-switcher.md`).
- Because the brand is red, the onboarding/Product-settings preset
  swatches leave out red and orange, which sit close to `#B93A22` and `#EA5A3F`.
  Otherwise a Product mark reads as app UI. Suggested presets (all with
  auto black/white letter contrast): `#2563EB` blue, `#7C3AED` violet,
  `#DB2777` pink, `#15803D` green, `#0F766E` teal, `#CA8A04` amber,
  `#0891B2` cyan, `#475569` slate. Customers may still pick any hex.
- The chat widget uses the **Product** colour, not SupportSeal red, and
  shows no SupportSeal branding in V1 (a "Powered by" line is not
  specified anywhere; add it only if the maintainer asks).

## Not in V1

Brand illustration system · marketing-site art direction (marketing is out
of V1; launch direction in `marketing-site.md` in the private `supportseal-marketing` repository) · custom font licensing (Public Sans stays) · per-Workspace
white-labelling of the dashboard · high-contrast theme beyond AA.
