import { SegmentedControl } from '@expo/ui/community/segmented-control';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Switch, Text, TextInput, View, type TextStyle } from 'react-native';

import { NativeAction } from '@/components/native-action';
import { Card, ErrorBlock, KeyValueRow, Label, SectionTitle, TutorScreen, Value } from '@/components/tutor-ui';
import { useTheme } from '@/hooks/use-theme';
import { haptic } from '@/lib/haptics';
import { tutorWebJson } from '@/lib/tutor-web';
import { useAuth } from '@/providers/auth-provider';
import { useThemePreference } from '@/providers/theme-preference-provider';

import { ProfileAccount } from './profile-account';
import { ProfilePicture } from './profile-picture';

const tabs = ['Details', 'Public profile', 'Availability', 'Account'] as const;

const availability = [
  ['availability_monday', 'Monday'],
  ['availability_tuesday', 'Tuesday'],
  ['availability_wednesday', 'Wednesday'],
  ['availability_thursday', 'Thursday'],
  ['availability_friday', 'Friday'],
  ['availability_saturday_am', 'Saturday morning'],
  ['availability_saturday_pm', 'Saturday afternoon'],
  ['availability_sunday_am', 'Sunday morning'],
  ['availability_sunday_pm', 'Sunday afternoon'],
] as const;
type AvailabilityField = typeof availability[number][0];
type ProfileDraft = Partial<Record<AvailabilityField, boolean> & {
  phone_number: string;
  birthday: string;
  profile_bio: string;
}>;

export default function ProfileScreen() {
  const { profile, session } = useAuth();
  const theme = useTheme();
  const { resolvedScheme } = useThemePreference();
  const [selectedTab, setSelectedTab] = useState(0);
  const tab = tabs[selectedTab];
  const queries = useQueryClient();
  const [draft, setDraft] = useState<ProfileDraft>({});
  const [saved, setSaved] = useState(false);
  const update = useMutation({
    mutationFn: (values: ProfileDraft) => {
      const birthday = values.birthday?.trim();
      if (birthday && (!/^\d{4}-\d{2}-\d{2}$/.test(birthday)
        || new Date(`${birthday}T00:00:00Z`).toJSON()?.slice(0, 10) !== birthday)) {
        throw new Error('Enter a valid date of birth in YYYY-MM-DD format.');
      }
      return tutorWebJson('/api/profile', 'PATCH', { ...values, birthday }, session?.user.id);
    },
    onSuccess: async () => {
      await queries.invalidateQueries({ queryKey: ['tutor-profile', session?.user.id] });
      setDraft({});
      setSaved(true);
    },
  });
  const inputStyle: TextStyle = {
    minHeight: 46, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16,
    backgroundColor: theme.background, color: theme.text,
  };
  const disabled = !Object.keys(draft).length || update.isPending;
  const updateField = <Key extends keyof ProfileDraft>(key: Key, value: ProfileDraft[Key]) => {
    setSaved(false);
    setDraft((previous) => ({ ...previous, [key]: value }));
  };

  return (
    <TutorScreen title="My profile" largeTitle={false}>
      <SegmentedControl values={[...tabs]} selectedIndex={selectedTab} appearance={resolvedScheme}
        onChange={({ nativeEvent }) => {
          haptic();
          setSelectedTab(nativeEvent.selectedSegmentIndex);
        }} />
      {tab === 'Details' ? (
        <>
          <SectionTitle>Personal information</SectionTitle>
          <Card>
            <KeyValueRow label="Name"><Value>{[profile?.first_name, profile?.last_name].filter(Boolean).join(' ')}</Value></KeyValueRow>
            <KeyValueRow label="Email"><Value>{profile?.email ?? session?.user.email}</Value></KeyValueRow>
            <Label>Phone number</Label>
            <TextInput accessibilityLabel="Phone number" autoComplete="tel" keyboardType="phone-pad"
              editable={!update.isPending} value={draft.phone_number ?? profile?.phone ?? ''}
              onChangeText={(value) => updateField('phone_number', value)} style={inputStyle} />
            <Label>Date of birth</Label>
            <TextInput accessibilityLabel="Date of birth" autoComplete="birthdate-full" placeholder="YYYY-MM-DD"
              placeholderTextColor={theme.textSecondary} inputMode="numeric" maxLength={10}
              editable={!update.isPending} value={draft.birthday ?? profile?.birthday ?? ''}
              onChangeText={(value) => {
                const digits = value.replace(/[^0-9]/g, '').slice(0, 8);
                updateField('birthday', [digits.slice(0, 4), digits.slice(4, 6), digits.slice(6)].filter(Boolean).join('-'));
              }} style={inputStyle} />
          </Card>
        </>
      ) : null}
      {tab === 'Public profile' ? (
        <>
          <ProfilePicture />
          <SectionTitle>Profile bio</SectionTitle>
          <Card>
            <TextInput accessibilityLabel="Profile bio" editable={!update.isPending} multiline maxLength={1200}
              value={draft.profile_bio ?? profile?.profile_bio ?? ''}
              onChangeText={(value) => updateField('profile_bio', value)}
              style={[inputStyle, { minHeight: 100, textAlignVertical: 'top' }]} />
          </Card>
        </>
      ) : null}
      {tab === 'Availability' ? (
        <>
          <SectionTitle>Teaching availability</SectionTitle>
          <Card divided>
            {availability.map(([key, label]) => (
              <View key={key} style={{ minHeight: 50, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <Text style={{ color: theme.text, flex: 1, fontSize: 16 }}>{label}</Text>
                <Switch accessibilityLabel={label} disabled={update.isPending}
                  value={draft[key] ?? Boolean(profile?.[key])}
                  onValueChange={(value) => updateField(key, value)} />
              </View>
            ))}
          </Card>
        </>
      ) : null}
      {tab === 'Account' ? <ProfileAccount inputStyle={inputStyle} /> : (
        <>
          {update.error ? <ErrorBlock message={update.error.message} /> : null}
          {saved ? <Text accessibilityLiveRegion="polite" style={{ color: theme.success }}>Profile saved.</Text> : null}
          <NativeAction label={update.isPending ? 'Saving…' : 'Save profile'} block color={theme.primary}
            disabled={disabled} onPress={() => update.mutate(draft)} />
        </>
      )}
    </TutorScreen>
  );
}
