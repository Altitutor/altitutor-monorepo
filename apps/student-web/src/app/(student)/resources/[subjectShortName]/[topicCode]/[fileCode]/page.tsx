'use client';

import { useEffect, useMemo } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Button } from '@altitutor/ui';
import {
  ResourceAccessDenied,
  ResourceFileViewer,
  ResourcesBreadcrumb,
  TopicResourceSidebar,
  buildTopicResourceSidebarItems,
  useResourceAccessBySubject,
  useResourceSubject,
  useResourceTopic,
  useResourceTopicFile,
  useResourceTopicFiles,
  useResourceSignedFileUrl,
} from '@/features/resources';
import { useFlashcardTopic } from '@/features/flashcards';
import {
  buildResourceFileTitle,
  displayResourceFilename,
  flattenTopicFilesForNav,
} from '@/features/resources/lib/helpers';
import { StudentPageContainer } from '@/shared/components/layouts';
import { studentBtnOutline } from '@/shared/lib/student-visual';
import { cn } from '@/shared/utils';
import { createResourceFileDiagnostic, resourceFileDiagnosticsEnabled } from '@/lib/sentry/resource-file-diagnostic';

export default function ResourceFileDetailPage() {
  const params = useParams<{ subjectShortName: string; topicCode: string; fileCode: string }>();
  const subjectShortName = params.subjectShortName;
  const topicCode = params.topicCode;
  const fileCode = params.fileCode;
  const diagnostic = useMemo(
    () => resourceFileDiagnosticsEnabled && subjectShortName && topicCode && fileCode
      ? createResourceFileDiagnostic()
      : undefined,
    [subjectShortName, topicCode, fileCode],
  );

  const subjectQuery = useResourceSubject(subjectShortName);
  const subject = subjectQuery.data;
  const topicQuery = useResourceTopic(subject?.id ?? null, topicCode);
  const topic = topicQuery.data;
  const fileQuery = useResourceTopicFile(topic?.id ?? null, fileCode, diagnostic);
  const file = fileQuery.data;
  const { data: topicFiles } = useResourceTopicFiles(topic?.id ?? null, diagnostic);
  const { data: flashcardTopic } = useFlashcardTopic(topic?.id ?? null);
  const { data: signedUrl, refetch: refreshSignedUrl, isFetching: isRefreshingSignedUrl } = useResourceSignedFileUrl(topic?.id ?? null, fileCode, diagnostic);
  const accessQuery = useResourceAccessBySubject();

  const hasAccess = Boolean(subject?.id && accessQuery.data?.get(subject.id)?.length);
  const accessVerification = !subject ? subjectQuery : !hasAccess ? accessQuery :
    !topic ? topicQuery : !file ? fileQuery : undefined;
  const presentation = accessVerification
    ? accessVerification.isError ? 'access_retry' : accessVerification.isPending ? 'checking' : 'access_required'
    : signedUrl || file?.externalUrl ? 'viewer' : 'file_retry';
  useEffect(() => diagnostic?.attach(), [diagnostic]);
  useEffect(() => {
    diagnostic?.render(presentation);
  }, [diagnostic, presentation]);

  const flashcardsHref = `/resources/${encodeURIComponent(subjectShortName)}/${encodeURIComponent(topicCode)}/flashcards`;
  const sidebarItems = useMemo(
    () =>
      buildTopicResourceSidebarItems({
        topicFiles: topicFiles ?? [],
        activeFileId: file?.id ?? null,
        subjectShortName,
        topicCode,
        flashcardsHref,
        showFlashcards: Boolean(flashcardTopic?.review_card_count),
      }),
    [flashcardTopic?.review_card_count, flashcardsHref, file?.id, subjectShortName, topicCode, topicFiles],
  );

  const fileTitle = useMemo(() => {
    if (!file) return null;
    return buildResourceFileTitle(file, topic?.name ?? null, topicFiles ?? []);
  }, [file, topic?.name, topicFiles]);

  const counterpartFile = useMemo(() => {
    if (!file || !topicFiles?.length) return null;
    if (file.isSolutions) {
      if (!file.isSolutionsOfId) return null;
      return topicFiles.find((f) => f.id === file.isSolutionsOfId) ?? null;
    }
    return topicFiles.find((f) => f.isSolutions && f.isSolutionsOfId === file.id) ?? null;
  }, [file, topicFiles]);

  const { prev, next } = useMemo(() => {
    if (!file?.id || !topicFiles?.length) return { prev: null, next: null };
    const fileHref = (code: string) =>
      `/resources/${encodeURIComponent(subjectShortName)}/${encodeURIComponent(topicCode)}/${encodeURIComponent(code.toLowerCase())}`;
    const flat = flattenTopicFilesForNav(topicFiles);
    const idx = flat.findIndex((f) => f.id === file.id);
    if (idx === -1) return { prev: null, next: null };
    const prevFile = idx > 0 ? flat[idx - 1] : null;
    const nextFile = idx < flat.length - 1 ? flat[idx + 1] : null;
    const toEntry = (f: typeof file | null) =>
      f
        ? {
            href: fileHref(f.code),
            label: buildResourceFileTitle(f, topic?.name ?? null, topicFiles),
          }
        : null;
    return { prev: toEntry(prevFile), next: toEntry(nextFile) };
  }, [file, topicFiles, topic?.name, subjectShortName, topicCode]);

  if (!subject) {
    return (
      <StudentPageContainer>
        <ResourceAccessDenied verification={subjectQuery} />
      </StudentPageContainer>
    );
  }

  if (!hasAccess) {
    return (
      <StudentPageContainer>
        <ResourceAccessDenied verification={accessQuery} />
      </StudentPageContainer>
    );
  }

  if (!topic) {
    return (
      <StudentPageContainer>
        <ResourceAccessDenied verification={topicQuery} />
      </StudentPageContainer>
    );
  }

  if (!file) {
    return (
      <StudentPageContainer>
        <ResourceAccessDenied verification={fileQuery} />
      </StudentPageContainer>
    );
  }

  const topicLabel =
    topic?.code && topic?.name
      ? `Topic ${topic.code} · ${topic.name}`
      : topic?.code
        ? `Topic ${topic.code}`
        : topicCode;
  const topicHref = `/resources/${encodeURIComponent(subjectShortName)}/${encodeURIComponent(topicCode)}`;

  return (
    <StudentPageContainer className="space-y-8">
      <ResourcesBreadcrumb
        items={[
          { label: 'Resources', href: '/resources' },
          {
            label:
              subject?.long_name || subject?.name || subject?.short_name || subjectShortName,
            href: `/resources/${encodeURIComponent(subjectShortName)}`,
          },
          { label: topicLabel, href: topicHref },
          { label: file?.code || fileCode },
        ]}
      />

      <div className="flex flex-col gap-6 lg:flex-row">
        <div className="min-w-0 flex-1 space-y-6">
          <div className="space-y-3">
            <div>
              <h1 className="text-3xl font-bold tracking-tight">
                {fileTitle ?? file?.code ?? fileCode}
              </h1>
              <p className="mt-1 truncate text-muted-foreground">
                {file ? displayResourceFilename(file.filename) : null}
              </p>
            </div>
            {counterpartFile ? (
              <Button asChild variant="outline" size="sm" className={cn(studentBtnOutline, 'gap-1.5')}>
                <Link
                  href={`/resources/${encodeURIComponent(subjectShortName)}/${encodeURIComponent(topicCode)}/${encodeURIComponent(counterpartFile.code.toLowerCase())}`}
                >
                  {file?.isSolutions ? (
                    <>
                      <ArrowLeft className="h-4 w-4" />
                      <span>View questions</span>
                    </>
                  ) : (
                    <>
                      <span>View solutions</span>
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </Link>
              </Button>
            ) : null}
          </div>

          {file ? (
            <ResourceFileViewer
              filename={file.filename}
              mimetype={file.mimetype}
              resourceType={file.type}
              externalUrl={file.externalUrl}
              signedUrl={signedUrl ?? null}
              onRetry={() => { void refreshSignedUrl(); }}
              isRetrying={isRefreshingSignedUrl}
              onPdfReady={diagnostic && (() => diagnostic.render('pdf_ready'))}
            />
          ) : null}
        </div>

        <TopicResourceSidebar
          topicHref={topicHref}
          topicLabel={topicLabel}
          items={sidebarItems}
          prev={prev}
          next={next}
          pagerLabel="File navigation"
        />
      </div>
    </StudentPageContainer>
  );
}
