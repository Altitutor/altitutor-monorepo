import { router } from 'expo-router';
import { Alert, Linking } from 'react-native';

import { notificationDestination } from '@/features/notifications/destination';
import { studentWebUrl } from '@/lib/student-web';

export async function openNotificationDestination(
  input: Parameters<typeof notificationDestination>[0],
  notificationKey: string,
) {
  const target = notificationDestination(input);
  if (!target) return;
  if (target.name === 'interview') {
    try {
      await Linking.openURL(studentWebUrl(target.path));
    } catch {
      Alert.alert('Unable to open interview', 'Please try again.');
    }
    return;
  }
  if (target.name === 'inbox') {
    router.navigate('/notifications');
    return;
  }
  if (router.canDismiss()) router.dismissAll();
  switch (target.name) {
    case 'calendar':
      router.navigate({ pathname: '/(tabs)/classes', params: { sessionId: target.sessionId, date: target.date, cancelled: target.cancelled ? 'true' : undefined, notificationKey } });
      break;
    case 'billing':
      router.navigate('/(tabs)/billing');
      break;
    case 'resources':
      router.navigate('/(tabs)/resources');
      break;
    case 'flashcards':
      router.navigate('/(tabs)/flashcards');
      break;
    case 'profile':
      router.navigate('/settings/profile');
      break;
  }
}
