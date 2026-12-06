# Stave Design System

Source of truth for the web app in `apps/web`. Tokens live in `apps/web/app/globals.css` (`:root`).
Plain CSS and class names, no Tailwind.

**Name.** The product is Stave (`apps/web/lib/brand.ts`); the thing a trader buys is still a shield.
**Mark.** A shield outline crossed by the teal dashed barrier line (`components/Logo.tsx`, `app/icon.svg`). The outline takes the text colour, the barrier is always `--accent`. Minimum size 16px; never recolour, tilt or fill it.

## 1. Visual Theme & Atmosphere

A night trading desk. Graphite surfaces, hairline borders, numbers in mono. One accent: the teal
dashed **barrier line**, which marks a shield's strike wherever it appears (rail, chart, inline
glyph, selected state). Nothing else is teal.

- Mood: calm, exact, instrument-like. A tool a trader leaves open, not a marketing page.
- Density: medium. Cards hold one idea; tables carry the detail.
- Colour is information: teal = protected or paid, amber = close or expiring, red = liquidation.
- No gradients, glows, glass, emoji or decorative illustration. The price rail and the odds chart
  are the visuals.
- Dark by default, with a light theme. The header button steps through System, Light and Dark; the
  choice is kept in the browser and applied before first paint (`data-theme` on `<html>`).

## 2. Color Palette & Roles

| Token | Value | Role |
|---|---|---|
| `--bg-deep` | `#0f0f10` | Devnet strip, segmented-control well, sticky header tint |
| `--bg` | `#141415` | Page |
| `--card` | `#19191b` | Cards, stat tiles, sheets |
| `--raised` | `#232325` | Buttons, inputs, menus, toasts, active nav |
| `--raised-hover` | `#2a2a2d` | Hover on raised surfaces (replaces the literal) |
| `--line` | `rgba(237,237,237,.08)` | Default border, dividers |
| `--line-strong` | `rgba(237,237,237,.14)` | Hover border, floating surfaces |
| `--hover` | `rgba(237,237,237,.05)` | Ghost and nav hover wash (replaces .04 and .06) |
| `--text` | `#ededed` | Primary text, primary button fill |
| `--text-2` | `#a1a1a6` | Secondary text, labels |
| `--muted` | `#85858b` | Captions, table headers, meta (4.9:1 on `--card`; never smaller than 12px) |
| `--accent` / `--good` | `#4fcfae` | Barrier line, protected, paid, selected |
| `--accent-soft` | `rgba(79,207,174,.12)` | Payout panel, success message |
| `--accent-line` | `rgba(79,207,174,.45)` | Selected border, focus ring, input focus |
| `--warn` | `#e0a84a` | Near the strike, expiring |
| `--bad` | `#e5484d` | Liquidation price, errors |
| `--bad-soft` | `rgba(229,72,77,.12)` | Error message |
| `--bad-line` | `rgba(229,72,77,.3)` | Error message border |
| `--scrim` | `rgba(5,5,6,.7)` | Sheet overlay |
| `--glass` | `rgba(15,15,16,.92)` | Sticky header |
| `--trace` / `--trace-soft` / `--grid` | text at 50% / 24% / 6% | Chart line, rail cushion, chart grid |

**Light theme** (`:root[data-theme="light"]`) redefines the same tokens, so no component knows which
theme it is in: page `#f6f6f4`, cards `#ffffff`, raised `#f1f1ee`, text `#17171a` / `#55555c` /
`#6b6b73`, accent and good `#0b7f65`, warn `#946000`, bad `#c62f35`, borders ink at 10% and 18%.
Every text colour keeps at least 4.5:1 on its surface in both themes.

Rules: no hex or rgba literals outside the two token blocks. Status colour never appears without a word or a
dot beside it. Red text is for the liquidation price and errors only, never for a button.

## 3. Typography Rules

Geist for words, Geist Mono for every number, price, address, countdown and percentage
(`font-variant-numeric: tabular-nums`). Two weights: 400 and 500.

| Role | Token | Size / line | Weight | Use |
|---|---|---|---|---|
| Display | `--t-display` | 44 / 48, -0.02em | 500 | Hero headline only |
| Title | `--t-title` | 32 / 36, -0.01em (28 / 32 under 720px) | 500 | Page `h1` |
| Promise | `--t-promise` | 24 / 32, -0.01em | 500 | Sheet headline |
| Figure | `--t-figure` | 28 / 1 mono (32 in the page header) | 400 | Stat values |
| Heading | `--t-heading` | 15 / 20 | 500 | Card `h2`, row titles |
| Lede | `--t-lede` | 16 / 26 | 400 | Hero paragraph only |
| Body | `--t-body` | 14 / 20 | 400 | Default |
| Small | `--t-small` | 13 / 18 | 400 | Nav, labels, messages, small buttons |
| Caption | `--t-caption` | 12 / 16 | 400 | Table headers, meta, notes |

