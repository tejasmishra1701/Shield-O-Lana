# Stave Design System

Source of truth for the web app in `apps/web`. Tokens live in `apps/web/app/globals.css` (`:root`).
Plain CSS and class names, no Tailwind.

**Name.** The product is Stave (`apps/web/lib/brand.ts`); the thing a trader buys is still a shield.
**Mark.** A shield outline crossed by the dashed barrier line (`components/Logo.tsx`, `app/icon.svg`). The outline takes the text colour, the barrier is always `--accent`. Minimum size 16px; never recolour, tilt or fill it.

## 1. Visual Theme & Atmosphere

A black terminal. Pure black page, near-black surfaces, hairline rules, off-white ink, numbers in
mono. One accent, gold, on the dashed **barrier line** and on money paid back. Nothing else has a hue
except status.

- Direction: exact, unflinching, dry. The world is an exchange screen at night.
- The chrome is monochrome. Navigation, buttons, borders, selection and focus are black, grey and
  off-white. The primary button is off-white with black text.
- Richness goes into two moments only: the hero chart (a wick crossing the gold strike) and the
  week's figures beside it. Elsewhere the price rail and the odds chart are the visuals.
- No gradients, gradient text, glows, coloured shadows, glass panels, pill badges, decorative icons
  or hover lifts, on the landing page or in the app. Sections are separated by hairlines and space,
  not by boxes.
- Dark by default, with a light theme. The header button steps through System, Light and Dark; the
  choice is kept in the browser and applied before first paint (`data-theme` on `<html>`).
- The app starts with no wallet. "Connect wallet" opens one dialog that lists the browser's
  wallets and a guest wallet; anything that needs a signature offers the same dialog in place.

## 2. Color Palette & Roles

How the palette was chosen:

- **Neutral ramp, no tint.** Black to off-white with nothing in between but greys, so the page
  never reads as a colour and the one accent has nothing to compete with.
- **One accent, used for one idea.** Gold marks the barrier and the payout: the line where the
  trader gets paid. On black it has the highest contrast of any warm hue without reading as an
  alarm, and it stays clear of the green and red that already mean profit and loss.
- **Status colours are separate from the accent.** Green, orange and red appear only with a word
  or a dot beside them. Warning is orange so it is never mistaken for the gold accent.

| Token | Value | Role |
|---|---|---|
| `--bg` / `--bg-deep` | `#000000` | Page, devnet strip, segmented-control well |
| `--card` | `#0a0a0a` | Cards, stat tiles, sheets, hero chart |
| `--raised` | `#141414` | Secondary buttons, inputs, menus, toasts, active nav |
| `--raised-hover` | `#1c1c1c` | Hover on raised surfaces |
| `--line` / `--line-strong` | white at 8% / 14% | Default border and rules; hover border, floating surfaces |
| `--hover` | white at 5% | Ghost and nav hover wash |
| `--text` | `#ededed` | Primary text |
| `--text-2` | `#a1a1a1` | Secondary text, labels |
| `--muted` | `#8a8a8a` | Captions, table headers, meta (never smaller than 12px) |
| `--primary` / `--primary-hover` | `#ededed` / `#ffffff` | Primary button fill, with `--on-primary` `#0a0a0a` text |
| `--accent` (= `--gold`) | `#e8b84a` | Barrier line, strike, pool dots, payout figures |
| `--accent-soft` | gold at 10% | Payout panel |
| `--accent-line` | text at 40% | Selected border, focus ring, input focus (neutral on purpose) |
| `--good` | `#4cc38a` | Done, protected (`--good-soft`, `--good-line` for messages) |
| `--warn` | `#f0883e` | Near the strike, expiring |
| `--bad` | `#e5484d` | Liquidation price, errors (`--bad-soft`, `--bad-line`) |
| `--scrim` | black at 72% | Sheet overlay |
| `--glass` | black at 86% | Sticky header only |
| `--trace` / `--trace-soft` / `--grid` | text at 50% / 24%, white at 6% | Chart line, rail cushion, chart grid |

**Light theme** (`:root[data-theme="light"]`) redefines the same tokens, so no component knows which
theme it is in. It is warm paper, not grey: page `#f5f2ea`, cards `#fffdf8`, raised `#efeadf`, text
`#1c1915` / `#554d43` / `#6e6559`, primary `#1c1915` with paper text, accent and gold `#9c6500`,
good `#1a7a43`, warn `#b4500a`, bad `#c2312f`, borders ink at 10% and 18%. Two things stay black
in light mode, because they are the live screen: the devnet strip and the hero chart. They redefine
the tokens on themselves, so their contents draw exactly as in the dark theme.

