"use client";
import { useTranslations } from "next-intl";
import { CircleCheck, Clock, CloudUpload, TriangleAlert } from "lucide-react";
import { formatMoney } from "@/domain/money/money";
import type { PdHandout } from "@/domain/per-diem/per-diem";
import { useDates } from "./use-per-diem";

const look = {
  signed: { cls: "bg-green-100 text-green-900", Icon: CircleCheck },
  waiting: { cls: "bg-amber-100 text-amber-950", Icon: Clock },
  disputed: { cls: "bg-red-100 text-red-900", Icon: TriangleAlert },
};

/** One cash handout: how much, who handed it out, and whether it's signed for. Voided ones stay, struck through. */
export function HandoutLine({ h, giver, signer, timezone, children }: { h: PdHandout; giver: string; signer: string; timezone: string; children?: React.ReactNode }) {
  const t = useTranslations("perDiem");
  const { locale, short } = useDates();
  const { cls, Icon } = look[h.signStatus];
  const when = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(new Date(iso));
  const isVoid = h.status === "void";
  return (
    <li className={`space-y-1 rounded-xl border border-neutral-200 px-3 py-2 ${isVoid ? "bg-neutral-100 text-neutral-600" : "bg-neutral-50"}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={`text-lg font-bold tabular-nums ${isVoid ? "line-through" : ""}`}>{formatMoney(h.cents, locale)}
          {h.days !== null && <span className="text-base font-normal"> · {t("days", { count: h.days })}</span>}
        </span>
        {!isVoid && (
          <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-sm font-semibold ${cls}`}>
            <Icon aria-hidden className="size-4" />
            {t(`status.${h.signStatus}`)}
          </span>
        )}
      </div>
      <p className="text-sm">{t("handedBy", { name: giver, date: short(h.handedOn) })}</p>
      {isVoid && <p className="text-sm font-semibold">{t("voided", { reason: h.voidReason ?? "" })}</p>}
      {h.disputeNote && h.signStatus === "disputed" && <p className="text-sm font-semibold text-red-900">“{h.disputeNote}”</p>}
      {h.signature && (
        <div>
          {/* eslint-disable-next-line @next/next/no-img-element -- private image, or one still on this phone */}
          <img src={h.unsentImage ?? `/per-diem-signature/${h.id}`} alt={t("signatureOf", { name: signer })} loading="lazy" className="h-16 rounded bg-white" />
          <p className="text-sm text-neutral-600">{t(`signedOn.${h.signature.device}`, { when: when(h.signature.signedAt) })}</p>
        </div>
      )}
      {h.unsent && (
        <p className="flex items-center gap-1 text-sm text-neutral-700">
          <CloudUpload aria-hidden className="size-4" />
          {t("unsent")}
        </p>
      )}
      {children}
    </li>
  );
}
