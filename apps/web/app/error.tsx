"use client";

export default function PageError({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <main id="main" tabIndex={-1}>
      <div className="head">
        <div>
          <h1>This page failed to load</h1>
          <p className="sub">Your wallet and shields are not affected. Try again, and if it keeps failing the devnet RPC or the keeper may be down</p>
        </div>
      </div>
      <div className="msg banner bad" role="alert">
        {error.message}
      </div>
      <button className="primary" onClick={reset}>
        Try again
      </button>
    </main>
  );
}
