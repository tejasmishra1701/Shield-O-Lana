# Stave: the full explainer

A script to read aloud, or to talk from, for someone who has never heard of the project. Every section stands on its own. The early sections use plain words; the technical depth arrives in part 6. Lines in *italics* are notes for you, not lines to say.

---

## Part 1. The one-breath version

Stave is liquidation protection for people who trade with leverage.

You pay a small premium, and if the price ever hits your liquidation level before a deadline, you get your money back. It runs on Solana, the price that decides it comes from the Pyth oracle, and there is no company in the middle deciding whether you get paid. The program pays automatically.

The line we use: **Stave off the wick.**

---

## Part 2. The problem, for someone who doesn't trade

*Start here if the listener doesn't know what a perp or a liquidation is.*

Let me set the scene first.

A lot of crypto trading happens in something called perpetual futures, "perps" for short. A perp lets you bet on a price going up or down with leverage. Say you put down 100 dollars and pick 10x leverage. Now you are trading as if you had 1,000 dollars. If the price goes up 5%, you make 50 dollars, which is half your money. Very attractive.

The catch is the other direction. With 10x leverage, a move of roughly 10% against you wipes out your 100 dollars. Before that happens, the exchange steps in and closes your position for you. That's called a **liquidation**. Your 100 dollars is gone, and the position is gone.

Here is the part that makes people furious. Crypto prices are spiky. The price will often drop sharply for a few seconds or minutes and then bounce right back. Traders call that a **wick**, because on a price chart it looks like a thin candle wick sticking down. If that wick reaches your liquidation price, even for one second, you are out. Then the price comes back up to where it was, and you watch the trade you were right about go on without you.

So the trader wasn't wrong about the direction. They were wrong about one bad minute. And they lost everything they put in.

That's the problem Stave solves.

---

## Part 3. What Stave does, in plain words

Stave sells one simple thing: **a payout if the price touches a level before a deadline.**

Here's how a trader uses it.

1. You have a leveraged position. Stave reads it and knows your liquidation price.
2. Stave offers you a **shield** sitting just inside that liquidation price. You choose how much you want back if it gets hit. Usually that's your margin, the money you'd lose.
3. You see the price of that protection up front, before you sign anything. That's your **premium**.
4. If the price touches that level before the deadline, the shield pays you. If it never does, the shield expires and you've spent the premium, like any insurance you didn't need.

A concrete example, with round numbers:

- SOL is trading at 150 dollars.
- You go long with 10x leverage and 100 dollars of margin. Your liquidation price is about 136 dollars.
- Stave puts the shield at 136.50, a hair inside your liquidation price, so any price move that liquidates you is guaranteed to trigger the shield first.
- For one day of cover, the market prices the chance of a touch at about 2.5%. So 100 dollars of cover costs around **2.60 dollars**.
- If SOL wicks down to 136 tonight, you get liquidated, and Stave pays you 100 dollars. Your margin is back. You can re-enter the trade.
- If SOL never gets there, you've paid 2.60 dollars for a day of sleeping well.

The same thing works the other way for shorts: if you're betting on the price falling, your shield sits above you and pays if the price spikes up.

*If they ask "isn't a week cheaper per day?": no. Over a week the chance of a 10% move is much higher, so the same cover costs around 40 dollars. The app shows both so the trader can see the difference.*

---

## Part 4. The three things we added that make it more than insurance

*This is the part that turns it from a neat idea into a product. Each one answers a question people ask right after they understand part 3.*

### 1. It can stop the liquidation, not just refund it

The obvious question is: "If you're paying me back after I'm liquidated, why not just save the position?"

So we built that. When you buy a shield you can tick one box: **"Pay it into my margin account at the touch."** You give the program permission, in advance, to deliver the payout straight into a margin account in your name. The moment the price touches your shield level, our bot, the keeper, triggers the payout, and the money lands as fresh collateral. You don't sign anything at that moment, and you don't need to be awake.

