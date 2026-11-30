"use client";

import { useCallback, useState, type ReactNode } from "react";
import type { SavedView } from "@altitutor/shared";
import { savedViewShowsBadge } from "@altitutor/ui";
import { useAuthStore } from "@/shared/lib/supabase/auth";
import { RedCountBadge } from "@/shared/components/RedCountBadge";
import { useQuickFilters } from "../hooks/useQuickFilters";
import { AdminViewBadge } from "./ToolbarViewsService";
import { ViewCountReportContext } from "./configured-view-count";

const billingTargets: Record<string, string[]> = {
  "/billing": ["invoices", "billing-charges", "billing-adjustments"],
  "/billing/invoices": ["invoices"],
  "/billing/to-invoice": ["billing-charges"],
  "/billing/adjustments": ["billing-adjustments"],
};

function ViewBadgeReport({
  view,
  report,
}: {
  view: SavedView;
  report: (id: string, count: number | undefined) => void;
}) {
  const publish = useCallback((count: number | undefined) => report(view.id, count), [report, view.id]);
  return (
    <ViewCountReportContext.Provider value={publish}>
      <AdminViewBadge view={view} />
    </ViewCountReportContext.Provider>
  );
}

export function SidebarViewBadges({
  href,
  label,
  fallback,
  legacyRows = [],
  compact = false,
}: {
  href: string;
  label: string;
  fallback?: ReactNode;
  legacyRows?: { target: string; name: string; count: number | undefined }[];
  compact?: boolean;
}) {
  const userId = useAuthStore((state) => state.user?.id);
  const { data } = useQuickFilters();
  const [counts, setCounts] = useState<Record<string, number | undefined>>({});
  const report = useCallback((id: string, count: number | undefined) => {
    setCounts((current) => current[id] === count ? current : { ...current, [id]: count });
  }, []);
  const targets = billingTargets[href] ?? [href.slice(1)];
  const views = data?.filter((view) =>
    targets.includes(view.target_entity) && !view.config.$seed_scope?.[0] && !view.config.$seed_removed?.[0] &&
    (view.user_id === null || view.user_id === userId),
  ) ?? [];
  const configured = views.filter((view) => savedViewShowsBadge(view.config));
  const usesSeededConfiguration = views.some((view) => view.config.$seed_key);
  if (!configured.length && (!usesSeededConfiguration || href === "/email")) return fallback;

  const breakdown = configured.flatMap((view) => {
    const count = counts[view.id];
    return count === undefined ? [] : [{ name: view.name, count }];
  });
  const legacyBreakdown = legacyRows.flatMap(({ target, name, count }) =>
    count === undefined || views.some((view) => view.target_entity === target && view.config.$seed_key)
      ? [] : [{ name, count }],
  );
  const displayed = [...breakdown, ...legacyBreakdown];
  const total = displayed.reduce((sum, row) => sum + row.count, 0);
  return (
    <>
      {configured.map((view) => <ViewBadgeReport key={view.id} view={view} report={report} />)}
      {breakdown.length === configured.length && total > 0 ? (
        <RedCountBadge count={compact && total > 99 ? "99+" : total} tooltip={label} breakdown={displayed} className={compact ? "text-[10px]" : undefined} />
      ) : null}
    </>
  );
}
