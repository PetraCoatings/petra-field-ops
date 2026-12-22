"use client";
import { useEffect, useRef } from "react";

const W = 600;
const H = 225;
/** Shorter than this (in picture pixels) is a tap or a slip, not a signature. */
const MIN_STROKE = 60;

/** A box to sign in with a finger. Gives back a small PNG, or null until something is drawn. */
export function SignaturePad({ label, onChange, clearKey }: { label: string; onChange: (png: string | null) => void; clearKey: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const last = useRef<{ x: number; y: number } | null>(null);
  const drawn = useRef(0);

  useEffect(() => {
    const c = ref.current?.getContext("2d");
    if (!c) return;
    c.fillStyle = "#fff";
    c.fillRect(0, 0, W, H);
    c.strokeStyle = c.fillStyle = "#0a0a0a";
    c.lineWidth = 4;
    c.lineCap = c.lineJoin = "round";
    drawn.current = 0;
  }, [clearKey]);

  const at = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  };
  const line = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const c = ref.current?.getContext("2d");
    const from = last.current;
    if (!c || !from) return;
    const to = at(e);
    c.beginPath();
    c.moveTo(from.x, from.y);
    c.lineTo(to.x, to.y);
    c.stroke();
    drawn.current += Math.hypot(to.x - from.x, to.y - from.y);
    last.current = to;
  };
  const finish = () => {
    if (!last.current) return;
    last.current = null;
    if (drawn.current >= MIN_STROKE) onChange(ref.current?.toDataURL("image/png") ?? null);
  };
  return (
    <canvas
      ref={ref}
      width={W}
      height={H}
      role="img"
      aria-label={label}
      className="block aspect-[8/3] w-full cursor-crosshair touch-none rounded-xl border-2 border-dashed border-neutral-500 bg-white select-none"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        last.current = at(e);
      }}
      onPointerMove={line}
      onPointerUp={(e) => {
        line(e);
        finish();
      }}
      onPointerCancel={finish}
    />
  );
}
