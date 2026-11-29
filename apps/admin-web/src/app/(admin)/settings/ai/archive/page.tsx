import { permanentRedirect } from 'next/navigation';

export default function LegacyAgentSettingsPage() {
  permanentRedirect('/settings/agent/archive');
}
