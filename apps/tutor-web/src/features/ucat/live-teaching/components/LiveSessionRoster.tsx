'use client'

import { useState, type Dispatch, type SetStateAction } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, EntityChip, SearchableSelect } from '@altitutor/ui'
import { sessionsKeys } from '@/features/sessions/hooks/useSessionsQuery'
import { useDebounce } from '@/shared/hooks/useDebounce'

export type RosterStudent = { id: string; name: string }
type RosterAccess = { editable: boolean; candidates: RosterStudent[] }

function rosterKey(sessionId: string | null, search = '') {
  return ['ucat', 'live-session', sessionId, 'standalone-roster', search] as const
}

async function getRosterAccess(sessionId: string | null, search: string, signal: AbortSignal): Promise<RosterAccess> {
  const path = sessionId ? `/api/ucat/live-sessions/${sessionId}/standalone-roster` : '/api/ucat/live-sessions'
  const response = await fetch(`${path}?search=${encodeURIComponent(search)}`, { cache: 'no-store', signal })
  if (!response.ok) throw new Error('Could not check roster access.')
  return response.json()
}

export function LiveSessionRoster({ sessionId, students }: { sessionId: string; students: RosterStudent[] }) {
  const access = useQuery({
    queryKey: rosterKey(sessionId),
    queryFn: ({ signal }) => getRosterAccess(sessionId, '', signal),
    retry: false,
  })
  const [editing, setEditing] = useState(false)

  if (editing && access.data?.editable) {
    return <RosterDraft sessionId={sessionId} initial={students} onClose={() => setEditing(false)} />
  }

  return <div className="space-y-2">
    <RosterStudents students={students} />
    {access.isLoading ? <p role="status" className="text-sm">Checking roster access…</p> : null}
    {access.isError ? <p role="alert" className="text-sm">{access.error.message} <Button type="button" size="sm" variant="outline" onClick={() => void access.refetch()}>Retry</Button></p> : null}
    {access.data?.editable ? <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}>Edit student roster</Button> : null}
  </div>
}

export function RosterStudents({ students }: { students: RosterStudent[] }) {
  return <div>
    <h4 className="text-sm font-medium">Students</h4>
    {students.length
      ? <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">{students.map((student) => <li key={student.id}>{student.name}</li>)}</ul>
      : <p className="text-sm text-muted-foreground">No students assigned.</p>}
  </div>
}

function RosterDraft({ sessionId, initial, onClose }: { sessionId: string; initial: RosterStudent[]; onClose: () => void }) {
  const [initialIds] = useState(() => initial.map((student) => student.id).sort())
  const [selected, setSelected] = useState(initial)
  const client = useQueryClient()
  const selectedIds = selected.map((student) => student.id).sort()
  const changed = initialIds.join() !== selectedIds.join()
  const reload = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: sessionsKeys.detail(sessionId) }),
      client.invalidateQueries({ queryKey: rosterKey(sessionId) }),
    ])
    onClose()
  }
  const save = useMutation({
    mutationFn: async () => {
      const response = await fetch(`/api/ucat/live-sessions/${sessionId}/standalone-roster`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedStudentIds: initialIds, studentIds: selectedIds }),
      })
      if (!response.ok) {
        const result: { error?: string } = await response.json().catch(() => ({}))
        throw new Error(result.error ?? 'Could not save the student roster.')
      }
    },
    onSuccess: reload,
  })

  return <section aria-label="Edit student roster" className="space-y-3">
    <RosterStudentPicker sessionId={sessionId} selected={selected} setSelected={setSelected} disabled={save.isPending} />
    {save.error ? <p role="alert" className="text-sm text-destructive">{save.error.message} <Button type="button" size="sm" variant="outline" onClick={() => void reload()}>Reload roster</Button></p> : null}
    <div className="flex gap-2">
      <Button type="button" size="sm" disabled={!changed || save.isPending} onClick={() => save.mutate()}>Save roster</Button>
      <Button type="button" size="sm" variant="outline" disabled={save.isPending} onClick={onClose}>Cancel roster edit</Button>
    </div>
  </section>
}

export function RosterStudentPicker({ sessionId, selected, setSelected, disabled = false }: {
  sessionId: string | null
  selected: RosterStudent[]
  setSelected: Dispatch<SetStateAction<RosterStudent[]>>
  disabled?: boolean
}) {
  const [search, setSearch] = useState('')
  const searched = useDebounce(search.trim(), 250)
  const candidates = useQuery({
    queryKey: rosterKey(sessionId, searched),
    queryFn: ({ signal }) => getRosterAccess(sessionId, searched, signal),
    enabled: searched.length >= 2,
    retry: false,
  })
  return <div className="space-y-3">
    <h4 className="text-sm font-medium">Students</h4>
    <SearchableSelect
      items={searched === search.trim() && searched.length >= 2
        ? (candidates.data?.candidates ?? []).filter((student) => !selected.some((item) => item.id === student.id))
        : []}
      value={null}
      onValueChange={(student) => {
        if (student) setSelected((current) => (
          current.length < 500 && !current.some((item) => item.id === student.id)
            ? [...current, student]
            : current
        ))
      }}
      getItemId={(student) => student.id}
      getItemLabel={(student) => student.name}
      onSearchChange={setSearch}
      ariaLabel="Add student"
      placeholder="Add student"
      searchPlaceholder="Search UCAT students by name"
      emptyMessage={search.trim().length < 2 ? 'Enter at least two characters.' : 'No eligible students found.'}
      loading={search.trim().length >= 2 && (searched !== search.trim() || candidates.isFetching)}
      disabled={disabled || selected.length >= 500}
      fullWidth
    />
    {selected.length >= 500 ? <p className="text-sm text-muted-foreground">The roster can include up to 500 students.</p> : null}
    {candidates.isError ? <p role="alert" className="text-sm">Could not find students. <Button type="button" size="sm" variant="outline" onClick={() => void candidates.refetch()}>Retry</Button></p> : null}
    <div className="flex flex-wrap gap-2" aria-label="Selected students">
      {selected.map((student) => (
        <EntityChip key={student.id} entityType="student" label={`${student.name} ×`}
          aria-label={`Remove ${student.name}`} title={`Remove ${student.name}`}
          onClick={() => {
            if (!disabled) setSelected((current) => current.filter((item) => item.id !== student.id))
          }} />
      ))}
    </div>
  </div>
}
