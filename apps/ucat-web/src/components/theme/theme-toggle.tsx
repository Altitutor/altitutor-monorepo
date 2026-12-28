"use client";
import { Button } from "@/components/ui/button";

import React, { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";
import { useUcatInterfacePreferences } from "@/features/interface-preferences/hooks/use-ucat-interface-preferences";
import { UCAT_HEADER_ICON_BUTTON } from "@/lib/ucat-surface-motion";

export function ThemeToggle() {
  const { setTheme, resolvedTheme } = useTheme();
  const { authLoading, canSavePreferences, isLoading, updatePreferences } =
    useUcatInterfacePreferences();
  const [mounted, setMounted] = useState(false);
  const isDark = resolvedTheme === "dark";

  useEffect(() => {
    setMounted(true);
  }, []);

  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      className={UCAT_HEADER_ICON_BUTTON}
      disabled={authLoading || (canSavePreferences && isLoading)}
      onClick={() => {
        const nextTheme = isDark ? "light" : "dark";
        if (canSavePreferences) updatePreferences({ theme: nextTheme });
        else if (!authLoading) setTheme(nextTheme);
      }}
      aria-label="Toggle theme"
    >
      {mounted ? (
        isDark ? (
          <Sun className="h-4 w-4" />
        ) : (
          <Moon className="h-4 w-4" />
        )
      ) : (
        <span className="h-4 w-4" aria-hidden="true" />
      )}
    </Button>
  );
}
