"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { EntitySidebarSection } from "@/shared/components/EntitySidebarCard";
import { useFolders } from "@/features/notes/api/queries";
import { workspaceFolderHref } from "../constants";

export function WorkspaceItemProperties({
  name,
  type,
  folderId,
  fields,
}: {
  name: ReactNode;
  type: string;
  folderId: string | null;
  fields: { label: string; value: ReactNode }[];
}) {
  const { data: folders = [] } = useFolders();
  const folder = folders.find(({ id }) => id === folderId);
  const properties = [
    { label: "Name", value: name },
    { label: "Type", value: type },
    {
      label: "Folder",
      value: <Link href={workspaceFolderHref(folderId)} className="underline-offset-4 hover:underline">
        {folderId ? folder?.name ?? "Open folder" : "Files"}
      </Link>,
    },
    ...fields,
  ];

  return (
    <div className="p-4">
      <EntitySidebarSection title="Properties">
        <dl className="space-y-2 pt-1 text-sm">
          {properties.map(({ label, value }) => (
            <div key={label} className="grid grid-cols-[6rem_minmax(0,1fr)] gap-3">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="min-w-0 break-words">{value}</dd>
            </div>
          ))}
        </dl>
      </EntitySidebarSection>
    </div>
  );
}