Rules: these nine sizes, nothing in between. No uppercase, no letter-spaced labels. Headings use
`text-wrap: balance`; prose uses `text-wrap: pretty` and a 44rem measure. Sentence case
everywhere. `…` not `...`. Money through `usd()` / `Intl.NumberFormat`, never hand-formatted.

## 4. Component Stylings

**Buttons** (`button`, `a.button`). Height 36, radius 8, 500 14px, padding 0 16. `small` 32 / 13px.
`icon` 32 square, always with `aria-label`. `wide` 44 tall, full width, one per sheet.
- Default: `--raised` with `--line`; hover `--raised-hover` and `--line-strong`; press `scale(.98)`.
- Primary: `--text` fill, `--bg` text. One per view: the action that moves money.
- Ghost: transparent, `--text-2`; hover `--hover` wash and `--text`.
- Disabled: 45% opacity. Pending keeps its width and reads "Confirming…".
- On touch screens every control is at least 44px tall.

**Cards** (`.card`, `.stat`, `.hero-card`). `--card`, `--line`, radius 16, padding 24 (20 under
720px). Flat: no shadow, no hover lift unless the whole card is a link. Never a card in a card;
inside a card, separate with a `--line` rule.

**Stat tiles** (`.stats` > `.stat`). Label 13 `--text-2`, value in Figure, meta in Caption. Grid of
2, 3 or 4, gap 16, collapsing 4 → 2 → 1.

**Tables.** Header in Caption `--muted`, rows 16px vertical padding with `--line` rules, numbers
right-aligned mono, actions in the last column as small buttons. Rows highlight with `--hover`
when the pointer is over them. Under 720px the card scrolls sideways.

**Inputs** (`input`, `select`). Height 36 (44 on touch), `--raised`, radius 8, mono for numbers.
Every control has a visible label, a `name`, and `autocomplete="off"`. Focus: `--accent-line`
border plus the global focus ring. Errors sit under the field in `--bad`.

**Segmented control** (`.seg`) for 2 to 4 exclusive choices; **choice tabs** (`.tab`) when each
choice needs a line of explanation. Selected = `--raised` with an `--accent-line` border.

**Sheet** (`.overlay` > `.sheet`). Max 560 wide, radius 20, `--card`, `--line-strong`,
`--shadow-sheet`. Order: meta line and close, promise, choices, quote (`.kv`), payout panel
(`.pays`), one wide primary button, note. Closes on Escape and scrim click, traps focus, returns
focus to the opener, `overscroll-behavior: contain`. Under 720px it docks to the bottom edge.

**Messages.** `.msg good|bad` inline next to what they describe. `.toast` bottom right for wallet
notes, `.alerts` bottom left for shield alerts; both `aria-live="polite"`.

**State dot** (`.state`). 6px dot plus a word: live, good, warn, bad.

**Price rail** (`.rail`). The signature component: spot dot, entry tick, red liquidation tick,
teal dashed strike. Any view that names a strike shows either the rail or the inline `.barrier`
glyph.

**Empty and loading.** Empty states say what will appear and offer the next action. Loading uses
skeleton rows the height of the real content, not a line of text, so nothing jumps.

## 5. Layout Principles

Spacing is a 4px base. Tokens: `--s-1: 4` `--s-2: 8` `--s-3: 12` `--s-4: 16` `--s-5: 20`
`--s-6: 24` `--s-8: 32` `--s-10: 40` `--s-12: 48` `--s-16: 64` `--s-24: 96`. Gaps, padding and margins stay on this scale.

- Page: `main` max 1200, padding 40 / 24 / 96 (32 / 16 / 64 under 720px).
- Every page opens the same way: `.head` with `h1`, one `.sub` sentence, and at most one figure
  or control on the right. 32 below the head, 24 between cards (`.stack`), 20 under a card header.
- One `h1` per page, `h2` per card, no skipped levels. One primary action per view.
- Left edges align: header brand, page title, card edges and table first columns share a line.
- Layout comes from classes. `style={{}}` only for computed positions (rail markers, bar widths).

Radii tokens: `--r-xs: 4` (icons, tags) · `--r-sm: 8` (buttons, inputs, nav) ·
`--r-md: 12` (messages, menus, toasts, tabs, segmented wells) · `--r-lg: 16` (cards) ·
`--r-xl: 20` (sheets) · `--r-full: 999px` (dots, bars).

