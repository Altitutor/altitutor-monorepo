"use client";

import { useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import demo from "./online-courses-prototype.module.css";

const variants = [
  ["overview", "Balanced overview"],
  ["portal", "Student Online first"],
  ["goals", "Choose by goal"],
] as const;

export function OnlineCoursesPrototypeSwitcher({ current }: { current: typeof variants[number][0] }) {
  const router = useRouter();
  const currentIndex = variants.findIndex(([key]) => key === current);
  const previous = variants[(currentIndex + variants.length - 1) % variants.length][0];
  const next = variants[(currentIndex + 1) % variants.length][0];

  useEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.target instanceof HTMLElement && event.target.closest("input, textarea, [contenteditable]")) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      router.replace(`?variant=${event.key === "ArrowLeft" ? previous : next}`);
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [next, previous, router]);

  return (
    <nav aria-label="Design preview variants" className={demo.switcher}>
      <Link href={`?variant=${previous}`} aria-label="Previous design">←</Link>
      <span>{variants[currentIndex][1]}</span>
      <Link href={`?variant=${next}`} aria-label="Next design">→</Link>
    </nav>
  );
}
