# Stave Design System

Source of truth for the web app in `apps/web`. Tokens live in `apps/web/app/globals.css` (`:root`).
Plain CSS and class names, no Tailwind.

**Name.** The product is Stave (`apps/web/lib/brand.ts`); the thing a trader buys is still a shield.
**Mark.** A shield outline crossed by the dashed barrier line (`components/Logo.tsx`, `app/icon.svg`). The outline takes the text colour, the barrier runs `--accent` to `--accent-2`. Minimum size 16px; never recolour, tilt or fill it.

## 1. Visual Theme & Atmosphere

A night trading desk, lit in blue. Ink-blue surfaces, hairline borders, numbers in mono. The
dashed **barrier line** marks a shield's strike wherever it appears (rail, chart, inline glyph,
selected state) and carries the accent.

- Mood: calm, exact, instrument-like inside the app; confident and a little cinematic on the
  landing page.
- Density: medium. Cards hold one idea; tables carry the detail.
- Colour is information: blue = the barrier and the action, gold = money paid back, green = done
  or safe, amber = close or expiring, red = liquidation.
- The landing page (`/`) may use the accent gradient, soft glows, a faint grid and one animated
  scene. App pages (`/positions` onward) stay flat: no gradients, glows or decoration; the price
  rail and the odds chart are the visuals.
- Dark by default, with a light theme. The header button steps through System, Light and Dark; the
  choice is kept in the browser and applied before first paint (`data-theme` on `<html>`).
- The app starts with no wallet. "Connect wallet" opens one dialog that lists the browser's
  wallets and a guest wallet; anything that needs a signature offers the same dialog in place.

## 2. Color Palette & Roles

How the palette was chosen:

- **One hue family for the neutrals.** Every surface, border and text colour is tinted toward the
  brand blue (hue about 225), so greys never fight the accent. Lightness steps carry the depth.
- **60 / 30 / 10.** Ink-blue backgrounds take about 60% of a screen, raised surfaces and text 30%,
  the accent 10%.
- **Analogous accent.** Blue `#7da2ff` to cyan `#4fd8ff` sit next to each other on the wheel, so
  the gradient reads as one colour moving, not two colours competing. Blue is also the colour
  least loaded with meaning on a trading screen, where green and red already mean profit and loss.
- **Complement for the payoff.** Gold `#f6c453` is opposite blue on the wheel, so it is the
  loudest thing on a blue page. It is spent only on money paid back to the trader.
- **Status colours from the split.** Green, amber and red keep their trading meaning, with
  lightness and saturation matched to the accent so none of them shouts louder than the others.

| Token | Value | Role |
|---|---|---|
| `--bg-deep` | `#06080d` | Devnet strip, segmented-control well |
| `--bg` | `#0a0d14` | Page |
| `--card` | `#10141e` | Cards, stat tiles, sheets |
| `--raised` | `#181d2a` | Buttons, inputs, menus, toasts, active nav |
| `--raised-hover` | `#20273a` | Hover on raised surfaces |
| `--line` | `rgba(180,196,255,.09)` | Default border, dividers |
| `--line-strong` | `rgba(180,196,255,.17)` | Hover border, floating surfaces |
| `--hover` | `rgba(180,196,255,.06)` | Ghost and nav hover wash |
| `--text` | `#eef1f8` | Primary text |
| `--text-2` | `#a6afc4` | Secondary text, labels |
| `--muted` | `#7f89a1` | Captions, table headers, meta (never smaller than 12px) |
| `--accent` | `#7da2ff` | Barrier line, selected, links, kickers |
| `--accent-2` | `#4fd8ff` | Far end of the accent gradient (landing headline, logo barrier) |
| `--accent-soft` / `--accent-line` | accent at 13% / 50% | Payout panel; selected border, focus ring |
| `--primary` / `--primary-hover` | `#3f66f5` / `#3458e6` | Primary button fill, with `--on-primary` `#ffffff` text |
| `--gold` | `#f6c453` | Money paid back: payout chip, "paid back" figure, Earn card |
| `--good` | `#3ddc97` | Done, protected, live dot (`--good-soft`, `--good-line` for messages) |
| `--warn` | `#f6c453` | Near the strike, expiring |
| `--bad` | `#ff6b6b` | Liquidation price, errors (`--bad-soft`, `--bad-line`) |
| `--scrim` | `rgba(3,5,10,.72)` | Sheet overlay |
| `--glass` | `rgba(10,13,20,.78)` | Sticky header, landing proof strip |
| `--glow-a` / `--glow-b` / `--glow-c` | blue 28%, cyan 14%, gold 10% | Landing page background light only |
| `--trace` / `--trace-soft` / `--grid` | text at 50% / 24%, line at 7% | Chart line, rail cushion, chart grid |

**Light theme** (`:root[data-theme="light"]`) redefines the same tokens, so no component knows which
theme it is in: page `#f4f6fb`, cards `#ffffff`, raised `#edf0f7`, text `#0d1220` / `#47506a` /
`#63708a`, accent `#2f55e6` to `#0a8fc0`, primary `#3157ea`, gold `#a87400`, good `#08804f`,
warn `#8f5d00`, bad `#cf3438`. Accents are darkened, not just reused, so text keeps its contrast
on white.

Rules: no hex or rgba literals outside the two token blocks. Status colour never appears without a word or a
dot beside it. Red text is for the liquidation price and errors only, never for a button. Gold is
never used for a button, a link or a warning that is not money.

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
blue dashed strike. Any view that names a strike shows either the rail or the inline `.barrier`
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
toasts and alerts 20. Primary buttons carry `--shadow-primary`, a soft blue lift.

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
| Intro | Once per session (`Splash`): a dot appears on an empty screen and traces the shield, an accent dot runs the barrier across it, the name rises, the screen lifts. 2.7s, CSS only, skipped under reduced motion |

Rules: animate `transform`, `opacity`, `clip-path` and stroke offsets only; never `transition: all`.
Entrances play once, on mount, never on scroll. No loop runs unless something is loading. Under
`prefers-reduced-motion` everything rests in its final state.

## 7. Do's and Don'ts

Do
- Put the money sentence first: what the user pays, and what is paid to them and when.
- Use mono for anything a trader would compare.
- Keep the blue accent for the barrier and the primary action, and gold for money paid back.
- Give every async action three visible states: pending, done with an explorer link, failed with
  the next step.
- Label the devnet context once, in the strip.

Don't
- Add a gradient, a glow or a decorative icon to an app page; those belong to the landing page only.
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
- Landing page sections use the `.lp-*` classes (`.lp-wrap`, `.lp-section`, `.lp-head`, `.lp-card`);
  the hero scene is `components/landing/WickScene.tsx`.
- Anything that signs: when `useWallet().address` is null, show "Connect a wallet to continue"
  wired to `openConnect`, never a disabled button.
- New screen: `<main>` → `.head` (h1, .sub) → `.stack` of `.card`s, each with `.card-h` and an `h2`.
- New money action: a `.sheet` in the order given in section 4, with `Phase` states
  idle / pending / done / error as in `TradeSheet.tsx`.
- Icons: `lucide-react`, 16px, `strokeWidth={1.5}`, `aria-hidden` unless the icon is the label.
- Before finishing: run the `web-design-guidelines` review on the changed files and check 1440
  and 390 with `playwright-cli`.
