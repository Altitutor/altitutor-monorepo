import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Keyboard, Text, TextInput, View } from 'react-native';

import { NativeAction } from '@/components/native-action';
import { SettingsDropdown } from '@/components/settings-dropdown';
import { Card, ErrorBlock, LoadingBlock, SectionTitle, StudentScreen } from '@/components/student-ui';
import { flashcardApi, type FlashcardPresetPreference, type FlashcardStudyPreferences } from '@/features/flashcards/flashcard-api';
import { flashcardKeys } from '@/features/flashcards/flashcard-hooks';
import { parseDailyStudySettings, parseDesiredRetention, type DailyStudySettingsDraft } from '@/features/flashcards/flashcard-settings-model';
import { studyTimezoneLabel, studyTimezoneOptions } from '@/features/flashcards/study-timezones';
import { SessionSheetHeader } from '@/features/sessions/session-sheet-header';
import { useTheme } from '@/hooks/use-theme';
import { useAuth } from '@/providers/auth-provider';

type Settings = { preferences: FlashcardStudyPreferences; presets: FlashcardPresetPreference[] };

function dailyDraft(preferences: FlashcardStudyPreferences): DailyStudySettingsDraft {
  return {
    newLimit: String(preferences.new_cards_per_study_day),
    reviewLimit: String(preferences.review_cards_per_study_day),
    timezone: preferences.pending_timezone ?? preferences.timezone,
  };
}

function SettingInput({ label, value, onChangeText, editable, inputMode, hint }: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  editable: boolean;
  inputMode: 'numeric' | 'decimal';
  hint?: string;
}) {
  const theme = useTheme();
  return (
    <View style={{ gap: 4 }}>
      <Text style={{ color: theme.text, fontSize: 16, fontWeight: '600' }}>{label}</Text>
      {hint ? <Text style={{ color: theme.textSecondary, lineHeight: 20 }}>{hint}</Text> : null}
      <TextInput
        accessibilityLabel={label}
        editable={editable}
        value={value}
        onChangeText={onChangeText}
        inputMode={inputMode}
        autoCapitalize="none"
        autoCorrect={false}
        style={{ color: theme.text, backgroundColor: theme.background, borderWidth: 1, borderColor: theme.border, borderRadius: 10, borderCurve: 'continuous', minHeight: 44, paddingHorizontal: 12, fontVariant: ['tabular-nums'] }}
      />
    </View>
  );
}