Why that matters: more collateral on the same position pushes your liquidation price further away. A shield that tops up your margin at the touch can keep the position alive through the wick, instead of refunding you after it died. On our Venue page you can watch it happen: the position's margin goes up by the cover, and its liquidation price moves away from the market.

*Be honest here: the margin account is ours, on devnet. A real perp exchange would accept this payout into its own margin. That is the integration we're pitching to venues.*

### 2. It fits inside the exchange's order ticket

People don't want a separate app for protection. They want it where they place the trade.

So we built an **order ticket**, the box where you choose long or short, size and leverage, with one extra checkbox: "Add a shield." Tick it, and when you place the order you sign once and get the position and its protection together, with the payout already set to go into margin.

Any exchange can drop it in as a small embed, or call the same two steps from its own ticket. On our Venue page the perp order itself is simulated, because we can't place real perp orders on devnet, but the shield, the permission and the top-up are real on-chain transactions.

### 3. Anyone can be the other side, through a vault

Every insurance product needs someone to take the other side and earn the premiums. Before, that was our own treasury. Now there's a **vault**.

You deposit USDC into a daily series. When deposits close, the program spreads that money evenly across all of that day's shield markets, and it physically cannot send it anywhere else. It comes back when those markets settle: plus the premiums if prices stayed away from the strikes, minus the payouts if some got touched. Everyone in the series shares the result in proportion to what they put in.

In our tests, an untouched pool returned about 100.67 for every 100 deposited. A touched one returned about 84.79. So it's a real risk with a real return, not a free lunch, and the app says so.

---

## Part 5. Who it's for

*The "user base" question.*

**Leveraged traders.** These are the main users. Anyone holding a perp position who has been wicked out before and is tired of it. Stave reads live positions from Phoenix, a perp exchange on Solana, and can protect any position on any exchange if you type it in by hand: asset, side, entry, leverage, margin.

**Careful traders who currently stay away from leverage.** People who would trade with leverage if one bad minute couldn't wipe them out. For an exchange, these are new customers.

**Speculators.** Every shield is a market: "will SOL touch 136.50 by midnight?" Anyone can buy YES or NO on it. They're the natural counterparty to traders, and they keep the prices honest.

**Underwriters and liquidity providers.** People with idle USDC who want a yield from selling protection. They use the vault, or they can add liquidity to a single market directly.

**Perp exchanges and wallets.** The ticket and the margin payout are built to be embedded. An exchange gets a feature that makes leverage feel safer and keeps traders in the game after a wick, instead of losing them.

*Where things stand today: it runs on Solana devnet with play money, so the people using it right now are testers. The live stats page counts users, trades, volume, fees, cover sold and payouts. Most of that activity is our own testing. Don't present it as real customers.*

---

## Part 6. How it works under the hood

*For a technical listener. You can skip this for anyone else.*

### The building block: a barrier market

A shield is a holding of YES shares in a **barrier market**. A barrier market asks a yes-or-no question about a price path, not a closing price: "Does SOL touch K at any moment before time T?" One YES share pays 1 USDC if it does and nothing if it doesn't. So buying 100 USDC of cover means buying 100 YES shares.

That's different from a normal option. A normal put only cares where the price is at expiry. A wick that recovers by expiry pays nothing on a put, and that's exactly the case that kills leveraged traders. A barrier pays on the path, so it pays on the wick.

### Pricing: an AMM, not a desk

Each strike and expiry is its own pool on the **PREDICT pm-AMM**, a prediction-market automated market maker on Solana. The premium you pay is simply the pool's price for YES. There's no quote desk and no one setting prices by hand.

Why an AMM? A trader needs a firm price the moment a strike exists. An order book would need a market maker on every single strike. A parimutuel pool doesn't have a price until it closes. The pm-AMM also thins out its liquidity as expiry approaches, which fits markets with a fixed deadline.

Next to the pool price, the app shows a **fair price**: the mathematical probability that the price touches the strike before expiry, from a standard model of price movement, using SOL's real volatility over the past week plus a safety margin. A keeper rebalances the pool when it drifts too far from fair, within a fixed budget.

### Resolution: decided by a signed price, not a person

