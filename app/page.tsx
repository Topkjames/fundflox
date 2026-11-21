
export default function Home() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-slate-950 px-6 text-white">
      <div className="w-full max-w-2xl text-center">
        <div className="mb-8 inline-flex items-center rounded-full border border-emerald-400/20 bg-emerald-400/10 px-4 py-2 text-sm text-emerald-300">
          Business Finance Management
        </div>

        <h1 className="text-5xl font-bold tracking-tight sm:text-7xl">
          Fund<span className="text-emerald-400">Flox</span>
        </h1>

        <p className="mt-6 text-lg leading-8 text-slate-300 sm:text-xl">
          Smarter money management for growing businesses.
        </p>

        <p className="mx-auto mt-5 max-w-lg text-sm leading-7 text-slate-400">
          Track your business finances, plan daily allocations, manage
          financial obligations and build a clearer picture of your money.
        </p>

        <div className="mt-10">
          <div className="inline-flex items-center gap-2 rounded-xl bg-emerald-400 px-6 py-3 font-semibold text-slate-950">
            <span className="h-2 w-2 rounded-full bg-slate-950" />
            Development in progress
          </div>
        </div>

        <p className="mt-16 text-xs tracking-wide text-slate-500">
          FUND FLOX · BUILT FOR GROWING BUSINESSES
        </p>
      </div>
    </main>
  );
}
