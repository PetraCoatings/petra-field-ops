"use client";
import { useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Banknote, CalendarX, PenLine, UserPlus } from "lucide-react";
import { buttonClasses } from "@/components/ui/button-styles";
import { centsToDecimal, formatMoney, parseMoney } from "@/domain/money/money";
import { balanceFor, blockDays, memberDays, needsEndReminder, tripPeople, type PdHandout, type PdMember, type PdOp, type PdTrip } from "@/domain/per-diem/per-diem";
import { addDays } from "@/domain/time/zoned";
import { correctTrip, voidHandout, voidTrip } from "@/lib/actions/per-diem";
import { FailureNote } from "./failure-note";
import { Check, DateInput, inputClass, MoneyInput, ReasonInput } from "./fields";
import { HandoutLine } from "./handout-line";
import type { ToSign } from "./sign-screen";
import { useDates, type Failure, type RunOp } from "./use-per-diem";

export type Person = { id: string; name: string };
export type TripContext = {
  me: string;
  canManage: boolean;
  isAdmin: boolean;
  jobName: string;
  timezone: string;
  today: string;
  nameOf: (id: string | null) => string;
  people: Person[];
  run: RunOp;
  sign: (item: ToSign) => void;
};

/** Runs a change, showing "Saving…" and any refusal next to the button that made it. */
export function useChange() {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const change = async (fn: () => Promise<Failure | null>): Promise<boolean> => {
    setBusy(true);
    setFailure(null);
    let f: Failure | null;
    try {
      f = await fn();
    } catch {
      f = { error: "generic" }; // an office correction with no signal
    }
    setBusy(false);
    setFailure(f);
    return f === null;
  };
  return { busy, failure, setFailure, change };
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={title} className="space-y-3 rounded-xl border-2 border-brand-600 bg-white p-3">
      <h4 className="text-base font-bold">{title}</h4>
      {children}
    </div>
  );
}

