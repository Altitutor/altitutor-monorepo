import { useQuery } from '@tanstack/react-query';
import { Image } from 'expo-image';
import { Alert, Linking } from 'react-native';

import { Card, ErrorBlock, SectionTitle, TappableRow } from '@/components/tutor-ui';
import { withHaptic } from '@/lib/haptics';
import { tutorWebJson, tutorWebUrl } from '@/lib/tutor-web';
import { useAuth } from '@/providers/auth-provider';

export function ProfilePicture() {
  const { profile, session } = useAuth();
  const fileId = profile?.profile_image_file_id;
  const userId = session?.user.id;
  const picture = useQuery({
    queryKey: ['tutor-profile-picture', userId, fileId],
    enabled: Boolean(userId && fileId),
    queryFn: () => tutorWebJson<{ url: string | null }>(
      `/api/profile/image?fileId=${encodeURIComponent(fileId ?? '')}`, 'GET', undefined, userId,
    ),
  });

  async function openPhotoSettings() {
    try {
      await Linking.openURL(tutorWebUrl('/settings/profile?tab=public-profile'));
    } catch {
      Alert.alert('Unable to open Tutor web', 'Please try again.');
    }
  }

  return (
    <>
      <SectionTitle>Profile picture</SectionTitle>
      <Card>
        {picture.data?.url ? (
          <Image accessibilityLabel="Your public profile picture" source={picture.data.url} contentFit="cover"
            style={{ alignSelf: 'center', width: 88, height: 88, borderRadius: 44 }} />
        ) : null}
        {picture.error ? <ErrorBlock message={picture.error.message} /> : null}
        <TappableRow title="Manage profile picture on Tutor web" onPress={withHaptic(() => { void openPhotoSettings(); })} />
      </Card>
    </>
  );
}
