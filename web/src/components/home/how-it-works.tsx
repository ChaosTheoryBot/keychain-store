const steps = [
  {
    n: "1",
    title: "Create",
    body: "Upload your company logo or describe what you want.",
  },
  {
    n: "2",
    title: "Customize",
    body: "Choose colors, preview your keychain, and make it your own.",
  },
  {
    n: "3",
    title: "Make It Yours",
    body: "We manufacture your custom keychain and ship it directly to you.",
  },
] as const;

export function HowItWorks() {
  return (
    <section id="how-it-works" className="scroll-mt-20 bg-background-elevated py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <h2 className="font-display text-3xl font-semibold tracking-tight text-charcoal sm:text-4xl">
          How It Works
        </h2>
        <p className="mt-3 max-w-2xl text-muted">
          Three simple steps from idea to a durable printed keychain. No 3D
          experience required.
        </p>
        <ol className="mt-12 grid gap-10 sm:grid-cols-3">
          {steps.map((step) => (
            <li key={step.n}>
              <span className="font-display text-sm font-semibold text-accent">
                Step {step.n}
              </span>
              <h3 className="mt-2 font-display text-xl font-semibold text-charcoal">
                {step.title}
              </h3>
              <p className="mt-2 text-muted">{step.body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
