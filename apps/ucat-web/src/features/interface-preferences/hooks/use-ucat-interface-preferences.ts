"use client";

import { useMemo } from "react";
import {
  useMutation,
  useMutationState,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useToast } from "@altitutor/ui";
import { captureException } from "@sentry/nextjs";
import {
  fetchUcatInterfacePreferences,
  patchUcatInterfacePreferences,
} from "@/features/interface-preferences/api/interface-preferences-api";
import {
  DEFAULT_UCAT_INTERFACE_PREFERENCES,
  parseUcatInterfacePreferencesPatch,
} from "@/features/interface-preferences/model/types";

export const UCAT_INTERFACE_PREFERENCES_QUERY_KEY = [
  "ucat-interface-preferences",
] as const;
const SAVE_PREFERENCES_KEY = ["ucat-interface-preferences", "save"] as const;

export function useUcatInterfacePreferences() {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const query = useQuery({
    queryKey: UCAT_INTERFACE_PREFERENCES_QUERY_KEY,
    queryFn: fetchUcatInterfacePreferences,
    staleTime: 5 * 60 * 1000,
  });
  const mutation = useMutation({
    mutationKey: SAVE_PREFERENCES_KEY,
    // All controls share one ordered writer per QueryClient.
    scope: { id: "ucat-interface-preferences" },
    mutationFn: patchUcatInterfacePreferences,
    onError: (error) => {
      toast({
        title: "Setting not saved",
        description: "Change the setting again to retry.",
        variant: "destructive",
      });
      captureException(error);
    },
    onSuccess: async (preferences) => {
      await queryClient.cancelQueries({
        queryKey: UCAT_INTERFACE_PREFERENCES_QUERY_KEY,
        exact: true,
      });
      queryClient.setQueryData(
        UCAT_INTERFACE_PREFERENCES_QUERY_KEY,
        preferences,
      );
    },
  });
  // Apply pending edits in enqueue order without changing the confirmed cache.
  const pendingPatches = useMutationState({
    filters: { mutationKey: SAVE_PREFERENCES_KEY, exact: true, status: "pending" },
    select: ({ state }) => parseUcatInterfacePreferencesPatch(state.variables),
  });
  const confirmedPreferences = query.data ?? DEFAULT_UCAT_INTERFACE_PREFERENCES;
  const preferences = useMemo(
    () => Object.assign({}, confirmedPreferences, ...pendingPatches),
    [confirmedPreferences, pendingPatches],
  );

  return {
    ...query,
    preferences,
    updatePreferences: mutation.mutate,
    isSaving: mutation.isPending,
  };
}
