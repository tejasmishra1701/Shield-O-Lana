import Link from "next/link";

export default function NotFound() {
  return (
    <main id="main" tabIndex={-1}>
      <div className="head">
        <div>
          <h1>Page not found</h1>
          <p className="sub">There is nothing at this address</p>
        </div>
      </div>
      <Link className="button" href="/positions">
        Go to Positions
      </Link>
    </main>
  );
}
