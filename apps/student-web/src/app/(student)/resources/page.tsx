'use client';

import { SubjectCard, useResourceSubjects } from '@/features/resources';
import { PublishedWorkspaceFiles } from '@/features/resources/components/published-workspace-files';
import { getUcatSessionsUrl, isUcatSubject } from '@/features/resources/lib/ucat-resources';
import { StudentPageContainer } from '@/shared/components/layouts';

export default function ResourcesPage() {
  const { data: subjects, isLoading } = useResourceSubjects();

  return (
    <StudentPageContainer className="space-y-8">
      <div id="tour-resources-header">
        <h1 className="text-3xl font-bold tracking-tight">Resources</h1>
        <p className="mt-1 text-muted-foreground">Browse your subjects and learning materials.</p>
      </div>

      {isLoading ? (
        <div
          id="tour-resources-subjects"
          className="grid grid-cols-2 gap-4 xl:grid-cols-3"
        >
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-56 animate-pulse rounded-2xl bg-muted/50 ring-1 ring-black/[0.05] dark:ring-white/10"
            />
          ))}
        </div>
      ) : (
        <div
          id="tour-resources-subjects"
          className="grid grid-cols-2 gap-4 xl:grid-cols-3"
        >
          {(subjects ?? []).map((subject) => {
            const isUcat = isUcatSubject(subject);

            return (
              <SubjectCard
                key={subject.id}
                subject={subject}
                href={
                  isUcat
                    ? getUcatSessionsUrl()
                    : `/resources/${encodeURIComponent((subject.short_name || subject.name || '').toLowerCase())}`
                }
                confirmUcatNavigation={isUcat}
              />
            );
          })}
        </div>
      )}
      <PublishedWorkspaceFiles />
    </StudentPageContainer>
  );
}
