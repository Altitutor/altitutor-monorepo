'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { NotificationTray } from '@altitutor/ui';
import { NotificationItem } from './NotificationItem'
import { notificationsKeys } from '../api/queryKeys'
import {
  useNotifications,
  useUnreadCount,
  useMarkNotificationRead,
  useMarkNotificationsRead,
  useDismissNotifications,
} from '../api'
import {
  isUcatGenerationNotificationType,
  parseUcatGenerationNotificationMetadata,
  resolveGenerationNotificationProgress,
} from '../lib/ucat-generation-notification'
import {
  useDismissUcatGenerationRun,
  useUcatGenerationRuns,
} from '@/features/ucat/questions/hooks/useUcatQuestions'
import { openUcatGenerationReview } from '@/features/ucat/questions/lib/ucat-generation-review-events'
import { tutorBtnIconOutline } from '@/shared/lib/tutor-visual'
import type { Notification } from '../types'

type OptimisticGeneration = {
  totalStems: number
  error: string | null
  runId: string | null
  readAt: string | null
}

function buildOptimisticNotification(optimistic: OptimisticGeneration): Notification {
  const failed = optimistic.error != null
  return {
    id: `optimistic-ucat-generation:${optimistic.runId ?? 'pending'}`,
    staff_id: null,
    notification_type: failed ? 'ucat.ai_generation.failed' : 'ucat.ai_generation.running',
    app_scope: 'staff_web',
    title: failed ? 'AI generation failed' : 'AI generation in progress',
    body: optimistic.error ?? 'Starting generation…',
    action_url: null,
    activity_event_id: null,
    dismissed_at: null,
    expires_at: null,
    metadata: {
      generationRunId: optimistic.runId ?? 'pending',
      status: failed ? 'failed' : 'running',
      requestedStemCount: optimistic.totalStems,
      processedStemCount: 0,
      progressMessage: optimistic.error ?? 'Starting generation…',
      message: optimistic.error ?? undefined,
    },
    priority: 'normal',
    read_at: optimistic.readAt,
    resolved_at: null,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
}

export function NotificationsTray() {
  const [isOpen, setIsOpen] = useState(false)
  const [optimistic, setOptimistic] = useState<OptimisticGeneration | null>(null)
  const attemptedHandoff = useRef<OptimisticGeneration | null>(null)
  const queryClient = useQueryClient()
  const readRunningGenerationId = optimistic?.readAt && !optimistic.error ? optimistic.runId ?? undefined : undefined
  const { data: notifications = [], isLoading } = useNotifications(Boolean(readRunningGenerationId))
  const { data: unreadCount = 0 } = useUnreadCount(readRunningGenerationId)
  const { mutate: markNotificationRead, mutateAsync: persistHandoffRead } = useMarkNotificationRead()
  const markAllReadMutation = useMarkNotificationsRead()
  const dismissMutation = useDismissNotifications()
  const dismissRunMutation = useDismissUcatGenerationRun()

  const hasRunningGenerationNotification = notifications.some(
    (notification) => notification.notification_type === 'ucat.ai_generation.running',
  )
  const runsQuery = useUcatGenerationRuns(
    hasRunningGenerationNotification || optimistic != null || isOpen,
  )
  const runs = runsQuery.data
  const runsById = useMemo(() => {
    const map = new Map<string, NonNullable<typeof runs>[number]>()
    for (const run of runs ?? []) {
      map.set(run.id, run)
    }
    return map
  }, [runs])

  useEffect(() => {
    const starting = (event: Event) => {
      const detail = (event as CustomEvent<{ totalStems?: number }>).detail
      setOptimistic({ totalStems: detail?.totalStems ?? 0, error: null, runId: null, readAt: null })
    }
    const started = (event: Event) => {
      const detail = (event as CustomEvent<{ runId?: string }>).detail
      setOptimistic((current) => (current
        ? { ...current, runId: detail?.runId ?? null }
        : null))
    }
    const failed = (event: Event) => {
      const detail = (event as CustomEvent<{ message?: string }>).detail
      setOptimistic((current) => ({
        totalStems: current?.totalStems ?? 0,
        error: detail?.message ?? 'Unable to start generation',
        runId: null,
        readAt: null,
      }))
    }
    window.addEventListener('ucat-generation-starting', starting)
    window.addEventListener('ucat-generation-started', started)
    window.addEventListener('ucat-generation-start-failed', failed)
    return () => {
      window.removeEventListener('ucat-generation-starting', starting)
      window.removeEventListener('ucat-generation-started', started)
      window.removeEventListener('ucat-generation-start-failed', failed)
    }
  }, [])

  const matching = useMemo(() => {
    // A read notice needs its run ID before it can hand its acknowledgement to a persisted row.
    if (!optimistic || optimistic.error || (optimistic.readAt && !optimistic.runId)) return
    return notifications.find((notification) => {
      if (!isUcatGenerationNotificationType(notification.notification_type)) return false
      const metadata = parseUcatGenerationNotificationMetadata(notification.metadata)
      if (optimistic.runId) return metadata?.generationRunId === optimistic.runId
      return notification.notification_type === 'ucat.ai_generation.running'
    })
  }, [notifications, optimistic])

  useEffect(() => {
    if (!optimistic || !matching || attemptedHandoff.current === optimistic) return

    const finishHandoff = () => {
      if (readRunningGenerationId) {
        // Avoid briefly showing the unfiltered count cached before the handoff.
        queryClient.removeQueries({ queryKey: notificationsKeys.unreadCount(), exact: true, type: 'inactive' })
      }
      setOptimistic((current) => current === optimistic ? null : current)
    }

    if (readRunningGenerationId && matching.id && matching.notification_type === 'ucat.ai_generation.running' && !matching.read_at) {
      attemptedHandoff.current = optimistic
      // Use this request's promise so a read on another row cannot replace its cleanup.
      void persistHandoffRead({ notificationId: matching.id, runningGenerationId: readRunningGenerationId })
        .then(finishHandoff, finishHandoff)
      return
    }

    finishHandoff()
  }, [matching, optimistic, persistHandoffRead, queryClient, readRunningGenerationId])

  const displayNotifications = useMemo(() => {
    if (!optimistic) return notifications
    if (!matching) return [buildOptimisticNotification(optimistic), ...notifications]
    if (!readRunningGenerationId || matching.notification_type !== 'ucat.ai_generation.running' || matching.read_at) {
      return notifications
    }
    return notifications.map((notification) =>
      notification === matching ? { ...notification, read_at: optimistic.readAt } : notification
    )
  }, [matching, notifications, optimistic, readRunningGenerationId])

  const effectiveUnreadCount = unreadCount + (optimistic && !matching && !optimistic.error && !optimistic.readAt ? 1 : 0)

  const markLocalGenerationRead = () => {
    const readAt = new Date().toISOString()
    setOptimistic((current) => current && !current.readAt ? { ...current, readAt } : current)
  }

  const handleDismiss = (notification: Notification) => {
    const notificationId = notification.id
    if (!notificationId) return

    if (notificationId.startsWith('optimistic-ucat-generation:')) {
      setOptimistic(null)
      return
    }

    dismissMutation.mutate([notificationId])

    const metadata = parseUcatGenerationNotificationMetadata(notification.metadata)
    if (metadata?.generationRunId) {
      dismissRunMutation.mutate(metadata.generationRunId)
    }
  }

  const handleMarkRead = (notification: Notification) => {
    if (notification.read_at || !notification.id) return
    if (notification.id.startsWith('optimistic-ucat-generation:')) {
      markLocalGenerationRead()
      return
    }
    const runningGenerationId = notification.notification_type === 'ucat.ai_generation.running'
      ? parseUcatGenerationNotificationMetadata(notification.metadata)?.generationRunId
      : undefined
    markNotificationRead({ notificationId: notification.id, runningGenerationId })
  }

  return (
    <NotificationTray
      open={isOpen}
      onOpenChange={setIsOpen}
      unreadCount={effectiveUnreadCount}
      isLoading={isLoading && displayNotifications.length === 0}
      isEmpty={displayNotifications.length === 0}
      isMarkingAllRead={markAllReadMutation.isPending}
      onMarkAllRead={() => markAllReadMutation.mutate({ markAllRead: true })}
      triggerClassName={tutorBtnIconOutline}
    >
      {displayNotifications.map((notification: Notification) => {
        const metadata = parseUcatGenerationNotificationMetadata(notification.metadata)
        const run = metadata?.generationRunId
          ? runsById.get(metadata.generationRunId) ?? null
          : null
        const generationProgress = resolveGenerationNotificationProgress({
          notificationType: notification.notification_type,
          metadata: notification.metadata,
          body: notification.body,
          run,
        })

        return (
          <NotificationItem
            key={notification.id}
            notification={notification}
            generationProgress={generationProgress}
            onDismiss={() => handleDismiss(notification)}
            onMarkRead={notification.id ? () => handleMarkRead(notification) : undefined}
            onOpen={() => {
              if (!notification.id?.startsWith('optimistic-ucat-generation:')) {
                handleMarkRead(notification)
              }
              const metadata = parseUcatGenerationNotificationMetadata(notification.metadata)
              const isCompletedGeneration = notification.notification_type === 'ucat.ai_generation.completed'
                || metadata?.status === 'completed'
              if (isCompletedGeneration && metadata?.generationRunId) {
                openUcatGenerationReview(metadata.generationRunId, metadata.generatedStemIds)
              }
              if (notification.action_url) {
                setIsOpen(false)
              }
            }}
          />
        )
      })}
    </NotificationTray>
  );
}
