import { api } from "./role-users";

/**
 * Asks the test database a tiny question every few seconds while the browser
 * tests run, and prints how long it took to answer: a test that ran out of time
 * because the database was slow then looks different from a broken one.
 */
export function watchDatabaseSpeed(): () => void {
  const samples: { at: string; ms: number; ok: boolean }[] = [];
  const timer = setInterval(async () => {
    const began = Date.now();
    const ok = await api("/rest/v1/app_settings?select=*&limit=1", { signal: AbortSignal.timeout(30_000) }).then((r) => r.ok, () => false);
    samples.push({ at: new Date(began).toISOString().slice(11, 19), ms: Date.now() - began, ok });
  }, 3000);
  timer.unref();
  return () => {
    clearInterval(timer);
    const ms = samples.map((s) => s.ms).sort((a, b) => a - b);
    if (!ms.length) return;
    const at = (q: number) => ms[Math.min(ms.length - 1, Math.floor(ms.length * q))];
    console.log(`Test database answers: ${ms.length} asked, half under ${at(0.5)} ms, 95% under ${at(0.95)} ms, slowest ${ms[ms.length - 1]} ms`);
    for (const s of samples) if (!s.ok || s.ms > 2000) console.log(`  ${s.at} UTC: ${s.ok ? "" : "FAILED after "}${s.ms} ms`);
  };
}
