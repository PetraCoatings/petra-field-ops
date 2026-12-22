"use client";
import { useEffect, useState } from "react";
import { subscribeOutbox } from "@/lib/offline/outbox";
import { queuedReceipts, type QueuedReceipt } from "@/lib/offline/receipt-queue";

export type ShownReceipt = QueuedReceipt & { url: string | undefined };

/** Receipts still on this phone, with a small picture of the first photo; follows the queue as it's sent. */
export function useQueuedReceipts(owner: string): ShownReceipt[] {
  const [list, setList] = useState<ShownReceipt[]>([]);
  useEffect(() => {
    let urls: string[] = [];
    let stopped = false;
    const load = async () => {
      const next = await queuedReceipts(owner);
      if (stopped) return;
      urls.forEach((u) => URL.revokeObjectURL(u));
      const shown = next.map((r) => ({ ...r, url: r.photos[0] && URL.createObjectURL(r.photos[0].thumb) }));
      urls = shown.flatMap((r) => (r.url ? [r.url] : []));
      setList(shown);
    };
    void load();
    const unsub = subscribeOutbox(() => void load());
    return () => {
      stopped = true;
      unsub();
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [owner]);
  return list;
}
