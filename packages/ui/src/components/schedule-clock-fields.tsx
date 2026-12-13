"use client";

import { useId, useState } from "react";
import { possibleSchedulingInstants, schedulingUtcOffset, wallTimeOf, type WallTime } from "@altitutor/shared/scheduling-instants";
import { Button } from "./button";
import { Label } from "./label";
import { SmartDatePickerDayPreviewProvider, SmartDatePickerField } from "./smart-date-picker";
import { TimePicker } from "./time-picker";
import { useCalendarTimezones } from "../hooks/use-calendar-timezone";

export function useScheduleClock(initialInstant: string | null) {
  const timezones = useCalendarTimezones();
  const [basis, setBasis] = useState<"account" | "venue">("account");
  const [draft, setDraft] = useState<WallTime | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const timezone = basis === "venue" ? timezones.venueTimezone : timezones.timezone;
  const retained = selected ?? initialInstant;
  const wall = draft ?? (retained ? wallTimeOf(retained, timezone) : { date: "", time: "" });
  const candidates = possibleSchedulingInstants(wall, timezone);
  const proposed = !draft ? retained : candidates.length === 1 ? candidates[0] : candidates.includes(selected ?? "") ? selected : null;
  const instant = timezones.ready ? proposed : null;

  function changeBasis(next: "account" | "venue") {
    if (next === basis) return;
    if (instant) {
      setSelected(instant);
      setDraft(null);
    }
    setBasis(next);
  }

  return {
    basis, timezone, timezones, wall, candidates, instant,
    changeBasis,
    updateWall: (patch: Partial<WallTime>) => {
      setDraft({ ...wall, ...patch });
      setSelected(null);
    },
    selectInstant: setSelected,
  };
}

export function ScheduleClockFields({
  clock,
  disabled,
  timeLabel = "Start time",
}: {
  clock: ReturnType<typeof useScheduleClock>;
  disabled?: boolean;
  timeLabel?: string;
}) {
  const id = useId();
  const distinct = clock.timezones.timezone !== clock.timezones.venueTimezone;
  if (!clock.timezones.ready) {
    return clock.timezones.isError ? (
      <div role="alert" className="space-y-2 text-sm">
        <p>Unable to load the scheduling timezone.</p>
        <Button type="button" size="sm" variant="outline" onClick={() => void clock.timezones.retry()}>Retry</Button>
      </div>
    ) : <p role="status" className="text-sm text-muted-foreground">Loading scheduling timezone…</p>;
  }
  const dateField = (
    <SmartDatePickerField id={`${id}-date`} valueFormat="date" value={clock.wall.date || null} onChange={(date) => clock.updateWall({ date: date ?? "" })} disabled={disabled} />
  );
  return (
    <div className="space-y-3">
      {distinct && (
        <fieldset className="flex flex-wrap gap-2" disabled={disabled}>
          <legend className="mb-2 text-sm font-medium">Enter times in</legend>
          <Button type="button" size="sm" variant={clock.basis === "account" ? "default" : "outline"} aria-pressed={clock.basis === "account"} onClick={() => clock.changeBasis("account")}>
            Account ({clock.timezones.timezone.replaceAll("_", " ")})
          </Button>
          <Button type="button" size="sm" variant={clock.basis === "venue" ? "default" : "outline"} aria-pressed={clock.basis === "venue"} onClick={() => clock.changeBasis("venue")}>
            Venue ({clock.timezones.venueTimezone.replaceAll("_", " ")})
          </Button>
        </fieldset>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor={`${id}-date`}>Date</Label>
          {distinct && clock.basis === "venue" ? (
            <SmartDatePickerDayPreviewProvider preview={null}>{dateField}</SmartDatePickerDayPreviewProvider>
          ) : dateField}
        </div>
        <div className="space-y-2">
          <Label htmlFor={`${id}-time`}>{timeLabel}</Label>
          <TimePicker id={`${id}-time`} aria-label={timeLabel} value={clock.wall.time} onChange={(time) => clock.updateWall({ time })} disabled={disabled} />
        </div>
      </div>
      {!distinct && <p className="text-sm text-muted-foreground">{clock.timezone.replaceAll("_", " ")}</p>}
      {clock.candidates.length === 2 && (
        <div className="flex flex-wrap items-center gap-2" aria-label="Choose a UTC offset">
          {clock.candidates.map((instant) => (
            <Button key={instant} type="button" size="sm" variant="outline" aria-pressed={clock.instant === instant} disabled={disabled} onClick={() => clock.selectInstant(instant)}>
              UTC{schedulingUtcOffset(instant, clock.timezone)}
            </Button>
          ))}
        </div>
      )}
      {clock.wall.date && clock.wall.time && !clock.instant && (
        <p role="status" className="text-sm text-destructive">
          {clock.candidates.length === 2 ? "Choose which occurrence of this time to use." : "Choose a time that exists in this timezone."}
        </p>
      )}
    </div>
  );
}