## 6. Depth & Elevation

Depth comes from surface steps, not shadows: `--bg` → `--card` → `--raised`. Shadows only on
things that float.

| Level | Token | Value | Use |
|---|---|---|---|
| 0 | none | border `--line` | Cards, tiles, tables |
| 1 | `--shadow-inset` | `inset 0 1px 0 rgba(255,255,255,.06)` | Active nav, selected segment or tab |
| 2 | `--shadow-pop` | `0 8px 24px rgba(0,0,0,.4)` | Menus, toasts, alerts |
| 3 | `--shadow-sheet` | `0 24px 64px rgba(0,0,0,.5)` | Sheets |

Z-order: sticky header 5, sheet 10, menus 10, toasts and alerts 20.

### Motion

`--ease: cubic-bezier(.22,1,.36,1)`; `--d-fast: 120ms` (press), `--d-base: 150ms` (hover, colour,
border), `--d-enter: 300ms` (sheets, toasts, menus, messages).

| Moment | What moves |
|---|---|
| Route change | A 2px teal line fills across the top until the next page mounts (`RouteProgress`) |
| Page entrance | The page fades; the header, then each card or stat tile, rises 8px, 60ms apart; table rows fade in |
| Data | The strike line grows down the rail, the odds bar grows from the left, the fair-price curve draws, pool dots pop |
| Loading | Skeletons shaped like the content shimmer; a busy button (`aria-busy`) shows a 14px spinner beside its label |
| Live values | A number that changed on a poll fades up once (`.settle`); nothing bounces |
| Sheets | Rise in over 300ms, sink out over 160ms; dock from the bottom on a phone |
| Buttons | Primary lifts 1px on hover, everything presses to 98%; an arrow icon nudges 2px |
| Brand | The barrier draws across the mark on load and marches once on hover |
| Intro | Once per session (`Splash`): a dot appears on an empty screen and traces the shield, a teal dot runs the barrier across it, the name rises, the screen lifts. 2.7s, CSS only, skipped under reduced motion |

Rules: animate `transform`, `opacity`, `clip-path` and stroke offsets only; never `transition: all`.
Entrances play once, on mount, never on scroll. No loop runs unless something is loading. Under
`prefers-reduced-motion` everything rests in its final state.

## 7. Do's and Don'ts

Do
- Put the money sentence first: what the user pays, and what is paid to them and when.
- Use mono for anything a trader would compare.
- Keep teal for the barrier and its outcomes.
- Give every async action three visible states: pending, done with an explorer link, failed with
  the next step.
- Label the devnet context once, in the strip.

Don't
- Add a second accent, a gradient, a glow or an icon as decoration.
- Use red or amber for emphasis that is not risk.
- Nest cards, stack shadows, or round anything past 20px.
- Hide information behind hover only; touch has no hover.
- Write "Submit", "Continue" or "Click here": buttons say the action and the amount
  ("Buy YES for 5.00 USDC").

## 8. Responsive Behavior

| Width | Change |
|---|---|
| ≥ 1100 | Full header on one line; 4-up stats; position rows in 3 columns |
| < 1100 | Header wraps; nav on its own line, scrolling sideways |
| < 960 | Form fields 3-up; position rail drops under its row; hero stacks; stats 4 → 2 |
| < 860 | Docs nav moves above the content |
| < 720 | Page padding 16; `h1` 28; stats and fields narrow to 1 or 2 columns; tables scroll in their card; sheets dock to the bottom; controls 44px tall; toasts span the width |

Checked at 1440, 1024, 768 and 390. No sideways scroll on the page at 320. Fixed surfaces respect
`env(safe-area-inset-*)`.

### Installed app

The site is a progressive web app (`app/manifest.ts`, `public/sw.js`): standalone display, maskable
icons, shortcuts to My Shields, Markets and Earn. The service worker caches only hashed build assets
and icons; pages, prices and API calls always come from the network, and a failed navigation shows
`public/offline.html`. Layout honours `env(safe-area-inset-*)` on every edge.

## 9. Agent Prompt Guide

- Start from an existing class before writing CSS; if a rule is new, add it to `globals.css`
  under the matching comment block and use tokens only.
- New screen: `<main>` → `.head` (h1, .sub) → `.stack` of `.card`s, each with `.card-h` and an `h2`.
- New money action: a `.sheet` in the order given in section 4, with `Phase` states
  idle / pending / done / error as in `TradeSheet.tsx`.
- Icons: `lucide-react`, 16px, `strokeWidth={1.5}`, `aria-hidden` unless the icon is the label.
- Before finishing: run the `web-design-guidelines` review on the changed files and check 1440
  and 390 with `playwright-cli`.
