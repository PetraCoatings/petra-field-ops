"use client";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createTranslator } from "next-intl";
import { CircleCheck, Eraser, PenLine, TriangleAlert } from "lucide-react";
import { Segmented } from "@/components/calculators/segmented";
import { readGps, warmGps } from "@/components/time-clock/gps";
import { buttonClasses } from "@/components/ui/button-styles";
import { formatMoney } from "@/domain/money/money";
import { FailureNote } from "./failure-note";
import { SignaturePad } from "./signature-pad";
import type { SignTexts } from "./texts";
import { useDates, type Failure, type RunOp } from "./use-per-diem";

export type ToSign = { handoutId: string; cents: number; days: number | null; handedOn: string; job: string; giver: string; signer: string; /** Handed to them on the giver's phone. */ giverPhone: boolean };
type Lang = keyof SignTexts;

/**
 * Full screen, so the giver can hand over the phone: what was received, a box
 * to sign with a finger, and "This isn't right". Works with no signal.
 */
export function SignScreen({ item, texts, run, onClose }: { item: ToSign; texts: SignTexts; run: RunOp; onClose: () => void }) {
  const { locale } = useDates();
  const [lang, setLang] = useState<Lang>(locale.startsWith("es") ? "es" : "en");
  const [image, setImage] = useState<string | null>(null);
  const [clears, setClears] = useState(0);
  const [step, setStep] = useState<"sign" | "wrong" | "signed" | "disputed">("sign");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const t = createTranslator({ locale: lang, messages: { sign: texts[lang] }, namespace: "sign" });

  useEffect(() => {
    warmGps(); // a location ready before they finish signing
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    box.current?.focus();
    return () => {
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, []);

  const amount = formatMoney(item.cents, lang);
  const date = new Intl.DateTimeFormat(lang, { weekday: "long", month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }).format(new Date(`${item.handedOn}T12:00:00Z`));
  const about = { amount, giver: item.giver, date, job: item.job };
  const statement = item.days ? t("statementDays", { ...about, days: item.days }) : t("statement", about);
  const label = `${item.job} · ${item.signer} · ${amount}`;

  const save = async (what: "signed" | "disputed") => {
    setBusy(true);
    setFailure(null);
    const f =
      what === "signed"
        ? await run({ op: "sign", signatureId: crypto.randomUUID(), handoutId: item.handoutId, cents: item.cents, wording: statement, image: image!, gps: await readGps() }, label)
        : await run({ op: "dispute", handoutId: item.handoutId, note: note.trim() }, label);
    setBusy(false);
    if (f) setFailure(f);
    else setStep(what);
  };
  const clear = () => {
    setClears((n) => n + 1);
    setImage(null);
  };

  return createPortal(
    <div
      ref={box}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="pd-sign-title"
      lang={lang}
      onKeyDown={(e) => e.key === "Escape" && !busy && onClose()}
      className="fixed inset-0 z-50 overflow-y-auto bg-white pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] outline-none"
    >
      <div className="mx-auto max-w-xl space-y-4 p-4">
        <div className="flex items-center justify-between gap-3">
          <h2 id="pd-sign-title" className="text-xl font-bold">
            {t("title")}
          </h2>
          <div className="w-44">
            <Segmented size="sm" label="Language / Idioma" value={lang} onChange={setLang} options={[{ value: "en", label: "English" }, { value: "es", label: "Español" }]} />
          </div>
        </div>
        {step === "signed" || step === "disputed" ? (
          <div role="status" className="space-y-4 py-8 text-center">
            {step === "signed" ? <CircleCheck aria-hidden className="mx-auto size-16 text-green-700" /> : <TriangleAlert aria-hidden className="mx-auto size-16 text-accent-600" />}
            <p className="text-2xl font-bold">{step === "signed" ? t("thanks") : t("sentOffice")}</p>
            {item.giverPhone && <p className="text-lg">{t("handBack", { giver: item.giver })}</p>}
            <button type="button" onClick={onClose} className={`${buttonClasses("primary", "lg")} w-full`}>
              {t("done")}
            </button>
          </div>
        ) : (
          <>
            <p className="text-lg font-semibold">{item.signer}</p>
            <p className="rounded-2xl bg-brand-50 p-4 text-xl leading-relaxed font-semibold text-brand-900">{statement}</p>
            {step === "sign" ? (
              <>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <p className="text-base font-semibold">{t("box")}</p>
                    <button type="button" onClick={clear} className={buttonClasses("ghost", "md")}>
                      <Eraser aria-hidden className="size-5" />
                      {t("clear")}
                    </button>
                  </div>
                  <SignaturePad label={t("box")} onChange={setImage} clearKey={clears} />
                </div>
                <FailureNote failure={failure} />
                <button type="button" disabled={busy || !image} onClick={() => void save("signed")} className={`${buttonClasses("primary", "lg")} w-full`}>
                  <PenLine aria-hidden className="size-6" />
                  {busy ? t("saving") : t("confirm")}
                </button>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" disabled={busy} onClick={() => { clear(); setFailure(null); setStep("wrong"); }} className={buttonClasses("secondary", "lg", "!px-3 !text-base")}>
                    {t("wrong")}
                  </button>
                  <button type="button" disabled={busy} onClick={onClose} className={buttonClasses("ghost", "lg", "!px-3 !text-base")}>
                    {t("later")}
                  </button>
                </div>
                <p className="text-sm text-neutral-600">{t("location")}</p>
              </>
            ) : (
              <>
                <label htmlFor="pd-wrong" className="block text-base font-semibold">
                  {t("note")}
                </label>
                <textarea
                  id="pd-wrong"
                  rows={3}
                  maxLength={500}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder={t("noteExample")}
                  className="block w-full rounded-xl border-2 border-neutral-300 px-3 py-2 text-base focus:border-brand-600 focus:outline-none"
                />
                <FailureNote failure={failure} />
                <button type="button" disabled={busy || note.trim().length < 3} onClick={() => void save("disputed")} className={`${buttonClasses("danger", "lg")} w-full`}>
                  {busy ? t("saving") : t("send")}
                </button>
                <button type="button" disabled={busy} onClick={() => { setFailure(null); setStep("sign"); }} className={`${buttonClasses("ghost", "lg")} w-full`}>
                  {t("back")}
                </button>
              </>
            )}
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
