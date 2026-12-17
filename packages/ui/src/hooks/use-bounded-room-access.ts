"use client";

import { useEffect, useState } from "react";

export function useBoundedRoomAccess(uncertain: boolean, lastVerifiedAt: number): boolean {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const check = () => setNow(Date.now());
    check();
    if (!lastVerifiedAt) return;
    const timer = window.setTimeout(check, Math.max(0, lastVerifiedAt + 30_000 - Date.now()));
    document.addEventListener("visibilitychange", check);
    window.addEventListener("pageshow", check);
    return () => { window.clearTimeout(timer); document.removeEventListener("visibilitychange", check); window.removeEventListener("pageshow", check); };
  }, [uncertain, lastVerifiedAt]);
  return lastVerifiedAt > 0 && now < lastVerifiedAt + 30_000 && Date.now() < lastVerifiedAt + 30_000;
}
