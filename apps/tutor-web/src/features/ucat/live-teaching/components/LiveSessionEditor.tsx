'use client'

import { useState } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@altitutor/ui'
import { UcatDialogShell } from '@/features/ucat/shared/dialog-shell'
import { LiveSessionPreparation } from './LiveSessionPreparation'
import { LiveSessionEditorContext } from './LiveSessionEditorContext'
import { LiveSessionScheduleEditor } from './LiveSessionScheduleEditor'

export function LiveSessionEditor({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const [tab, setTab] = useState<'details' | 'content'>('details')
  return (
    <UcatDialogShell open onClose={onClose} title="Edit session" subtitle="Manage the schedule, roster and teaching content" hideFooter mobileFullscreen defaultExpanded>
      <Tabs value={tab} onValueChange={(value) => setTab(value as typeof tab)} className="flex h-full min-h-0 flex-col overflow-hidden">
        <div className="shrink-0 border-b px-6 py-3">
          <TabsList aria-label="Session editor">
            <TabsTrigger value="details">Details</TabsTrigger>
            <TabsTrigger value="content">Content</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="details" forceMount className="m-0 min-h-0 flex-1 space-y-4 overflow-auto p-6 data-[state=inactive]:hidden">
          <LiveSessionEditorContext sessionId={sessionId} />
          <LiveSessionScheduleEditor sessionId={sessionId} />
        </TabsContent>
        <TabsContent value="content" forceMount className="m-0 flex min-h-0 flex-1 flex-col overflow-hidden data-[state=inactive]:hidden">
          <LiveSessionPreparation sessionId={sessionId} active={tab === 'content'} onClose={onClose} />
        </TabsContent>
      </Tabs>
    </UcatDialogShell>
  )
}
