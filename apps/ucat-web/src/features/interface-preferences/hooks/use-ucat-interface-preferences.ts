"use client";

import { useMemo } from "react";
import {
  skipToken,
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useToast } from "@altitutor/ui";
import { captureException } from "@sentry/nextjs";
import { useAuth } from "@/features/auth/hooks/use-auth";
import {
  fetchUcatInterfacePreferences,
  patchUcatInterfacePreferences,
  PreferencesAccountChangedError,
  PreferencesSaveUnconfirmedError,
} from "@/features/interface-preferences/api/interface-preferences-api";
import {
  DEFAULT_UCAT_INTERFACE_PREFERENCES,
  type InterfaceTheme,
  type UcatInterfacePreferences,
} from "@/features/interface-preferences/model/types";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";

type PreferenceEdit = {
  accountId: string;
  patch: Partial<UcatInterfacePreferences>;
};

export const ucatInterfacePreferencesQueryKey = (accountId: string | null) =>
  ["ucat-interface-preferences", accountId] as const;

async function isCurrentAccount(accountId: string) {
  const { data } = await getSupabaseBrowserClient().auth.getSession();
  return data.session?.user.id === accountId;
}

export function useUcatInterfacePreferences() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { user, isLoading: authLoading } = useAuth();
  const accountId = authLoading ? null : user?.id ?? null;
  const mutationKey = ["ucat-interface-preferences", "save", accountId] as const;
  const query = useQuery({
    queryKey: ucatInterfacePreferencesQueryKey(accountId),
    queryFn: accountId ? ({ signal }) => fetchUcatInterfacePreferences(accountId, signal) : skipToken,
    staleTime: 5 * 60 * 1000,
  });

  async function setConfirmedPreferences(account: string, preferences: UcatInterfacePreferences) {
    const queryKey = ucatInterfacePreferencesQueryKey(account);
    await queryClient.cancelQueries({ queryKey, exact: true });
    queryClient.setQueryData(queryKey, preferences);
  }

  const mutation = useMutation({
    mutationKey,
    // All controls share one ordered writer per QueryClient.
    scope: { id: "ucat-interface-preferences" },
    mutationFn: async (edit: PreferenceEdit) => {
      if (!await isCurrentAccount(edit.accountId)) {
        throw new PreferencesAccountChangedError();
      }
      return patchUcatInterfacePreferences(edit.accountId, edit.patch);
    },
    onError: async (error, edit) => {
      if (error instanceof PreferencesAccountChangedError) return;
      if (error instanceof PreferencesSaveUnconfirmedError && error.confirmedPreferences) {
        await setConfirmedPreferences(edit.accountId, error.confirmedPreferences);
      }
      captureException(error);
      if (await isCurrentAccount(edit.accountId)) {
        toast({
          title: "Couldn’t confirm the setting",
          description: "Change the setting again to retry.",
          variant: "destructive",
        });
      }
    },
    onSuccess: (preferences, edit) => setConfirmedPreferences(edit.accountId, preferences),
  });
  // Apply only this account's pending edits in enqueue order.
  const pendingPatches = useMutationState({
    filters: { mutationKey, exact: true, status: "pending" },
    select: ({ state }) => (state.variables as PreferenceEdit).patch,
  });
  const confirmedPreferences = query.data ?? DEFAULT_UCAT_INTERFACE_PREFERENCES;
  const preferences = useMemo(
    () => Object.assign({}, confirmedPreferences, ...pendingPatches),
    [confirmedPreferences, pendingPatches],
  );

  return {
    ...query,
    preferences,
    authLoading,
    pendingTheme: pendingPatches.reduce<InterfaceTheme | undefined>(
      (theme, patch) => patch.theme ?? theme,
      undefined,
    ),
    canSavePreferences: accountId !== null,
    updatePreferences: (patch: PreferenceEdit["patch"]) => {
      if (!accountId) {
        toast({ title: "Wait for your account to load, then try again." });
        return;
      }
      mutation.mutate({ accountId, patch });
    },
    isSaving: pendingPatches.length > 0,
  };
}
