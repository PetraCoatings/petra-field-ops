"use client";
import { useTranslations } from "next-intl";
import type { Failure } from "./use-per-diem";
import { useDates } from "./use-per-diem";

/** Why a per diem change wasn't accepted, including which other trip someone is already on. */
export function FailureNote({ failure, plain = false }: { failure: Failure | null; plain?: boolean }) {
  const t = useTranslations("perDiem");
  const { short } = useDates();
  if (!failure) return null;
  const { error, detail } = failure;
  return (
    <div role="alert" className={plain ? "text-sm text-red-900" : "rounded-xl bg-red-50 px-4 py-3 text-base font-medium text-red-900"}>
      <p>{error === "joined_later" ? t("errors.joined_later", { name: detail?.name ?? "?" }) : t(`errors.${error}`)}</p>
      {detail?.conflicts && detail.conflicts.length > 0 && (
        <ul className="mt-1 list-disc pl-5">
          {detail.conflicts.map((c, i) => (
            <li key={i}>
              {c.to
                ? t("conflictLineEnded", { name: c.name, job: c.job, from: short(c.from), to: short(c.to), startedBy: c.startedBy ?? "?" })
                : t("conflictLine", { name: c.name, job: c.job, from: short(c.from), startedBy: c.startedBy ?? "?" })}
            </li>
          ))}
        </ul>
      )}
      {error === "already_running" && detail?.from && <p className="mt-1">{t("runningSince", { date: short(detail.from) })} · {detail.startedBy ?? "?"}</p>}
    </div>
  );
}
