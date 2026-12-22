"use client";
import { Printer } from "lucide-react";
import { buttonClasses } from "./button-styles";

export function PrintButton({ label }: { label: string }) {
  return (
    <button type="button" onClick={() => window.print()} className={buttonClasses("secondary", "md")}>
      <Printer aria-hidden className="size-5" />
      {label}
    </button>
  );
}
