export type LiveSessionResourceKind =
  | 'learning-module'
  | 'question'
  | 'stem'
  | 'set'
  | 'mock'
  | 'skill-trainer'

export type LiveSessionResource = {
  kind: LiveSessionResourceKind
  resourceId: string
}

export type LiveSessionAttachment =
  | { kind: 'resource'; resource: LiveSessionResource }
  | { kind: 'lesson'; resources: readonly LiveSessionResource[] }

export type LiveSessionBlock = LiveSessionResource & { id: string }

export function createLiveSessionSequence(
  attachments: readonly LiveSessionAttachment[],
  createBlockId: () => string,
): LiveSessionBlock[] {
  return attachments.flatMap((attachment) => {
    const resources = attachment.kind === 'lesson' ? attachment.resources : [attachment.resource]
    return resources.map(({ kind, resourceId }) => ({ id: createBlockId(), kind, resourceId }))
  })
}