Rules: no hex or rgba literals outside the two token blocks. Status colour never appears without a word or a
dot beside it. Red text is for the liquidation price and errors only, never for a button. Gold is
never used for a button, a link, a selection or a warning.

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
gold dashed strike. Any view that names a strike shows either the rail or the inline `.barrier`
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

Z-order: sticky header 5, sheet 10 (a sheet opened over another sits one above it), menus 10,
toasts and alerts 20.

### Motion

`--ease: cubic-bezier(.22,1,.36,1)`; `--d-fast: 120ms` (press), `--d-base: 150ms` (hover, colour,
border), `--d-enter: 300ms` (sheets, toasts, menus, messages).

| Moment | What moves |
|---|---|
| Route change | A 2px accent line fills across the top until the next page mounts (`RouteProgress`) |
| Page entrance | The page fades; the header, then each card or stat tile, rises 8px, 60ms apart; table rows fade in |
| Data | The strike line grows down the rail, the odds bar grows from the left, the fair-price curve draws, pool dots pop |
| Loading | Skeletons shaped like the content shimmer; a busy button (`aria-busy`) shows a 14px spinner beside its label |
| Live values | A number that changed on a poll fades up once (`.settle`); nothing bounces |
| Sheets | Rise in over 300ms, sink out over 160ms; dock from the bottom on a phone |
| Buttons | Primary lifts 1px on hover, everything presses to 98%; an arrow icon nudges 2px |
| Brand | The barrier draws across the mark on load and marches once on hover |
| Intro | Once per session (`Splash`): a dot appears on an empty screen and traces the shield, an accent dot runs the barrier across it, the name rises, the screen lifts. about 3.9s, CSS only, skipped under reduced motion |

Rules: animate `transform`, `opacity`, `clip-path` and stroke offsets only; never `transition: all`.
Entrances play once, on mount, never on scroll. No loop runs unless something is loading. Under
`prefers-reduced-motion` everything rests in its final state.

## 7. Do's and Don'ts

Do
- Put the money sentence first: what the user pays, and what is paid to them and when.
- Use mono for anything a trader would compare.
- Keep gold for the barrier and money paid back, and everything else monochrome.
- Give every async action three visible states: pending, done with an explorer link, failed with
  the next step.
- Label the devnet context once, in the strip.

Don't
- Add a gradient, a glow, a glass panel, a pill badge or a decorative icon anywhere.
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

Install lives in the header (download icon, beside the theme button) and in the landing footer
(`components/InstallButton.tsx`). Chrome and Edge get the one-click prompt; Safari and Firefox get a
sheet with the steps for that device. The button hides once the app runs installed.

The site is a progressive web app (`app/manifest.ts`, `public/sw.js`): standalone display, maskable
icons, shortcuts to My Shields, Markets and Earn. The service worker caches only hashed build assets
and icons; pages, prices and API calls always come from the network, and a failed navigation shows
`public/offline.html`. Layout honours `env(safe-area-inset-*)` on every edge.

## 9. Agent Prompt Guide

- Start from an existing class before writing CSS; if a rule is new, add it to `globals.css`
  under the matching comment block and use tokens only.
- Landing page sections use the `.lp-*` classes (`.lp-wrap`, `.lp-section`, `.lp-head`, ruled lists
  `.lp-steps`, `.lp-rows`, `.lp-assets`); no cards there;
  the hero scene is `components/landing/WickScene.tsx`.
- Anything that signs: when `useWallet().address` is null, show "Connect a wallet to continue"
  wired to `openConnect`, never a disabled button.
- New screen: `<main>` → `.head` (h1, .sub) → `.stack` of `.card`s, each with `.card-h` and an `h2`.
- New money action: a `.sheet` in the order given in section 4, with `Phase` states
  idle / pending / done / error as in `TradeSheet.tsx`.
- Icons: `lucide-react`, 16px, `strokeWidth={1.5}`, `aria-hidden` unless the icon is the label.
- Before finishing: run the `web-design-guidelines` review on the changed files and check 1440
  and 390 with `playwright-cli`.
