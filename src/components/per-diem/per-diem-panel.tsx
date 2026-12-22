"use client";
import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Banknote } from "lucide-react";
import { buttonClasses } from "@/components/ui/button-styles";
import { balanceFor, tripPeople, type PdTrip } from "@/domain/per-diem/per-diem";
import { FailureNote } from "./failure-note";
import { Check, DateInput } from "./fields";
import { SignScreen, type ToSign } from "./sign-screen";
import type { SignTexts } from "./texts";
import { PersonSelect, TripView, useChange, type Person, type TripContext } from "./trip-view";
import { useDates, usePerDiem } from "./use-per-diem";

/** Per diem on the job screen. Everything here also works from the copy saved on the phone, with no signal. */
export function PerDiemPanel({
  me,
  canManage,
  isAdmin,
  projectId,
  jobName,
  trips: fromServer,
  names,
  people,
  crew,
  timezone,
  rateCents,
  asOf,
  texts,
}: {
  me: string;
  canManage: boolean;
  isAdmin: boolean;
  projectId: string;
  jobName: string;
  trips: PdTrip[];
  names: Record<string, string>;
  people: Person[];
  /** Checked by default when a trip starts: the people assigned to the job. */
  crew: string[];
  timezone: string;
  rateCents: number;
  asOf: number;
  texts: SignTexts;
}) {
  const t = useTranslations("perDiem");
  const { short } = useDates();
  const { trips, today, run } = usePerDiem({ me, trips: fromServer, timezone, rateCents, asOf, projectId, hrefFor: () => `/jobs/${projectId}#per-diem` });
  const [starting, setStarting] = useState(false);
  const [signing, setSigning] = useState<ToSign | null>(null);
  const byId = useMemo(() => new Map([...people.map((p) => [p.id, p.name] as const), ...Object.entries(names)]), [people, names]);
  const nameOf = (id: string | null) => (id ? (byId.get(id) ?? "?") : "?");

  if (!canManage && trips.length === 0) return null;
  const running = trips.find((x) => x.status === "active" && x.end === null);
  const past = trips.filter((x) => x !== running).sort((a, b) => b.start.localeCompare(a.start));
  const live = trips.flatMap((x) => x.handouts).filter((h) => h.status === "active");
  const waiting = live.filter((h) => h.signStatus === "waiting").length;
  const disputed = live.filter((h) => h.signStatus === "disputed").length;
  const ctx: TripContext = { me, canManage, isAdmin, jobName, timezone, today, nameOf, people, run, sign: setSigning };
  const needsWork = (x: PdTrip) => x.status === "active" && (tripPeople(x).some((id) => balanceFor(x, id, today).leftCents > 0) || x.handouts.some((h) => h.status === "active" && h.signStatus !== "signed"));

  return (
    <section id="per-diem" aria-labelledby="per-diem-card" className="space-y-3 rounded-2xl border border-neutral-200 bg-white p-4 shadow-sm">
      <h2 id="per-diem-card" className="flex flex-wrap items-center gap-2 text-lg font-bold">
        <Banknote aria-hidden className="size-6 text-brand-700" />
        {t("title")}
        {waiting > 0 && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-sm text-amber-950">{t("waitingCount", { count: waiting })}</span>}
        {disputed > 0 && <span className="rounded-full bg-red-100 px-2 py-0.5 text-sm text-red-900">{t("disputedCount", { count: disputed })}</span>}
      </h2>
      {running ? (
        <TripView trip={running} ctx={ctx} />
      ) : (
        canManage && (
          <>
            {trips.length === 0 && <p className="text-base text-neutral-700">{t("startHelp")}</p>}
            {starting ? (
              <StartForm projectId={projectId} ctx={ctx} crew={crew} onDone={() => setStarting(false)} />
            ) : (
              <button type="button" onClick={() => setStarting(true)} className={`${buttonClasses("secondary", "lg")} w-full`}>
                {t("start")}
              </button>
            )}
          </>
        )
      )}
      {past.length > 0 && (
        <div className="space-y-2">
          <h3 className="text-base font-bold">{t("past")}</h3>
          {past.map((x) => (
            <details key={x.id} open={needsWork(x)} className="rounded-xl border border-neutral-300 p-3">
              <summary className={`min-h-8 cursor-pointer text-base font-semibold ${x.status === "void" ? "text-neutral-600 line-through" : ""}`}>
                {x.end ? t("dates", { from: short(x.start), to: short(x.end) }) : short(x.start)}
              </summary>
              <div className="pt-3">
                <TripView trip={x} ctx={ctx} />
              </div>
            </details>
          ))}
        </div>
      )}
      {signing && <SignScreen key={signing.handoutId} item={signing} texts={texts} run={run} onClose={() => setSigning(null)} />}
    </section>
  );
}

function StartForm({ projectId, ctx, crew, onDone }: { projectId: string; ctx: TripContext; crew: string[]; onDone: () => void }) {
  const t = useTranslations("perDiem");
  const known = crew.filter((id) => ctx.people.some((p) => p.id === id));
  const [listed, setListed] = useState(known);
  const [chosen, setChosen] = useState(new Set(known));
  const [start, setStart] = useState(ctx.today);
  const [counts, setCounts] = useState(false);
  const { busy, failure, setFailure, change } = useChange();
  const save = async () => {
    const employeeIds = listed.filter((id) => chosen.has(id));
    if (employeeIds.length === 0) return setFailure({ error: "no_people" });
    if (!start) return setFailure({ error: "bad_date" });
    if (await change(() => ctx.run({ op: "start", tripId: crypto.randomUUID(), projectId, start, firstDayCounts: counts, employeeIds }, ctx.jobName))) onDone();
  };
  return (
    <div role="group" aria-label={t("start")} className="space-y-3 rounded-xl border-2 border-brand-600 p-3">
      <fieldset>
        <legend className="text-base font-bold">{t("who")}</legend>
        <ul className="divide-y divide-neutral-200">
          {listed.map((id) => (
            <li key={id}>
              <Check
                label={ctx.nameOf(id)}
                checked={chosen.has(id)}
                onChange={(on) =>
                  setChosen((s) => {
                    const n = new Set(s);
                    if (on) n.add(id);
                    else n.delete(id);
                    return n;
                  })
                }
              />
            </li>
          ))}
        </ul>
        <PersonSelect
          label={t("addOther")}
          people={ctx.people.filter((p) => !listed.includes(p.id))}
          value=""
          onChange={(id) => {
            if (!id) return;
            setListed((l) => [...l, id]);
            setChosen((s) => new Set(s).add(id));
          }}
        />
      </fieldset>
      <DateInput label={t("startDate")} value={start} max={undefined} onChange={setStart} />
      <Check label={t("firstCounts")} help={t("firstCountsHelp")} checked={counts} onChange={setCounts} />
      <FailureNote failure={failure} />
      <button type="button" disabled={busy} onClick={() => void save()} className={`${buttonClasses("primary", "lg")} w-full`}>
        {busy ? t("saving") : t("start")}
      </button>
      <button type="button" disabled={busy} onClick={onDone} className={`${buttonClasses("ghost", "md")} w-full`}>
        {t("cancel")}
      </button>
    </div>
  );
}
