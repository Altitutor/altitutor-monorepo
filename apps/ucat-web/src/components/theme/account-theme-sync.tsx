"use client";

import { useEffect, useRef } from "react";
import { useTheme } from "next-themes";
import { useToast } from "@altitutor/ui";
import { PreferencesAccountChangedError } from "@/features/interface-preferences/api/interface-preferences-api";
import { useUcatInterfacePreferences } from "@/features/interface-preferences/hooks/use-ucat-interface-preferences";

export function AccountThemeSync() {
  const { theme, setTheme } = useTheme();
  const { toast } = useToast();
  const { data, error, pendingTheme } = useUcatInterfacePreferences();
  const confirmedTheme = data?.theme;
  const themeBeforeEdit = useRef<string | null>(null);
  const reportedReadError = useRef<Error | null>(null);

  useEffect(() => {
    if (pendingTheme !== undefined) {
      // With no successful read, restore the pre-edit device appearance on failure.
      themeBeforeEdit.current = confirmedTheme ?? themeBeforeEdit.current ?? theme ?? "system";
      if (theme !== pendingTheme) setTheme(pendingTheme);
      return;
    }

    const settledTheme = confirmedTheme ?? themeBeforeEdit.current;
    themeBeforeEdit.current = null;
    if (settledTheme !== null && theme !== settledTheme) setTheme(settledTheme);
  }, [confirmedTheme, pendingTheme, setTheme, theme]);

  useEffect(() => {
    if (!error || data) {
      reportedReadError.current = null;
      return;
    }
    if (error instanceof PreferencesAccountChangedError || reportedReadError.current === error) return;
    reportedReadError.current = error;
    toast({
      title: "Couldn’t load saved interface settings",
      description: "You can still change your settings.",
    });
  }, [data, error, toast]);

  return null;
}
