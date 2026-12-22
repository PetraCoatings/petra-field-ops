"use client";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useLocale } from "next-intl";
import { localDate } from "@/domain/time/zoned";
import { applyOps, type PdOp, type PdTrip } from "@/domain/per-diem/per-diem";
import { toPerDiemError, type PerDiemError, type PerDiemRefusal } from "@/domain/per-diem/refusals";
import { dismissOutboxItem, outboxItems, perDiemSince, submitPerDiem, subscribeOutbox, type OutboxItem } from "@/lib/offline/outbox";

export type Failure = { error: PerDiemError; detail?: PerDiemRefusal };
export type RunOp = (op: PdOp, label: string) => Promise<Failure | null>;

const snapshot = () => JSON.stringify(outboxItems().filter((i) => i.kind === "perDiem"));

/** The trips as this phone knows them: the server's, plus changes made here that aren't sent yet. */
export function usePerDiem({ me, trips, timezone, rateCents, asOf, projectId, hrefFor }: {
  me: string;
  trips: PdTrip[];
  timezone: string;
  rateCents: number;
  /** When the server made this screen (it may have been opened from the copy saved on the phone). */
  asOf: number;
  projectId?: string;
  hrefFor: (op: PdOp) => string;
}): { trips: PdTrip[]; today: string; run: RunOp } {
  const router = useRouter();
  const [now, setNow] = useState(asOf);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const id = setInterval(tick, 60_000);
    return () => clearInterval(id);
  }, []);
  const raw = useSyncExternalStore(subscribeOutbox, snapshot, () => "[]");
  // A change being sent right now isn't shown yet: if it's refused, the form it
  // came from must still be there to say why.
  const [sending, setSending] = useState<readonly string[]>([]);
  const merged = useMemo(
    () => applyOps(trips, perDiemSince((JSON.parse(raw) as OutboxItem[]).filter((i) => !sending.includes(i.id)), me, asOf), { me, rateCents, projectId, dateOf: (iso) => localDate(Date.parse(iso), timezone) }),
    [raw, sending, trips, me, asOf, rateCents, projectId, timezone],
  );

  const run: RunOp = async (op, label) => {
    const id = crypto.randomUUID();
    setSending((s) => [...s, id]);
    const item = await submitPerDiem(me, id, { op, label, href: hrefFor(op), deviceTs: new Date().toISOString() }).finally(() => setSending((s) => s.filter((x) => x !== id)));
    if (!item) return { error: "storage" };
    if (item.state === "failed") {
      // They're looking at the form it came from: say why there, not on the Sync page too.
      dismissOutboxItem(item.id);
      return { error: toPerDiemError(item.error), detail: item.detail };
    }
    if (item.state === "synced") router.refresh();
    return null;
  };
  return { trips: merged, today: localDate(now, timezone), run };
}

export function useDates() {
  const locale = useLocale();
  return useMemo(() => {
    const day = (opts: Intl.DateTimeFormatOptions) => {
      const f = new Intl.DateTimeFormat(locale, { ...opts, timeZone: "UTC" });
      return (d: string) => f.format(new Date(`${d}T12:00:00Z`));
    };
    return { locale, short: day({ month: "short", day: "numeric" }), long: day({ weekday: "short", month: "short", day: "numeric" }) };
  }, [locale]);
}