function SettingsForm({ settings, onUpdate }: { settings: Settings; onUpdate: (update: (current: Settings) => Settings) => void }) {
  const theme = useTheme();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Partial<DailyStudySettingsDraft>>({});
  const [retentionEdits, setRetentionEdits] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const savedDaily = dailyDraft(settings.preferences);
  const visibleDaily = { ...savedDaily, ...draft };
  const savedRetention = (preset: FlashcardPresetPreference) => preset.desiredRetention ?? preset.defaultRetention;
  const studyChanged = visibleDaily.newLimit !== savedDaily.newLimit || visibleDaily.reviewLimit !== savedDaily.reviewLimit || visibleDaily.timezone !== savedDaily.timezone;
  const changedPresets = settings.presets.filter((preset) => {
    const value = retentionEdits[preset.id];
    return value !== undefined && parseDesiredRetention(value) !== savedRetention(preset);
  });
  const dirty = studyChanged || changedPresets.length > 0;
  const deviceTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  function cancel() {
    Keyboard.dismiss();
    setDraft({});
    setRetentionEdits({});
    setError(null);
  }

  async function save() {
    if (!dirty || saving) return;
    const preferences = parseDailyStudySettings(visibleDaily);
    if (studyChanged && !preferences) {
      setError('Enter whole numbers from 0 to 9999 and a valid study-day timezone.');
      return;
    }
    const retentions: { id: string; value: number }[] = [];
    for (const preset of changedPresets) {
      const value = parseDesiredRetention(retentionEdits[preset.id]);
      if (value === null) {
        setError('Desired retention must be from 0.80 to 0.95.');
        return;
      }
      retentions.push({ id: preset.id, value });
    }

    Keyboard.dismiss();
    setSaving(true);
    setError(null);
    const requests = retentions.map(async ({ id, value }) => {
      await flashcardApi.savePreset(id, value);
      onUpdate((current) => ({
        ...current,
        presets: current.presets.map((preset) => preset.id === id ? { ...preset, desiredRetention: value } : preset),
      }));
      setRetentionEdits((current) => {
        const next = { ...current };
        delete next[id];
        return next;
      });
    });
    if (studyChanged && preferences) {
      requests.push(flashcardApi.savePreferences(preferences).then((saved) => {
        onUpdate((current) => ({ ...current, preferences: saved }));
        setDraft({});
      }));
    }
    const results = await Promise.allSettled(requests);
    if (results.some((result) => result.status === 'rejected')) {
      setError('Some settings could not be saved. Try saving the remaining changes again.');
    }
    if (results.some((result) => result.status === 'fulfilled')) {
      void queryClient.invalidateQueries({ queryKey: flashcardKeys.all });
    }
    setSaving(false);
  }

  return (
    <>
      <SectionTitle>Daily study</SectionTitle>
      <Card>
        <Text style={{ color: theme.textSecondary, lineHeight: 20 }}>Allowances apply across all subjects and reset at 4 am in your study timezone.</Text>
        <SettingInput label="New cards per study day" value={visibleDaily.newLimit} editable={!saving} inputMode="numeric"
          onChangeText={(newLimit) => setDraft((current) => ({ ...current, newLimit }))} />
        <SettingInput label="Review cards per study day" value={visibleDaily.reviewLimit} editable={!saving} inputMode="numeric"
          hint="Learning repetitions do not use this allowance. Enter 9999 for an effectively unlimited allowance."
          onChangeText={(reviewLimit) => setDraft((current) => ({ ...current, reviewLimit }))} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: 12 }}>
          <Text style={{ color: theme.text, fontSize: 16, fontWeight: '600' }}>Study-day time zone</Text>
          <SettingsDropdown label="Study-day time zone" value={visibleDaily.timezone} valueLabel={studyTimezoneLabel(visibleDaily.timezone)}
            options={studyTimezoneOptions(savedDaily.timezone, deviceTimezone)} disabled={saving}
            onSelect={(timezone) => setDraft((current) => ({ ...current, timezone }))} />
        </View>
        <Text style={{ color: theme.textSecondary, lineHeight: 20 }}>
          {settings.preferences.pending_timezone
            ? `Pending for the next study day: ${studyTimezoneLabel(settings.preferences.pending_timezone)}`
            : 'Time zone changes take effect at the next study-day boundary.'}
        </Text>
      </Card>
      <SectionTitle>Desired retention</SectionTitle>
      <Card>
        <Text style={{ color: theme.textSecondary, lineHeight: 20 }}>Set each preset’s target from 0.80 to 0.95. Higher targets schedule more reviews.</Text>
        {settings.presets.length === 0 ? <Text style={{ color: theme.textSecondary }}>No flashcard presets are assigned yet.</Text> : null}
        {settings.presets.map((preset) => (
          <SettingInput key={preset.id} label={preset.name} value={retentionEdits[preset.id] ?? String(savedRetention(preset))} editable={!saving} inputMode="decimal"
            hint={preset.optimizedAt ? `FSRS parameters optimised ${new Date(preset.optimizedAt).toLocaleDateString('en-AU')}.` : 'Uses the preset’s current FSRS parameters.'}
            onChangeText={(value) => setRetentionEdits((current) => ({ ...current, [preset.id]: value }))} />
        ))}
      </Card>
      {error ? <Text selectable accessibilityRole="alert" style={{ color: theme.danger }}>{error}</Text> : null}
      {dirty || saving ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <View style={{ flex: 1, minWidth: 100 }}><NativeAction label="Cancel" secondary block disabled={saving} onPress={cancel} /></View>
          <View style={{ flex: 1, minWidth: 132 }}><NativeAction label={saving ? 'Saving…' : 'Save changes'} block disabled={saving} onPress={() => void save()} /></View>
        </View>
      ) : null}
    </>
  );
}

export default function FlashcardSettingsScreen() {
  const { session } = useAuth();
  const queryClient = useQueryClient();
  const queryKey = [...flashcardKeys.all, 'settings', session?.user.id];
  const settings = useQuery({
    queryKey,
    queryFn: async () => {
      const [preferences, presets] = await Promise.all([flashcardApi.preferences(), flashcardApi.presets()]);
      return { preferences, presets };
    },
    enabled: Boolean(session),
  });

  return (
    <>
      <SessionSheetHeader title="Flashcard settings" closeLabel="Close flashcard settings" />
      <StudentScreen title="Flashcard settings" largeTitle={false}>
        {settings.isPending ? <LoadingBlock label="Loading flashcard settings…" /> : null}
        {settings.isError && !settings.data ? <ErrorBlock message="Could not load flashcard settings." /> : null}
        {settings.isError && !settings.data ? <NativeAction label="Try again" secondary block onPress={() => void settings.refetch()} /> : null}
        {settings.data ? (
          <SettingsForm key={session?.user.id} settings={settings.data}
            onUpdate={(update) => queryClient.setQueryData<Settings>(queryKey, (current) => current && update(current))} />
        ) : null}
      </StudentScreen>
    </>
  );
}
