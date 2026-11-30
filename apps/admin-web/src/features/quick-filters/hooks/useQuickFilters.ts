import { useQuery, useMutation, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { quickFiltersApi } from "../api/quick-filters";
import { useMemo } from "react";
import { operationalViewFilters } from "../config/operationalViews";
import {
  encodeViewConfig,
  type DisplaySettings,
  type QuickFilter,
} from "@altitutor/shared";

const quickFiltersKeys = {
  all: ["quick-filters"] as const,
  lists: () => [...quickFiltersKeys.all, "list"] as const,
  list: (entity: string) => [...quickFiltersKeys.lists(), entity] as const,
};

const updatesChannelName = "altitutor-admin-saved-views";

export async function refreshSavedViews(queryClient: QueryClient, notifyPeers = true) {
  await queryClient.invalidateQueries({ queryKey: quickFiltersKeys.lists() });
  if (!notifyPeers || typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(updatesChannelName);
  channel.postMessage("refresh");
  channel.close();
}

export function observeSavedViewUpdates(queryClient: QueryClient) {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(updatesChannelName);
  channel.onmessage = () => { void refreshSavedViews(queryClient, false); };
  return () => channel.close();
}

export function useQuickFilters(
  entity?: string,
  defaultView?: { name: string; settings: DisplaySettings },
  includeOperationalViews = true,
  enabled = true,
) {
  const query = useQuery({
    enabled,
    queryKey: entity ? quickFiltersKeys.list(entity) : quickFiltersKeys.lists(),
    queryFn: () =>
      entity ? quickFiltersApi.list(entity) : quickFiltersApi.listAll(),
  });
  const data = useMemo(() => {
    if (!entity) return query.data;
    const presets = includeOperationalViews ? operationalViewFilters(entity) : [];
    if (!defaultView) return [...presets, ...(query.data ?? [])];
    const builtIn: QuickFilter = {
      id: `builtin:${entity}:default`,
      name: defaultView.name,
      target_entity: entity,
      user_id: null,
      created_at: "",
      updated_at: "",
      config: encodeViewConfig(defaultView.settings),
    };
    return [builtIn, ...presets, ...(query.data ?? [])];
  }, [query.data, entity, defaultView, includeOperationalViews]);
  return { ...query, data };
}

export function useCreateQuickFilter() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: quickFiltersApi.create,
    onSuccess: () => refreshSavedViews(queryClient),
  });
}

export function useUpdateQuickFilter() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      updates,
    }: {
      id: string;
      updates: Partial<QuickFilter>;
    }) => quickFiltersApi.update(id, updates),
    onSuccess: () => refreshSavedViews(queryClient),
  });
}

export function useDeleteQuickFilter() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: quickFiltersApi.delete,
    onSuccess: () => refreshSavedViews(queryClient),
  });
}
