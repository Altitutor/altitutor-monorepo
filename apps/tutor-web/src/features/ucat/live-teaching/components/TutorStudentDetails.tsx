'use client'

import type { ReactNode } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Tabs, TabsContent, TabsList, TabsTrigger } from '@altitutor/ui'
import { TutorStudentProgress } from './TutorStudentProgress'

export type TutorDetailStudent = { id: string; name: string }

export function TutorStudentDetails({ sessionId, student, onClose, children }: { sessionId: string; student: TutorDetailStudent | null; onClose: () => void; children: ReactNode }) {
  return <Dialog open={student !== null} onOpenChange={(open) => { if (!open) onClose() }}><DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-5xl"><DialogHeader><DialogTitle>{student?.name ?? 'Student details'}</DialogTitle><DialogDescription>Review this session and overall progress.</DialogDescription></DialogHeader>{student ? <Tabs defaultValue="session"><TabsList><TabsTrigger value="session">Current session</TabsTrigger><TabsTrigger value="overall">Overall progress</TabsTrigger></TabsList><TabsContent value="session">{children}</TabsContent><TabsContent value="overall"><TutorStudentProgress key={student.id} sessionId={sessionId} studentId={student.id} studentName={student.name} /></TabsContent></Tabs> : null}</DialogContent></Dialog>
}