- The price source is **Pyth**, an oracle network that publishes cryptographically signed prices.
- A **touch** is a signed Pyth price, inside the market's time window, at or through the strike. Whoever submits it, our program verifies the signature on-chain and marks the market touched.
- **Anyone** can submit a touch. Our keeper watches prices continuously and usually does it within about a second, but if it ever missed one, any user could prove the touch themselves from Pyth's historical prices. There's a "Prove a touch" path for exactly that, and a ten-minute grace period after expiry for late proofs.
- Our program is the **only authority** over these pm-AMM markets. No human, including us, can set an outcome. After expiry, a touched market resolves YES and an untouched one resolves NO.

### Getting paid

- **Instant claim.** The pm-AMM normally pays only after expiry. To pay right at the touch, the program pairs your YES shares with worthless NO shares (worthless because the market is already decided) and redeems the pair for 1 USDC each, straight away.
- **Margin delivery.** If you ticked the margin box, you approved the program in advance to move your YES shares. At the touch, the keeper calls `auto_claim`, which redeems them and pays the USDC into your margin account. The program checks everything: that the market really was touched, that you opted in, and that it pays only into *your* account.
- **Sell early.** Closed your trade before expiry? Sell the shield back to the pool at the current price. You're never locked in.

### The vault, technically

Each series is a program account with share accounting. Deposits come in at par until a cutoff. After the cutoff the keeper deploys the money, but the program only allows it into open Stave pools that expire before the series settles. When pools resolve, anyone can unwind them back into the vault. Once everything is back, the series settles and each depositor withdraws their pro-rata share. The vault's collateral account is fixed by the program, so nobody can swap in a fake account to settle against. We found that hole in our own review and closed it with a test written first.

### The pieces

| Piece | What it is |
|---|---|
| On-chain program | Written in Rust with Anchor on Solana. Creates markets, verifies Pyth touches, resolves markets, records shields, runs the vault and margin accounts. |
| pm-AMM | The external prediction-market AMM. Holds the pools, mints YES and NO tokens, handles swaps and payouts. |
| Pyth | Signed prices, posted on-chain when a touch needs proving. |
| Phoenix | A perp exchange. We read traders' positions and liquidation prices from mainnet, read-only. |
| Keeper | An always-on service. Creates the ladder of markets, watches prices, submits touches, resolves, rebalances, runs the vault and auto-claims. |
| Web app | Next.js. Positions, shields, markets, earn, venue, replay, stats and docs. Installable as an app, with browser alerts. |
| Helius | RPC provider for both networks. |

Three assets, SOL, BTC and ETH, each with a ladder of strikes around the current price, in daily and weekly expiries.

The program has 44 invariant tests that simulate the full chain locally. The shared SDK has 71 tests covering the pricing maths, and the keeper has 22. Full cycles have also run on devnet: create, buy, touch, pay into margin, vault deploy, unwind, settle, withdraw.

---

## Part 7. Why use it, compared with not using it

*This is the "why should I care" part. Walk through each alternative a trader already has.*

**Doing nothing.** One wick takes 100% of your margin. With a shield, a wick costs you the premium, a couple of percent, and you get your margin back or keep the position alive.

**A stop-loss.** That's the usual answer, and it's worse than it sounds. A stop-loss sells your position *during* the wick, at the worst price, often with slippage, and then you're out when the price recovers. In a fast move it can fill well past your stop. A shield doesn't close anything. It pays you when the wick happens, so the wick becomes the moment you get paid, not the moment you lose.

**Lower leverage.** It works, but it ties up much more capital for the same exposure. Two or three percent of premium is usually cheaper than doubling your margin.

**Adding extra margin just in case.** Same issue: that money sits idle all the time. The shield delivers extra margin only at the moment you need it, and only costs the premium.

**The exchange's insurance fund.** That protects the exchange from bad debt. It doesn't give the trader anything.

**Options.** A put pays on where the price ends, not where it went, so a recovered wick pays nothing. And there's no simple on-chain option sized to your exact liquidation price and margin.

