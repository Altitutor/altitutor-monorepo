import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

export function haptic() {
  if (Platform.OS !== 'web') void Haptics.selectionAsync();
}

export function withHaptic(action: () => void) {
  return () => {
    haptic();
    action();
  };
}
