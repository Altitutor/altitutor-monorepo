"use client";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ToolbarViewsProvider, type ToolbarViewsService,
  type ToolbarViewDialogProps, savedViewShowsBadge,
} from "@altitutor/ui";
import { displaySettingsMatch, getViewSettings, type SavedView } from '@altitutor/shared';
import { useReconciliationCounts } from '@/features/reconciliation/api/useReconciliationCounts';
import { operationalViews, reconciliationViewKey, type ReconciliationViewKey } from '../config/operationalViews';
import { requestPane, paneHref } from "@/shared/components/pane-workspace/pane-routing";
import { useAuthStore } from "@/shared/lib/supabase/auth";
import { useCurrentStaff } from "@/shared/hooks";
import { quickFiltersApi } from "../api/quick-filters";
import { useUnreadConversationCount, useAssignedConversationCount } from '@/features/messages/api/queries';
import { ConfiguredViewCount, ViewCount } from "./configured-view-count";
import { AdminDialogShell } from "@/shared/components/dialog-shell";

function AdminViewDialog({
  open,
  onClose,
  title,
  description,
  busy,
  children,
  footer,
}: ToolbarViewDialogProps) {
  return (
    <AdminDialogShell
      open={open}
      onClose={onClose}
      title={title}
      subtitle={description}
      closeDisabled={busy}
      fillHeight
      bodyClassName="flex min-h-0 flex-1 flex-col p-0 pt-4"
      footer={footer}
    >
      {children}
    </AdminDialogShell>
  );
}

function QueueCount({ queue, name }: { queue: ReconciliationViewKey; name: string }) {
  const counts = useReconciliationCounts(queue === 'uninvoiced' ? [queue, 'void-invoices'] : [queue]);
  return <ViewCount count={counts[queue]} name={name} />;
}

function MessageViewCount({ mine, name }: { mine: boolean; name: string }) {
  const { data: staff } = useCurrentStaff();
  const unread = useUnreadConversationCount();
  const assigned = useAssignedConversationCount(mine ? staff?.id : undefined);
  const count = mine ? assigned.data : unread.data;
  return <ViewCount count={count} name={name} />;
}

export function AdminViewBadge({ view, count }: { view: SavedView; count?: number | null }) {
  const { data: staff } = useCurrentStaff();
  if (count !== undefined) return <ViewCount name={view.name} count={count ?? undefined} />;
  const sourceId = String(view.config.$seed_key?.[0] ?? view.id);
  const settings = getViewSettings(view.config);
  const queue = reconciliationViewKey(sourceId);
  const original = queue && Object.values(operationalViews).find((definition) => definition.slug === queue);
  if (original && queue && settings && displaySettingsMatch(settings, { ...settings, filters: original.settings.filters })) {
    return <QueueCount queue={queue} name={view.name} />;
  }
  if (sourceId === 'builtin:messages:unread' && settings?.filters.read?.[0] === "unread" && Object.keys(settings.filters).length === 1) return <MessageViewCount mine={false} name={view.name} />;
  if (sourceId === 'builtin:messages:mine' && settings?.filters.assignee?.[0] === "mine" && Object.keys(settings.filters).length === 1) return <MessageViewCount mine name={view.name} />;
  return savedViewShowsBadge(view.config) ? <ConfiguredViewCount view={view} staffId={staff?.id} /> : null;
}

export function AdminToolbarViewsProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  const { data: staff } = useCurrentStaff();
  const queryClient = useQueryClient();
  const updatesChannel = useRef<BroadcastChannel | null>(null);
  useEffect(() => {
    if (!staff?.id || typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("altitutor-admin-saved-views");
    updatesChannel.current = channel;
    channel.onmessage = () => { void queryClient.invalidateQueries({ queryKey: ["quick-filters", "list"] }); };
    return () => {
      updatesChannel.current = null;
      channel.close();
    };
  }, [queryClient, staff?.id]);
  const refreshViews = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: ["quick-filters", "list"] });
    updatesChannel.current?.postMessage("refresh");
  }, [queryClient]);

  const userId = useAuthStore((state) => state.user?.id);
  const { data: persistedViews } = useQuery({
    queryKey: ["quick-filters", "list"],
    queryFn: quickFiltersApi.listAll,
    enabled: Boolean(staff?.id),
  });
  const seedViews = useCallback<NonNullable<ToolbarViewsService["seedViews"]>>(
    async (target, views) => {
      await queryClient.fetchQuery({
        queryKey: ["quick-filters", "seeds", target, views.map((view) => view.id)],
        staleTime: Infinity,
        queryFn: async () => {
          const rows = await quickFiltersApi.seed(target, views.map((view) => {
            const show = Boolean(reconciliationViewKey(view.id) || view.id === "builtin:messages:unread" || view.id === "builtin:messages:mine");
            return { ...view, config: { ...view.config, $show_badge: [show] } };
          }));
          await queryClient.invalidateQueries({ queryKey: ["quick-filters", "list"] });
          return rows.length;
        },
      });
    },
    [queryClient],
  );
  const save = useCallback<ToolbarViewsService["save"]>(
    async (view) => {
      const { id, ...values } = view;
      const result = id
        ? await quickFiltersApi.update(id, values)
        : await quickFiltersApi.create(values);
      await refreshViews();
      return result;
    },
    [refreshViews],
  );
  const remove = useCallback(
    async (id: string, view: SavedView) => {
      if (view.config.$seed_key) {
        await quickFiltersApi.update(id, { config: { ...view.config, $seed_removed: [true] } });
      } else {
        await quickFiltersApi.delete(id);
      }
      await refreshViews();
    },
    [refreshViews],
  );
  const service = useMemo(
    () => ({ userId: userId ?? null, filterUserId: staff?.id, save,
      seedViews,
      persistedViews,
      protectFirstView: true,
      configureBadges: true,
      openInNewPane: (view: SavedView, _settings: unknown, currentHref?: string) => {
        const url = new URL(currentHref || window.location.href, window.location.origin);
        url.searchParams.set("viewPreset", view.id);
        const href = paneHref(`${url.pathname}${url.search}`);
        if (href && !requestPane("open", href)) window.open(href, "_blank", "noopener");
      },
      remove,
      Dialog: AdminViewDialog,
      ViewBadge: AdminViewBadge,
    }),
    [userId, staff?.id, save, remove, seedViews, persistedViews],
  );
  return (
    <ToolbarViewsProvider value={staff?.id ? service : null}>
      {children}
    </ToolbarViewsProvider>
  );
}
