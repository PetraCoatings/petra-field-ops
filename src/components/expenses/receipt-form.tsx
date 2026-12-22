"use client";
import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { useTranslations } from "next-intl";
import { Camera, Images, ScanText, X } from "lucide-react";
import { buttonClasses } from "@/components/ui/button-styles";
import { MAX_PHOTOS, receiptProblem, type ExpenseError } from "@/domain/expenses/expenses";
import { fillIn } from "@/domain/expenses/reading";
import { parseMoney } from "@/domain/money/money";
import { submitReceipt, type ReceiptPhoto } from "@/lib/offline/receipt-queue";
import { preparePhoto } from "@/lib/photos/prepare";
import { ReceiptFields, type FieldValues } from "./receipt-fields";
import { usePhotoReading } from "./use-photo-reading";

type Shot = ReceiptPhoto & { url: string };

/** Add receipt: photos first, then the details. Saved on the phone before it's sent, so no signal is fine. */
export function ReceiptForm({ owner, projectId, jobName, readPhotos, today, onDone, onCancel }: { owner: string; projectId: string; jobName: string; readPhotos: boolean; today: string; onDone: (r: "sent" | "queued") => void; onCancel: () => void }) {
  const t = useTranslations("expenses");
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const [id] = useState(() => crypto.randomUUID());
  const [shots, setShots] = useState<Shot[]>([]);
  const [values, setValues] = useState<FieldValues>({ spentOn: today, vendor: "", amount: "", category: "", description: "", paidWith: "company_card", note: "" });
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<ExpenseError | null>(null);

  // What the person typed or chose themselves is never replaced by what's read from the photo.
  const touched = useRef(new Set<string>());
  const photo = usePhotoReading(readPhotos, (r) => setValues((v) => ({ ...v, ...fillIn(r, touched.current) })));

  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const onFiles = async (input: HTMLInputElement) => {
    const files = [...(input.files ?? [])].slice(0, MAX_PHOTOS - shots.length);
    input.value = "";
    if (files.length === 0) return;
    setReading(true);
    setError(null);
    const all: Shot[] = [...shots];
    for (const f of files) {
      try {
        const p = await preparePhoto(f);
        const url = URL.createObjectURL(p.thumb);
        urls.current.push(url);
        const shot = { id: crypto.randomUUID(), full: p.full, thumb: p.thumb, width: p.width, height: p.height, url };
        all.push(shot);
        setShots((s) => [...s, shot]);
      } catch {
        setError("bad_photo");
      }
    }
    setReading(false);
    if (all.length > shots.length) void photo.read(all.map((s) => s.full));
  };

  const save = async (e: SyntheticEvent) => {
    e.preventDefault();
    const cents = parseMoney(values.amount);
    const problem = receiptProblem({ ...values, cents, category: values.category || null }, today, shots.length);
    if (problem || cents === null || !values.category) return setError(problem ?? "invalid");
    photo.stop();
    setSaving(true);
    setError(null);
    const r = await submitReceipt({
      id,
      owner,
      projectId,
      jobName,
      spentOn: values.spentOn,
      vendor: values.vendor.trim(),
      cents,
      category: values.category,
      description: values.description.trim(),
      paidWith: values.paidWith,
      note: values.note.trim(),
      photos: shots.map((s) => ({ id: s.id, full: s.full, thumb: s.thumb, width: s.width, height: s.height })),
      deviceTs: new Date().toISOString(),
    });
    setSaving(false);
    if (r === "sent" || r === "queued") onDone(r);
    else setError(r);
  };

  return (
    <form onSubmit={save} noValidate aria-label={t("add")} className="space-y-4 rounded-xl border-2 border-brand-600 p-3">
      <h3 className="text-base font-bold">{t("add")}</h3>
      <div className="space-y-2">
        <p className="text-sm font-semibold text-neutral-800">{t("photos")}</p>
        {shots.length > 0 && (
          <ul className="grid grid-cols-3 gap-2">
            {shots.map((s, i) => (
              <li key={s.id} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element -- photo still on this phone */}
                <img src={s.url} alt={t("photoAlt", { n: i + 1 })} className="aspect-[3/4] w-full rounded-lg border border-neutral-300 object-cover" />
                <button type="button" aria-label={t("removePhoto", { n: i + 1 })} onClick={() => setShots((x) => x.filter((p) => p.id !== s.id))} className="absolute right-0 top-0 flex size-11 items-center justify-center">
                  <span className="flex size-8 items-center justify-center rounded-full bg-black/70 text-white">
                    <X aria-hidden className="size-5" />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {shots.length < MAX_PHOTOS && (
          <div className="grid gap-2 sm:grid-cols-2">
            <button type="button" disabled={reading || saving} onClick={() => camera.current?.click()} className={buttonClasses(shots.length ? "secondary" : "primary", "lg")}>
              <Camera aria-hidden className="size-6" />
              {shots.length ? t("anotherPhoto") : t("takePhoto")}
            </button>
            <button type="button" disabled={reading || saving} onClick={() => library.current?.click()} className={buttonClasses("secondary", "lg")}>
              <Images aria-hidden className="size-6" />
              {t("pickPhoto")}
            </button>
          </div>
        )}
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-label={t("takePhoto")} onChange={(e) => void onFiles(e.currentTarget)} />
        <input ref={library} type="file" accept="image/*" multiple hidden aria-label={t("pickPhoto")} data-testid="receipt-input" onChange={(e) => void onFiles(e.currentTarget)} />
        <p className="text-sm text-neutral-600">{t("photosHelp")}</p>
      </div>
      <div role="status">
        {photo.state !== "idle" && (
          <p className={`flex items-center gap-2 rounded-xl px-4 py-3 font-medium ${photo.state === "reading" ? "bg-neutral-100 text-neutral-800" : "bg-amber-50 text-amber-950"}`}>
            <ScanText aria-hidden className="size-6 shrink-0" />
            {t(photo.state === "reading" ? "readingPhoto" : "filledFromPhoto")}
          </p>
        )}
      </div>
      <ReceiptFields
        value={values}
        onChange={(p) => {
          Object.keys(p).forEach((k) => touched.current.add(k));
          setValues((v) => ({ ...v, ...p }));
        }}
        today={today}
      />
      {error && (
        <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-base font-medium text-red-900">
          {t(`errors.${error}`)}
        </p>
      )}
      <div className="space-y-2">
        <button type="submit" disabled={saving || reading} className={buttonClasses("primary", "lg", "w-full")}>
          {saving ? t("saving") : t("save")}
        </button>
        <button type="button" disabled={saving} onClick={onCancel} className={buttonClasses("ghost", "md", "w-full")}>
          {t("cancel")}
        </button>
      </div>
    </form>
  );
}
