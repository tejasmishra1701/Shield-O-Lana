import Link from "next/link";

export const metadata = { title: "How Stave works" };

const PROGRAM = "8dsAqyHQKeVkygeMXTb4FDDgEUWHxM9KdpsJsa8zoTyJ";
const PM_AMM = "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y";
const MUSDC = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";
const account = (a: string) => `https://explorer.solana.com/address/${a}?cluster=devnet`;

const SECTIONS: { id: string; title: string; body: React.ReactNode }[] = [
  {
    id: "shield",
    title: "What a shield is",
    body: (
      <>
        <p>
          A shield is a payout that triggers on one event: the price of SOL, BTC or ETH touching a strike before an expiry. You set the strike at your perp position&apos;s liquidation price. If the price gets there, even
          for a moment, the shield pays your cover in USDC. The payout does not depend on where the price goes afterwards.
        </p>
        <p>
          Under the hood each shield is a holding of YES shares in a barrier market. One YES share pays 1 USDC if the strike is touched and nothing if it is not. A shield with 100 USDC of cover is 100 YES shares, and the
          premium is what those shares cost.
        </p>
      </>
    ),
  },
  {
    id: "strike",
    title: "Strike and expiry",
    body: (
      <>
        <p>
          The strike is your liquidation price plus a 0.25% buffer, rounded toward the current price onto the market grid (0.50 for SOL, 10 for ETH, 250 for BTC). The buffer is there because a perp venue liquidates on
          its own mark price, which can differ slightly from the oracle. Rounding toward the current price means a liquidation caused by price always implies a touch.
        </p>
        <p>There are three windows:</p>
        <ul>
          <li>Day: expires at the next 00:00 UTC that is at least 3 hours away.</li>
          <li>Week: expires at the next Friday 00:00 UTC that is at least 24 hours away.</li>
          <li>Demo: expires in about 10 minutes, on a finer grid, so a touch can be seen quickly. It exists for trying the product.</li>
        </ul>
        <p>For Day and Week the strike must sit at least 1% from the current price. Closer than that, the position is too near liquidation to insure at a sensible price.</p>
        <p>If the market for your strike does not exist yet, Stave creates it when you ask for a quote.</p>
      </>
    ),
  },
  {
    id: "price",
    title: "How the premium is set",
    body: (
      <>
        <p>
          Each market has its own pool on the pm-AMM, an automated market maker built for outcome shares. The premium is the pool&apos;s price for the YES shares you buy, plus a 2% pool fee. Larger covers move the price
          more, and a single shield can take at most 25% of the YES the pool holds.
        </p>
        <p>
          Stave also computes a fair price: the probability that the price touches the strike before expiry, from the last 7 days of hourly volatility. The sheet shows both numbers. A keeper trades each pool back toward
          the fair price every 5 minutes when the gap grows past 2 points or 25% of fair, so the pool price stays close to the odds.
        </p>
        <p>Your transaction carries a minimum number of shares. If the pool moves by more than 1% before it lands, the purchase fails and nothing is spent.</p>
      </>
    ),
  },
  {
    id: "touch",
    title: "How a touch is decided",
    body: (
      <>
        <p>
          Only a price signed by the Pyth oracle network counts. A touch is recorded on-chain when someone submits a signed Pyth price that is at or beyond the strike, published between the market&apos;s opening and its
          expiry. The program verifies the signatures itself.
        </p>
        <p>
          The keeper checks prices every second and submits touches. It is not the only one who can: any wallet can submit the proof. If you believe a touch was missed, use Prove a touch on My Shields or on the market.
          Stave searches the price history for a qualifying price and hands your wallet the transaction to sign. Proofs are accepted until 10 minutes after expiry.
        </p>
      </>
    ),
  },
  {
    id: "payout",
    title: "Getting paid",
    body: (
      <>
        <p>
          Once a market is touched, a shield on it can be claimed straight away with Claim now. You do not have to wait for expiry. After expiry and the 10-minute proof window the market resolves, and a touched shield can
          be claimed at 1 USDC a share at any time.
        </p>
        <p>You can also sell a shield back to its pool before expiry at the pool&apos;s current price, for example when you have closed the position it was protecting.</p>
      </>
    ),
  },
  {
    id: "margin",
    title: "Cover paid as margin",
    body: (
      <>
        <p>
          A payout you have to claim arrives after the liquidation it was meant to soften. So a shield can be bought with the top-up on: the same transaction that buys it delegates its YES shares to the Stave program
          and opens a margin account for your wallet. From then on nobody needs your signature.
        </p>
        <p>
          The moment the strike is touched, the keeper calls the program, which redeems the delegated shares and puts the USDC into your margin account, before expiry and usually within a minute. Anyone may make that
          call. The program only accepts it for a touched market, only for the cover you delegated, and can only send the money to the margin account of the shield&apos;s owner. You can withdraw from the margin account to
          your wallet at any time.
        </p>
        <p>
          On devnet the margin account belongs to Stave, so it shows the mechanism and does not change a position on Phoenix. A venue that integrates Stave would point the payout at its own margin account for the
          position.
        </p>
      </>
    ),
  },
  {
    id: "venue",
    title: "Inside a venue's order ticket",
    body: (
      <>
        <p>
          The <Link href="/venue">Venue</Link> page shows Stave where it belongs: in the order ticket. Ticking one box adds the shield to the order, sized to the margin and struck at the liquidation price, and one
          signature places both. The perp order on that page is simulated. The shield, the delegation and the top-up are real devnet transactions.
        </p>
        <p>
          The same ticket is available on its own at <Link href="/embed/ticket">/embed/ticket</Link>, for a venue to embed in a frame while it builds the two calls into its own ticket.
        </p>
      </>
    ),
  },
  {
    id: "limits",
    title: "What a shield does not cover",
    body: (
      <>
        <p>
          A shield pays on a price move to the strike and on nothing else. A liquidation caused by funding payments, added size, withdrawn margin or losses on other positions in a cross-margin account pays nothing unless
          the price also reaches the strike.
        </p>
        <p>
          The reverse also holds: the shield pays when the strike is touched whether or not your venue liquidated you. Venues liquidate on their own mark price, so the two can differ at the edge. The 0.25% buffer makes
          the shield the more likely of the two to trigger.
        </p>
        <p>A shield is a fixed payout. It does not grow with your position, and it ends at expiry. Renew it from My Shields to stay protected.</p>
      </>
    ),
  },
  {
    id: "trade",
    title: "Trading both sides",
    body: (
      <>
        <p>
          Every market can be traded directly on the Markets page. Buying YES backs a touch. Buying NO backs no touch: it pays 1 USDC a share if the strike is never reached, which is the same as selling protection.
          Either side can be sold back to the pool before expiry.
        </p>
      </>
    ),
  },
  {
    id: "earn",
    title: "Providing liquidity",
    body: (
      <>
        <p>
          On the Earn page you can add USDC to any open pool. The pool uses it to sell shields, so you are underwriting them. A deposit starts level: it returns about what you put in whichever way the market ends. From
          then on each shield the pool sells shifts your position. If the price stays away from the strike you keep the premiums. If it touches, your share of the pool pays the cover.
        </p>
        <p>
          You can withdraw before expiry. Liquidity comes back as YES and NO shares; matched pairs convert to USDC at 1 each, and any remainder can be sold or held to resolution. The 2% pool fee is not paid to liquidity
          providers. The pm-AMM splits it between its own treasury and the market creator.
        </p>
      </>
    ),
  },
  {
    id: "vault",
    title: "The vault",
    body: (
      <>
        <p>
          The vault underwrites a whole day of shields with one deposit. Each series belongs to one Day expiry. Deposits are taken at par until they close, 20 hours before that expiry, and until then you can take your
          deposit back in full.
        </p>
        <p>
          When deposits close the keeper spreads the series evenly over that day&apos;s open pools. The program enforces where the money can go: only into Stave&apos;s own open markets, and only ones that expire before
          the series settles. After the pools resolve, anyone can bring the capital home, and the series settles 15 minutes after expiry. You then withdraw your share of what came back.
        </p>
        <p>
          A series earns when prices stay away from the strikes and loses when they touch. In a devnet test, 100 USDC in a pool that was not touched returned 100.67, and 100 USDC in a pool that was touched returned
          84.79. A series can settle below what was deposited.
        </p>
      </>
    ),
  },
  {
    id: "alerts",
    title: "Alerts",
    body: (
      <>
        <p>
          Stave tells you when one of your shields is touched, when it enters the last part of its window, and when it expires without a touch. The bell in the top bar turns on browser notifications, which reach you in
          other tabs for as long as Stave is open somewhere in the browser. Nothing is sent when it is closed.
        </p>
      </>
    ),
  },
  {
    id: "devnet",
    title: "Devnet and play money",
    body: (
      <>
        <p>
          Stave runs on Solana devnet. The USDC is a test token, mUSDC, with no value: the Faucet button gives a wallet 1,000 of it and a little SOL for fees. Positions shown from Phoenix are real mainnet positions, read
          only. Stave never signs anything on mainnet.
        </p>
        <p>
          You can use the guest wallet that Stave keeps in this browser, or connect your own wallet set to Devnet. The guest wallet&apos;s key stays in the browser&apos;s storage, so clearing site data loses it.
        </p>
        <div className="kv">
          <span className="k">Shield program</span>
          <span className="v">
            <a href={account(PROGRAM)} target="_blank" rel="noreferrer">
              {PROGRAM}
            </a>
          </span>
          <span className="k">pm-AMM program</span>
          <span className="v">
            <a href={account(PM_AMM)} target="_blank" rel="noreferrer">
              {PM_AMM}
            </a>
          </span>
          <span className="k">mUSDC mint</span>
          <span className="v">
            <a href={account(MUSDC)} target="_blank" rel="noreferrer">
              {MUSDC}
            </a>
          </span>
        </div>
      </>
    ),
  },
];

export default function Docs() {
  return (
    <main id="main" tabIndex={-1}>
      <div className="head">
        <div>
          <h1>How Stave works</h1>
          <p className="sub">Liquidation protection for perp traders: a payout when the price touches your liquidation price, decided by signed oracle prices and paid on-chain</p>
        </div>
      </div>
      <div className="docs">
        <nav className="docs-nav" aria-label="Sections">
          {SECTIONS.map((s) => (
            <a key={s.id} href={`#${s.id}`}>
              {s.title}
            </a>
          ))}
        </nav>
        <div className="stack">
          {SECTIONS.map((s) => (
            <section className="card prose" id={s.id} key={s.id}>
              <h2>{s.title}</h2>
              {s.body}
            </section>
          ))}
          <section className="card prose">
            <h2>Start</h2>
            <p>
              Add a position on <Link href="/positions">Positions</Link> and shield it, see what the last week would have cost and paid on <Link href="/replay">Replay</Link>, or underwrite a pool on <Link href="/earn">Earn</Link>.
            </p>
          </section>
        </div>
      </div>
    </main>
  );
}
