import { brand } from "@/config/brand";

export function Extras() {
  return (
    <section className="py-20">
      <div className="mx-auto grid max-w-6xl gap-12 px-4 sm:px-6 lg:grid-cols-2">
        <div>
          <h2 className="font-display text-2xl font-semibold text-charcoal sm:text-3xl">
            Optional NFC upgrade
          </h2>
          <p className="mt-3 text-muted">
            Add a thin NFC sticker so your keychain can open a URL you choose.
            Surface-mounted and recessed options are supported in the pipeline;
            programming is tracked in the production dashboard. NFC is not
            claimed as “ready” until physically tested on your hardware.
          </p>
          {!brand.supported.nfcUpgrade ? (
            <p className="mt-2 text-sm text-soft-gray">Currently unavailable.</p>
          ) : null}
        </div>
        <div>
          <h2 className="font-display text-2xl font-semibold text-charcoal sm:text-3xl">
            Bulk ordering
          </h2>
          <p className="mt-3 text-muted">
            Quantity pricing starts from ${brand.pricing.startingFromUsd} per
            keychain, then steps down for identical designs through 2–4, 5–9,
            10–19, 20–49, 50–99, and 100–249. Orders of 250+ of one design need
            a custom quote. See our{" "}
            <a href="/pricing" className="text-accent underline-offset-2 hover:underline">
              Pricing
            </a>{" "}
            page for the full table.
          </p>
        </div>
      </div>
    </section>
  );
}
