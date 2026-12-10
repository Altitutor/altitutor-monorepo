import { agentAttendanceWrites } from './attendance-tools';
import { agentFilesWrites } from './files-tools';

import { agentProfileRosterWrites } from './profile-roster-tools';

export const agentOperationalWrites = { ...agentFilesWrites, ...agentAttendanceWrites, ...agentProfileRosterWrites } as const;