export function TripView({ trip, ctx }: { trip: PdTrip; ctx: TripContext }) {
  const t = useTranslations("perDiem");
  const { locale, short, long } = useDates();
  const [open, setOpen] = useState<string | null>(null);
  const { today, nameOf } = ctx;
  const running = trip.status === "active" && trip.end === null;
  // Once it has ended, changing days is an office correction (with a reason).
  const canChange = ctx.canManage && trip.status === "active" && (running || ctx.isAdmin);
  const canHandOut = ctx.canManage && trip.status === "active";
  const people = tripPeople(trip).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
  const members = trip.members.filter((m) => m.active);
  const others = ctx.people.filter((p) => !members.some((m) => m.employeeId === p.id));
  const toggle = (key: string) => setOpen((o) => (o === key ? null : key));
  const close = () => setOpen(null);
  const pay = (c: number) => formatMoney(c, locale);

  return (
    <div className="space-y-3">
      <div className={`rounded-xl px-4 py-3 ${running ? "bg-brand-50 text-brand-900" : "bg-neutral-100"}`}>
        <p className={`text-lg font-bold ${trip.status === "void" ? "line-through" : ""}`}>
          {running ? (trip.start > today ? t("startsOn", { date: long(trip.start) }) : t("runningSince", { date: long(trip.start) })) : trip.end ? t("dates", { from: long(trip.start), to: long(trip.end) }) : t("dateRunning", { from: long(trip.start) })}
        </p>
        <p className="text-sm">{t("rateBy", { rate: pay(trip.rateCents), name: nameOf(trip.startedBy) })}</p>
        {trip.status === "void" && <p className="text-sm font-semibold">{t("tripVoided", { reason: trip.voidReason ?? "" })}</p>}
        {trip.changeReason && trip.status !== "void" && <p className="text-sm">{t("corrected", { reason: trip.changeReason })}</p>}
        {trip.unsent && <p className="text-sm">{t("unsent")}</p>}
      </div>
      {needsEndReminder(trip, today) && (trip.startedBy === ctx.me || ctx.isAdmin) && (
        <p className="rounded-xl border-l-4 border-accent-600 bg-amber-50 px-4 py-3 text-base font-medium text-amber-950">{t("reminder", { date: short(trip.start) })}</p>
      )}

      <ul className="space-y-3" aria-label={t("people")}>
        {people.map((id) => {
          const b = balanceFor(trip, id, today);
          const m = trip.members.find((x) => x.employeeId === id && x.active);
          const name = nameOf(id);
          return (
            <li key={id} className="space-y-2 rounded-xl border border-neutral-300 p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-base font-bold">{name}</h3>
                <span className="text-base">{t("days", { count: b.days })}</span>
              </div>
              {m && (m.ownStart || m.ownEnd) && (
                <p className="text-sm text-neutral-700">{m.end ? t("dates", { from: short(m.start), to: short(m.end) }) : t("dateRunning", { from: short(m.start) })}</p>
              )}
              <dl className="grid grid-cols-3 gap-2 text-center">
                {[
                  [t("owed"), pay(b.owedCents)],
                  [t("handed"), pay(b.handedCents)],
                  [t("left"), pay(Math.max(0, b.leftCents))],
                ].map(([label, value]) => (
                  <div key={label} className="flex flex-col-reverse rounded-lg bg-neutral-100 px-1 py-2">
                    <dt className="text-xs font-semibold text-neutral-700">{label}</dt>
                    <dd className="text-lg font-bold tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
              {b.leftCents < 0 && <p className="text-sm text-neutral-700">{t("ahead", { amount: pay(-b.leftCents) })}</p>}
              {trip.handouts.some((h) => h.employeeId === id) && (
                <ul className="space-y-2">
                  {trip.handouts
                    .filter((h) => h.employeeId === id)
                    .map((h) => (
                      <HandoutLine key={h.id} h={h} giver={nameOf(h.givenBy)} signer={name} timezone={ctx.timezone}>
                        <HandoutActions h={h} ctx={ctx} name={name} open={open === `fix:${h.id}`} onToggle={() => toggle(`fix:${h.id}`)} />
                      </HandoutLine>
                    ))}
                </ul>
              )}
              {m && (canHandOut || canChange) && (
                <div className="flex flex-wrap gap-2">
                  {canHandOut && (
                    <button type="button" aria-label={t("handOutTo", { name })} aria-expanded={open === `cash:${id}`} onClick={() => toggle(`cash:${id}`)} className={buttonClasses("primary", "md", "flex-1 !px-2")}>
                      <Banknote aria-hidden className="size-5" />
                      {t("handOut")}
                    </button>
                  )}
                  {canChange && (
                    <button type="button" aria-label={t("daysFor", { name })} aria-expanded={open === `days:${id}`} onClick={() => toggle(`days:${id}`)} className={buttonClasses("secondary", "md", "flex-1 !px-2")}>
                      {t("changeDays")}
                    </button>
                  )}
                </div>
              )}
              {m && canHandOut && open === `cash:${id}` && <HandOutForm trip={trip} employeeId={id} left={b.leftCents} ctx={ctx} onDone={close} />}
              {m && canChange && open === `days:${id}` && <DaysForm trip={trip} member={m} ctx={ctx} onDone={close} />}
            </li>
          );
        })}
      </ul>

      {canChange && (
        <div className="grid gap-2 sm:grid-cols-2">
          <button type="button" aria-expanded={open === "all"} onClick={() => toggle("all")} className={buttonClasses("secondary", "md")}>
            <CalendarX aria-hidden className="size-5" />
            {t("allDays")}
          </button>
          <button type="button" aria-expanded={open === "add"} onClick={() => toggle("add")} className={buttonClasses("secondary", "md")}>
            <UserPlus aria-hidden className="size-5" />
            {t("addPerson")}
          </button>
        </div>
      )}
      {canChange && open === "all" && <CrewDays trip={trip} ctx={ctx} />}
      {canChange && open === "add" && <AddPerson trip={trip} others={others} ctx={ctx} onDone={close} />}
      {ctx.canManage && running && trip.start <= today && (
        <>
          <button type="button" aria-expanded={open === "end"} onClick={() => toggle("end")} className={`${buttonClasses("secondary", "lg", "border-red-700 text-red-800")} w-full`}>
            {t("end")}
          </button>
          {open === "end" && <EndForm trip={trip} ctx={ctx} onDone={close} />}
        </>
      )}
      {ctx.isAdmin && trip.status === "active" && !trip.unsent && (
        <details className="rounded-xl border border-neutral-300 p-3">
          <summary className="min-h-8 cursor-pointer text-base font-semibold">{t("office")}</summary>
          <OfficeForms key={`${trip.start}|${trip.end}|${trip.rateCents}`} trip={trip} today={today} />
        </details>
      )}
    </div>
  );
}

function HandOutForm({ trip, employeeId, left, ctx, onDone }: { trip: PdTrip; employeeId: string; left: number; ctx: TripContext; onDone: () => void }) {
  const t = useTranslations("perDiem");
  const { locale } = useDates();
  const name = ctx.nameOf(employeeId);
  const [amount, setAmount] = useState(left > 0 ? centsToDecimal(left).replace(/\.00$/, "") : "");
  const { busy, failure, setFailure, change } = useChange();
  const typed = parseMoney(amount);
  const days = typed === null ? null : blockDays(typed, trip.rateCents);
  const leftDays = blockDays(left, trip.rateCents);
  // Blocks of days, given behind or ahead: 1 to 7, plus everything that's left when that's more.
  const blocks = [1, 2, 3, 4, 5, 6, 7, ...(leftDays !== null && leftDays > 7 ? [leftDays] : [])];
  const save = async () => {
    const cents = parseMoney(amount);
    if (cents === null || cents > 1_000_000) return setFailure({ error: "bad_amount" });
    const handoutId = crypto.randomUUID();
    const ok = await change(() => ctx.run({ op: "handout", handoutId, tripId: trip.id, employeeId, cents }, `${ctx.jobName} · ${name} · ${formatMoney(cents, locale)}`));
    if (!ok) return;
    onDone();
    // Straight to the sign screen: hand them the phone.
    ctx.sign({ handoutId, cents, days: blockDays(cents, trip.rateCents), handedOn: ctx.today, job: ctx.jobName, giver: ctx.nameOf(ctx.me), signer: name, giverPhone: employeeId !== ctx.me });
  };
  return (
    <Panel title={t("handOutTo", { name })}>
      <div role="group" aria-label={t("howManyDays")} className="space-y-1">
        <p aria-hidden className="text-sm font-semibold text-neutral-800">
          {t("howManyDays")}
        </p>
        <div className="grid grid-cols-4 gap-2">
          {blocks.map((n) => (
            <button
              key={n}
              type="button"
              aria-pressed={days === n}
              aria-label={t("days", { count: n })}
              onClick={() => setAmount(centsToDecimal(n * trip.rateCents).replace(/\.00$/, ""))}
              className={buttonClasses(days === n ? "primary" : "secondary", "lg", "!px-0")}
            >
              {n}
            </button>
          ))}
        </div>
      </div>
      <MoneyInput label={t("amount")} value={amount} onChange={setAmount} />
      <FailureNote failure={failure} />
      <button type="button" disabled={busy} onClick={() => void save()} className={`${buttonClasses("primary", "lg")} w-full`}>
        {busy ? t("saving") : t("handOutSave", { name })}
      </button>
      <button type="button" disabled={busy} onClick={onDone} className={`${buttonClasses("ghost", "md")} w-full`}>
        {t("cancel")}
      </button>
    </Panel>
  );
}

function HandoutActions({ h, ctx, name, open, onToggle }: { h: PdHandout; ctx: TripContext; name: string; open: boolean; onToggle: () => void }) {
  const t = useTranslations("perDiem");
  const router = useRouter();
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState("");
  const { busy, failure, setFailure, change } = useChange();
  if (h.status === "void") return null;
  const own = h.employeeId === ctx.me;
  const canSign = (h.signStatus === "waiting" && (own || h.givenBy === ctx.me)) || (h.signStatus === "disputed" && own);
  const save = async () => {
    const newCents = amount.trim() === "" ? null : parseMoney(amount);
    if (amount.trim() !== "" && newCents === null) return setFailure({ error: "bad_amount" });
    const ok = await change(async () => {
      const r = await voidHandout({ handoutId: h.id, reason, newCents });
      return r.ok ? null : r;
    });
    if (ok) router.refresh();
  };
  return (
    <>
      {canSign && (
        <button
          type="button"
          onClick={() => ctx.sign({ handoutId: h.id, cents: h.cents, days: h.days, handedOn: h.handedOn, job: ctx.jobName, giver: ctx.nameOf(h.givenBy), signer: name, giverPhone: !own })}
          className={`${buttonClasses("primary", "md")} w-full`}
        >
          <PenLine aria-hidden className="size-5" />
          {t("signHere")}
        </button>
      )}
      {ctx.isAdmin && !h.unsent && (
        <button type="button" aria-expanded={open} onClick={onToggle} className={buttonClasses("ghost", "md")}>
          {t("fixCash")}
        </button>
      )}
      {ctx.isAdmin && open && (
        <Panel title={t("fixCash")}>
          <p className="text-sm">{t("fixCashHelp")}</p>
          <MoneyInput label={t("newAmount")} value={amount} onChange={setAmount} />
          <ReasonInput label={t("reason")} help={t("reasonHelp")} value={reason} onChange={setReason} />
          <FailureNote failure={failure} />
          <button type="button" disabled={busy} onClick={() => void save()} className={buttonClasses("danger", "md")}>
            {busy ? t("saving") : t("voidCash")}
          </button>
        </Panel>
      )}
    </>
  );
}

function DaysForm({ trip, member: m, ctx, onDone }: { trip: PdTrip; member: PdMember; ctx: TripContext; onDone: () => void }) {
  const t = useTranslations("perDiem");
  const { long } = useDates();
  const name = ctx.nameOf(m.employeeId);
  const label = `${ctx.jobName} · ${name}`;
  const ended = trip.end !== null;
  const [reason, setReason] = useState("");
  const [start, setStart] = useState(m.ownStart ? m.start : "");
  const [startCounts, setStartCounts] = useState(m.firstDayCounts);
  const [end, setEnd] = useState(m.ownEnd ? (m.end ?? "") : "");
  const [endCounts, setEndCounts] = useState(m.lastDayCounts);
  const { busy, failure, change } = useChange();
  const why = ended ? { reason } : {};
  const run = (op: PdOp) => change(() => ctx.run(op, label));
  const member = (p: { start: string | null; firstDayCounts: boolean; end: string | null; lastDayCounts: boolean; remove?: boolean }) =>
    run({ op: "member", tripId: trip.id, employeeId: m.employeeId, remove: false, ...p, ...why });
  return (
    <Panel title={t("daysFor", { name })}>
      {ended && <ReasonInput label={t("reason")} help={t("reasonHelp")} value={reason} onChange={setReason} />}
      <p className="text-sm text-neutral-700">{t("daysHelp")}</p>
      <ul className="divide-y divide-neutral-200">
        {memberDays(m, trip.skipped, ctx.today).map((d) => {
          const edge = d.why === "first" || d.why === "last" ? d.why : null;
          return (
            <li key={d.day}>
              <Check
                label={
                  <>
                    {long(d.day)}
                    {d.day === m.start && <span className="font-normal text-neutral-600"> ({t("firstDay")})</span>}
                    {d.day === m.end && d.day !== m.start && <span className="font-normal text-neutral-600"> ({t("lastDay")})</span>}
                  </>
                }
                checked={d.counts}
                disabled={busy}
                onChange={(counts) =>
                  void (edge
                    ? // The first or last day, not counted so far: count it for this person only.
                      member({
                        start: edge === "first" ? m.start : m.ownStart ? m.start : null,
                        firstDayCounts: edge === "first" ? true : m.firstDayCounts,
                        end: edge === "last" ? m.end : m.ownEnd ? m.end : null,
                        lastDayCounts: edge === "last" ? true : m.lastDayCounts,
                      })
                    : run({ op: "day", tripId: trip.id, day: d.day, employeeIds: [m.employeeId], counts, ...why }))
                }
              />
            </li>
          );
        })}
      </ul>
      <fieldset className="space-y-2 border-t border-neutral-200 pt-3">
        <legend className="text-base font-bold">{t("theirDates")}</legend>
        <p className="text-sm text-neutral-700">{t("theirDatesHelp")}</p>
        <DateInput label={t("joinedLate")} value={start} min={trip.start} max={trip.end ?? undefined} onChange={setStart} />
        {start && <Check label={t("firstCounts")} checked={startCounts} onChange={setStartCounts} />}
        <DateInput label={t("leftEarly")} value={end} min={start || trip.start} max={trip.end ?? ctx.today} onChange={setEnd} />
        {end && <Check label={t("lastCounts")} checked={endCounts} onChange={setEndCounts} />}
        <button
          type="button"
          disabled={busy}
          onClick={() => void member({ start: start || null, firstDayCounts: startCounts, end: end || null, lastDayCounts: endCounts }).then((ok) => ok && onDone())}
          className={buttonClasses("primary", "md")}
        >
          {busy ? t("saving") : t("saveDates")}
        </button>
      </fieldset>
      <FailureNote failure={failure} />
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void member({ start: null, firstDayCounts: false, end: null, lastDayCounts: false, remove: true }).then((ok) => ok && onDone())} className={buttonClasses("ghost", "md", "text-red-800")}>
          {t("removeMistake")}
        </button>
        <button type="button" onClick={onDone} className={buttonClasses("ghost", "md")}>
          {t("close")}
        </button>
      </div>
    </Panel>
  );
}

/** Uncheck a day for the whole crew at once (they drove home midweek). */
function CrewDays({ trip, ctx }: { trip: PdTrip; ctx: TripContext }) {
  const t = useTranslations("perDiem");
  const { long } = useDates();
  const [reason, setReason] = useState("");
  const { busy, failure, change } = useChange();
  const ids = trip.members.filter((m) => m.active).map((m) => m.employeeId);
  const until = trip.end !== null && trip.end < ctx.today ? trip.end : ctx.today;
  const days: string[] = [];
  for (let d = trip.start; d <= until; d = addDays(d, 1)) days.push(d);
  const off = (day: string) => ids.length > 0 && ids.every((id) => trip.skipped.some((s) => s.employeeId === id && s.day === day));
  return (
    <Panel title={t("allDays")}>
      <p className="text-sm text-neutral-700">{t("allDaysHelp")}</p>
      {trip.end !== null && <ReasonInput label={t("reason")} help={t("reasonHelp")} value={reason} onChange={setReason} />}
      <ul className="divide-y divide-neutral-200">
        {days.map((day) => {
          // The drive-up and drive-home days are set on the trip itself.
          const edge = day === trip.start ? !trip.firstDayCounts : day === trip.end ? !trip.lastDayCounts : false;
          return (
            <li key={day}>
              <Check
                label={
                  <>
                    {long(day)}
                    {day === trip.start && <span className="font-normal"> ({t("firstDay")})</span>}
                    {day === trip.end && day !== trip.start && <span className="font-normal"> ({t("lastDay")})</span>}
                  </>
                }
                checked={!edge && !off(day)}
                disabled={busy || edge}
                onChange={(counts) => void change(() => ctx.run({ op: "day", tripId: trip.id, day, employeeIds: ids, counts, ...(trip.end !== null ? { reason } : {}) }, `${ctx.jobName} · ${long(day)}`))}
              />
            </li>
          );
        })}
      </ul>
      <FailureNote failure={failure} />
    </Panel>
  );
}

function AddPerson({ trip, others, ctx, onDone }: { trip: PdTrip; others: Person[]; ctx: TripContext; onDone: () => void }) {
  const t = useTranslations("perDiem");
  const [who, setWho] = useState("");
  const [start, setStart] = useState(trip.end !== null ? trip.start : ctx.today > trip.start ? ctx.today : trip.start);
  const [counts, setCounts] = useState(false);
  const [reason, setReason] = useState("");
  const { busy, failure, setFailure, change } = useChange();
  const save = async () => {
    if (!who) return setFailure({ error: "no_people" });
    if (!start) return setFailure({ error: "bad_date" });
    const ok = await change(() =>
      ctx.run({ op: "member", tripId: trip.id, employeeId: who, start, firstDayCounts: counts, end: null, lastDayCounts: false, remove: false, ...(trip.end !== null ? { reason } : {}) }, `${ctx.jobName} · ${ctx.nameOf(who)}`),
    );
    if (ok) onDone();
  };
  return (
    <Panel title={t("addPerson")}>
      <PersonSelect label={t("choosePerson")} people={others} value={who} onChange={setWho} />
      <DateInput label={t("theirFirstDay")} value={start} min={trip.start} max={trip.end ?? undefined} onChange={setStart} />
      <Check label={t("firstCounts")} help={t("firstCountsHelp")} checked={counts} onChange={setCounts} />
      {trip.end !== null && <ReasonInput label={t("reason")} help={t("reasonHelp")} value={reason} onChange={setReason} />}
      <FailureNote failure={failure} />
      <button type="button" disabled={busy} onClick={() => void save()} className={`${buttonClasses("primary", "lg")} w-full`}>
        {busy ? t("saving") : t("addToTrip")}
      </button>
    </Panel>
  );
}

export function PersonSelect({ label, people, value, onChange }: { label: string; people: Person[]; value: string; onChange: (id: string) => void }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className={inputClass}>
      <option value="">{label}</option>
      {people.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );
}

function EndForm({ trip, ctx, onDone }: { trip: PdTrip; ctx: TripContext; onDone: () => void }) {
  const t = useTranslations("perDiem");
  const [end, setEnd] = useState(ctx.today);
  const [counts, setCounts] = useState(false);
  const { busy, failure, setFailure, change } = useChange();
  const save = async () => {
    if (!end || end < trip.start || end > ctx.today) return setFailure({ error: "bad_date" });
    if (await change(() => ctx.run({ op: "end", tripId: trip.id, end, lastDayCounts: counts }, ctx.jobName))) onDone();
  };
  return (
    <Panel title={t("end")}>
      <DateInput label={t("endDate")} value={end} min={trip.start} max={ctx.today} onChange={setEnd} />
      <Check label={t("lastCounts")} help={t("lastCountsHelp")} checked={counts} onChange={setCounts} />
      <FailureNote failure={failure} />
      <button type="button" disabled={busy} onClick={() => void save()} className={`${buttonClasses("danger", "lg")} w-full`}>
        {busy ? t("saving") : t("save")}
      </button>
      <button type="button" disabled={busy} onClick={onDone} className={`${buttonClasses("ghost", "md")} w-full`}>
        {t("cancel")}
      </button>
    </Panel>
  );
}

function OfficeForms({ trip, today }: { trip: PdTrip; today: string }) {
  const t = useTranslations("perDiem");
  const router = useRouter();
  const [start, setStart] = useState(trip.start);
  const [first, setFirst] = useState(trip.firstDayCounts);
  const [end, setEnd] = useState(trip.end ?? "");
  const [last, setLast] = useState(trip.lastDayCounts);
  const [rate, setRate] = useState(centsToDecimal(trip.rateCents));
  const [reason, setReason] = useState("");
  const { busy, failure, setFailure, change } = useChange();
  const correct = async () => {
    const rateCents = parseMoney(rate);
    if (rateCents === null) return setFailure({ error: "bad_rate" });
    if (!start) return setFailure({ error: "bad_date" });
    const ok = await change(async () => {
      const r = await correctTrip({ tripId: trip.id, start, firstDayCounts: first, end: end || null, lastDayCounts: end ? last : false, rateCents, reason });
      return r.ok ? null : r;
    });
    if (ok) router.refresh();
  };
  const cancel = async () => {
    const ok = await change(async () => {
      const r = await voidTrip({ tripId: trip.id, reason });
      return r.ok ? null : r;
    });
    if (ok) router.refresh();
  };
  return (
    <div className="space-y-3 pt-3">
      <DateInput label={t("startDate")} value={start} onChange={setStart} />
      <Check label={t("firstCounts")} checked={first} onChange={setFirst} />
      <DateInput label={t("endDate")} value={end} max={today} onChange={setEnd} />
      <Check label={t("stillRunning")} checked={end === ""} onChange={(v) => setEnd(v ? "" : (trip.end ?? today))} />
      {end && <Check label={t("lastCounts")} checked={last} onChange={setLast} />}
      <MoneyInput label={t("rate")} value={rate} onChange={setRate} />
      <ReasonInput label={t("reason")} help={t("reasonHelp")} value={reason} onChange={setReason} />
      <FailureNote failure={failure} />
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void correct()} className={buttonClasses("primary", "md")}>
          {busy ? t("saving") : t("correct")}
        </button>
        <button type="button" disabled={busy} onClick={() => void cancel()} className={buttonClasses("danger", "md")}>
          {t("voidTrip")}
        </button>
      </div>
      <p className="text-sm text-neutral-600">{t("voidTripHelp")}</p>
    </div>
  );
}
