"use client";
import { useState, useTransition, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import { clearOfflineData } from "@/lib/offline/clear-offline-data";

/**
 * Signs out, then wipes the pages saved on this phone, and only then opens the
 * sign-in page. (The home screen opens from its saved copy: if that were still
 * there, going back would show the last person's name and jobs.)
 */
export function SignOutForm({ children }: { children: ReactNode }) {
  const t = useTranslations("common");
  const [failed, setFailed] = useState(false);
  const [, start] = useTransition();
  const signOut = () =>
    start(async () => {
      setFailed(false);
      try {
        const res = await fetch("/api/sign-out", { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: "{}" });
        if (!res.ok) throw new Error(String(res.status));
      } catch {
        setFailed(true); // no signal: still signed in, so keep the saved pages
        return;
      }
      await clearOfflineData();
      window.location.replace("/login");
    });
  return (
    <form action={signOut}>
      {children}
      {failed && (
        <p role="alert" className="mt-1 text-sm font-medium">
          {t("signOutFailed")}
        </p>
      )}
    </form>
  );
}
