import { z } from 'zod';

export const agentWriteKinds = ['task', 'issue', 'project', 'document', 'note', 'folder', 'template'] as const;
export const agentFilesKinds = ['database', 'workbook'] as const;
export const agentOperationalKinds = [
  ...agentWriteKinds, ...agentFilesKinds, 'student', 'parent', 'staff', 'class', 'session',
] as const;
export type AgentWriteKind = typeof agentOperationalKinds[number];
const namedActions = {
  enrol_admin_student: { verb: 'Enrol', noun: 'Student in Class' },
  unenrol_admin_student: { verb: 'Unenrol', noun: 'Student from Class' },
  log_admin_student_absence: { verb: 'Log', noun: 'Student absence' },
  link_admin_parent: { verb: 'Link', noun: 'Parent and Student' },
  unlink_admin_parent: { verb: 'Unlink', noun: 'Parent and Student' },
  add_admin_class_staff: { verb: 'Add', noun: 'Staff to Class' },
  remove_admin_class_staff: { verb: 'Remove', noun: 'Staff from Class' },
  add_admin_session_student: { verb: 'Add', noun: 'Student to Session' },
  remove_admin_session_student: { verb: 'Remove', noun: 'Student from Session' },
  add_admin_session_staff: { verb: 'Add', noun: 'Staff to Session' },
  remove_admin_session_staff: { verb: 'Remove', noun: 'Staff from Session' },
  log_admin_staff_absence: { verb: 'Log', noun: 'Staff absence' },
} as const;

export const agentWriteNames = [
  ...agentOperationalKinds.flatMap((kind) => [`create_admin_${kind}`, `change_admin_${kind}`] as const),
  ...Object.keys(namedActions) as (keyof typeof namedActions)[],
];
export const agentWriteName = z.enum(agentWriteNames);
export type AgentWriteName = z.infer<typeof agentWriteName>;

export function describeWriteTool(tool: AgentWriteName) {
  if (tool in namedActions) return {
    ...namedActions[tool as keyof typeof namedActions], create: false, kind: null, entityType: null,
  };
  const kind = tool.split('_')[2] as AgentWriteKind;
  return {
    verb: tool.startsWith('create_') ? 'Create' as const : 'Update' as const,
    create: tool.startsWith('create_'),
    kind,
    entityType: kind === 'document' ? 'note' : kind,
    noun: kind === 'template' ? 'rich-text template' : kind,
  };
}
