import { MenuView, type MenuComponentRef } from '@expo/ui/community/menu';
import { useRef } from 'react';
import { Platform, Text, View } from 'react-native';

import { useTheme } from '@/hooks/use-theme';

export type DropdownOption = { id: string; title: string };
export type SettingsDropdownProps = {
  label: string;
  value: string;
  valueLabel: string;
  options: (DropdownOption | { title: string; options: DropdownOption[] })[];
  disabled?: boolean;
  onSelect: (value: string) => void;
};

export function SettingsDropdown({ label, value, valueLabel, options, disabled, onSelect }: SettingsDropdownProps) {
  const theme = useTheme();
  const menu = useRef<MenuComponentRef>(null);
  const androidCanActivate = Platform.OS === 'android' && !disabled;
  const trigger = (
    <View accessible accessibilityRole={disabled ? 'text' : 'button'} accessibilityLabel={label}
      accessibilityValue={{ text: valueLabel }} accessibilityState={{ disabled }}
      accessibilityActions={androidCanActivate ? [{ name: 'activate' }] : undefined}
      onAccessibilityAction={androidCanActivate ? ({ nativeEvent }) => {
        if (nativeEvent.actionName === 'activate') menu.current?.show();
      } : undefined}
      style={{ minHeight: 44, maxWidth: 245, flexDirection: 'row', alignItems: 'center', gap: 6, opacity: disabled ? 0.55 : 1 }}>
      <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 15, color: theme.primary }}>{valueLabel}</Text>
      <Text accessible={false} style={{ color: theme.textSecondary }}>⌄</Text>
    </View>
  );
  if (disabled) return trigger;
  const action = (option: DropdownOption) => ({ ...option, state: option.id === value ? 'on' as const : undefined });
  return (
    <MenuView
      ref={menu}
      actions={options.map((option) => 'options' in option
        ? { title: option.title, subactions: option.options.map(action) }
        : action(option))}
      onPressAction={({ nativeEvent }) => onSelect(nativeEvent.event)}>
      {trigger}
    </MenuView>
  );
}