**Trusting a protection provider.** A centralised "liquidation protection" product asks you to trust a company to pay. Here the payout is enforced by the program and decided by a signed oracle price that anyone can submit. There's no claims process and no one can refuse.

And for the other users:

- **Speculators** get a market type that didn't exist before: bets on whether a price touches a level, not where it closes.
- **Underwriters** get a yield that comes from real demand for protection, with the risk spelled out.
- **Exchanges** get safer-feeling leverage, fewer traders lost to wicks, and a one-checkbox integration.

### Why Solana

- A premium of a few dollars only makes sense when transactions cost a fraction of a cent.
- Pyth's pull oracle lets anyone prove a past price on-chain, which is what makes "anyone can submit a touch" possible.
- Phoenix positions and liquidation prices are readable on-chain.
- The pm-AMM lives here.

---

## Part 8. The honest limits

*Say these yourself before anyone asks. It builds trust.*

- **It's devnet play money today.** Nothing here is real money. Selling price protection for real money is regulated in most places, so a mainnet launch needs legal review first.
- **It covers a price move only.** If you get liquidated because of funding payments, adding size, withdrawing margin, or losses elsewhere in a cross-margin account, the shield doesn't pay. The app says this right under the quote, and it warns you if you've added leverage so your liquidation now comes before your shield.
- **Price sources can differ.** The exchange might use a slightly different price than Pyth. That's why the strike sits a quarter of a percent inside your liquidation price.
- **The premium is real money.** Most shields expire without paying, like most insurance. A week of cover at high leverage can be expensive, because the risk really is high.
- **Underwriters can lose.** A touched pool pays out cover, and a vault series can come back below what was deposited.
- **The keeper is a service we run.** It is not trusted with outcomes, since anyone can prove a touch, but it does the convenient parts: creating markets, rebalancing, auto-claiming.
- **The venue page simulates the perp order.** The protection side is real; the perp itself isn't, until a venue integrates.

---

## Part 9. Show them

*If you have a screen, this is the best order.*

1. **Landing page.** The replay of a 10x SOL long opened on each of the last 7 days, with and without a shield.
2. **Positions.** Open a demo position, or enter one by hand. Hit Shield and show the quote: strike, cover, premium, fair price, and the one-line exclusion.
3. **My Shields.** The protected position, then a touched one being paid.
4. **Venue.** The order ticket with the shield checkbox. One signature. Then the position's margin going up and its liquidation price moving away at the touch.
5. **Earn.** The vault: deposit into today's series, see when it goes to work and when it settles.
6. **Markets.** The ladder of strikes, with YES prices next to the fair price.
7. **Stats.** On-chain activity, every number with an explorer link.

---

## Part 10. Closing

*Bring it back to the person.*

If you've ever traded with leverage, you know the feeling of being right about the direction and still losing everything to one bad minute. Stave turns that minute into the moment you get paid, or, if your exchange plugs it in, the moment your position gets topped up and survives.

It's priced by a market, decided by a signed price anyone can check, paid by a program nobody can stop, and funded by anyone who wants to underwrite it.

Stave off the wick.

---

## Questions people ask

**"Who pays me if I'm touched?"** The pool. The money comes from the people who sold that protection, the liquidity providers and vault depositors, through the pm-AMM. The program enforces it.

**"What if your bot goes down?"** You can prove the touch yourself with a signed Pyth price. There's a grace period after expiry for exactly that.

**"Can you, the builders, change the outcome?"** No. The program is the only authority over the markets, and it only accepts a verified Pyth price.

**"Why not just buy a put?"** A put pays on the closing price. A wick that recovers pays nothing on a put but liquidates you anyway. A barrier pays on the touch.

**"Is it cheap?"** For one day at moderate leverage, a few percent of the cover. For a week at high leverage, much more. The price is the market's odds, and the app shows both windows side by side.

**"How does the exchange make money from this?"** More traders willing to use leverage, fewer traders lost to wicks, and protection sold inside its own ticket. The fee split with venues is a business decision for later.

**"Is it live?"** It's live on Solana devnet with play money, with a public web app and a hosted keeper. Mainnet waits for legal review.
