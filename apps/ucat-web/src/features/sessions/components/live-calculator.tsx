"use client";

import { useEffect, useState } from "react";
import { Calculator } from "lucide-react";
import { CalculatorPanel } from "@/features/question-engine/components/calculator-panel";
import { useUcatCalculator } from "@/features/question-engine/hooks/use-ucat-calculator";

export function LiveCalculator() {
  const [open, setOpen] = useState(false);
  const { display, onKey } = useUcatCalculator();

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === "c") {
        event.preventDefault();
        setOpen((current) => !current);
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  return <>
    <button type="button" className="inline-flex items-center gap-1 hover:text-[#fffd6f]" onClick={() => setOpen((current) => !current)}>
      <Calculator className="h-4 w-4" />
      <span className="text-[13pt]"><span className="underline">C</span>alculator</span>
    </button>
    {open ? <CalculatorPanel display={display} onKey={onKey} onClose={() => setOpen(false)} /> : null}
  </>;
}
