"use client";

import { useId, useMemo, useState } from "react";
import {
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@altitutor/ui";
import { AttemptMetricColumnHeader } from "./attempt-metric-column-header";
import { ProgressTablePagination } from "./progress-table-pagination";
import { UcatTableRowActionLink } from "./ucat-table-row-action-link";
import { LiveReviewUnavailable } from "./live-review-unavailable";
import { partialSessionAttemptHref, partialSessionAttemptLabel, progressAttemptDate } from "../lib/partial-session-attempt";
import { format } from "date-fns";
import { ProgressGraph, type GraphDataType } from "./progress-graph";
import {
  formatAttemptTableMetricValue,
  getAttemptTableMetricColumn,
  type AttemptTableMetric,
} from "../lib/attempt-table-metric";
import type { ProgressAttemptRow } from "@/app/api/ucat/progress/attempts/route";
import {
  UCAT_CARD_CHROME,
  UCAT_CARD_CONTENT_AFTER_HEADER,
  UCAT_CARD_HEADER_ROW,
  UCAT_TABLE_BODY_ROW,
  UCAT_TABLE_HEADER_CLASSNAME,
  UCAT_TABLE_HEADER_ROW,
  UCAT_TABLE_SHELL,
} from "@/lib/ucat-surface-motion";
import type { GraphDateRange } from "../lib/progress-mode";
import { ProgressClearFilterButton } from "./progress-clear-filter-button";
import { useProgressSeries } from "../hooks/use-progress-series";
import { buildDailyProgressGraphData } from "../lib/daily-progress-series";
import { useProgressAttempts } from "../hooks/use-progress-attempts";

type SetAttemptsCardProps = {
  /** When set, links go to /progress/sections/{sectionNumber}/set-attempts/{id} so back returns to section. */
  sectionNumber?: number;
};

const GRAPH_DATA_TYPES: { value: GraphDataType; label: string }[] = [
  { value: "scaled_score", label: "Scaled score" },
  { value: "percentage", label: "Percentage" },
  { value: "time_taken", label: "Time taken" },
  { value: "exam_speed", label: "Exam speed" },
  { value: "attempt_count", label: "Number of attempts" },
];

const TABLE_METRICS: { value: AttemptTableMetric; label: string }[] = [
  { value: "raw_score", label: "Raw score" },
  { value: "scaled_score", label: "Scaled score" },
  { value: "time_taken", label: "Time taken" },
  { value: "exam_speed", label: "Exam speed" },
];

const PAGE_SIZE_OPTIONS = [10, 20, 50];

export function SetAttemptsCard({ sectionNumber }: SetAttemptsCardProps) {
  const [graphDataType, setGraphDataType] =
    useState<GraphDataType>("scaled_score");
  const [tableMetric, setTableMetric] =
    useState<AttemptTableMetric>("scaled_score");
  const [dateRange, setDateRange] = useState<GraphDateRange>("all");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const seriesQuery = useProgressSeries("set", sectionNumber);
  const attemptsQuery = useProgressAttempts({
    source: "set",
    page,
    pageSize,
    dateRange,
    sectionNumber,
  });
  const standaloneAttempts = (attemptsQuery.data?.attempts ?? []).filter(
    (attempt): attempt is Extract<ProgressAttemptRow, { source: "set" }> => attempt.source === "set",
  );
  const metricOptions = GRAPH_DATA_TYPES;

  const handleDateRangeChange = (nextRange: GraphDateRange) => {
    setDateRange(nextRange);
    setPage(1);
  };

  const graphData = useMemo(() => {
    return buildDailyProgressGraphData(
      seriesQuery.data?.points ?? [],
      graphDataType,
      dateRange,
    );
  }, [graphDataType, dateRange, seriesQuery.data?.points]);

  const setAttemptHref = (attemptId: string) =>
    sectionNumber != null
      ? `/progress/sections/${sectionNumber}/set-attempts/${attemptId}`
      : `/progress/set-attempts/${attemptId}`;

  const attemptsTableTitleId = useId();
  const metricColumn = getAttemptTableMetricColumn(tableMetric, "set");

  return (
    <div className="space-y-6">
      <Card className={UCAT_CARD_CHROME}>
        <CardHeader className={UCAT_CARD_HEADER_ROW}>
          <CardTitle>Set attempts</CardTitle>
        </CardHeader>
        <CardContent className={UCAT_CARD_CONTENT_AFTER_HEADER}>
          <ProgressGraph
            data={graphData}
            type="bar"
            dataType={graphDataType}
            dateRange={dateRange}
            onDateRangeChange={handleDateRangeChange}
            metricOptions={metricOptions}
            onDataTypeChange={setGraphDataType}
          />
        </CardContent>
      </Card>
      <section aria-labelledby={attemptsTableTitleId} className="space-y-4">
        <h2
          id={attemptsTableTitleId}
          className="text-2xl font-semibold tracking-tight"
        >
          All set attempts
        </h2>
        <div className={UCAT_TABLE_SHELL}>
          <Table>
            <TableHeader className={UCAT_TABLE_HEADER_CLASSNAME}>
              <TableRow className={UCAT_TABLE_HEADER_ROW}>
                <TableHead>Date</TableHead>
                <TableHead>Set</TableHead>
                <AttemptMetricColumnHeader
                  options={TABLE_METRICS}
                  value={tableMetric}
                  onValueChange={setTableMetric}
                  label={metricColumn.label}
                  tooltip={metricColumn.tooltip}
                />
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {standaloneAttempts.length === 0 ? (
                <TableRow className={UCAT_TABLE_BODY_ROW}>
                  <TableCell colSpan={4} className="py-8 text-center">
                    <div className="flex flex-col items-center gap-3">
                      <p className="text-muted-foreground">
                        No submitted set attempts yet
                      </p>
                      {dateRange !== "all" ? (
                        <ProgressClearFilterButton
                          onClick={() => handleDateRangeChange("all")}
                        />
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                standaloneAttempts.map((a) => {
                  const dateStr = format(new Date(progressAttemptDate(a)), "dd MMM yyyy");

                  return (
                    <TableRow key={a.id} className={UCAT_TABLE_BODY_ROW}>
                      <TableCell>{dateStr}</TableCell>
                      <TableCell className="font-medium">
                        <div className="flex flex-wrap items-center gap-2">{a.questionSetName ?? "—"}{a.liveSessionId ? <Badge variant="secondary">Session</Badge> : null}</div>
                        {a.effectivePace != null ? (
                          <div className="text-xs font-normal text-muted-foreground">
                            Attempted at {Number(a.effectivePace.toFixed(2))}×
                            pace
                          </div>
                        ) : null}
                      </TableCell>
                      <TableCell>
                        {a.partialSession ? partialSessionAttemptLabel(a.partialSession) : formatAttemptTableMetricValue(
                          tableMetric,
                          {
                            scaledScore: a.scaledScore,
                            scorePoints: a.scorePoints,
                            totalPoints: a.totalPoints,
                            timeTakenSeconds: a.timeTakenSeconds,
                            setTimeLimitSeconds: a.setTimeLimitSeconds,
                            studentExamSpeed: a.studentExamSpeed,
                          },
                          "set",
                        )}
                      </TableCell>
                      <TableCell>
                        {a.reviewAvailable === false ? <LiveReviewUnavailable /> : (
                          <UcatTableRowActionLink
                            href={a.partialSession ? partialSessionAttemptHref(a.id) : setAttemptHref(a.id)}
                            label="View attempt"
                            unreviewed={!a.partialSession && a.reviewCompletedAt == null}
                          />
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
        <ProgressTablePagination
          total={attemptsQuery.data?.total ?? 0}
          page={page}
          pageSize={pageSize}
          pageSizeOptions={PAGE_SIZE_OPTIONS}
          onPageChange={setPage}
          onPageSizeChange={(size) => {
            setPageSize(size);
            setPage(1);
          }}
          isFetching={attemptsQuery.isFetching}
        />
      </section>
    </div>
  );
}
