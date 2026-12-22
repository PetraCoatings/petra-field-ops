"use client";
import { useEffect, useRef, useState } from "react";
import { MAX_READ_PHOTOS, type Reading } from "@/domain/expenses/reading";
import { smallCopy } from "@/lib/photos/small-copy";

/**
 * Reads the receipt from its photos while the person looks at the form. A new
 * photo starts over with all of them. No signal, no answer or any problem:
 * nothing happens, and the form is filled in by hand.
 */
export function usePhotoReading(on: boolean, onReading: (r: Reading) => void) {
  const [state, setState] = useState<"idle" | "reading" | "filled">("idle");
  const current = useRef<AbortController | null>(null);
  const stop = () => {
    current.current?.abort();
    current.current = null;
    setState((s) => (s === "reading" ? "idle" : s));
  };
  useEffect(() => () => current.current?.abort(), []);
  const read = async (photos: Blob[]) => {
    stop();
    if (!on || photos.length === 0 || !navigator.onLine) return;
    const mine = new AbortController();
    current.current = mine;
    setState("reading");
    let reading: Reading | null = null;
    try {
      const body = JSON.stringify({ photos: await Promise.all(photos.slice(0, MAX_READ_PHOTOS).map(smallCopy)) });
      const res = await fetch("/api/expenses/read", { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: AbortSignal.any([mine.signal, AbortSignal.timeout(35_000)]) });
      if (res.ok) reading = ((await res.json()) as { reading: Reading | null }).reading;
    } catch {
      // Filled in by hand.
    }
    if (current.current !== mine) return; // saved, closed or another photo since
    current.current = null;
    const found = reading !== null && Object.keys(reading).length > 0;
    setState(found ? "filled" : "idle");
    if (found) onReading(reading!);
  };
  return { state, read, stop };
}
