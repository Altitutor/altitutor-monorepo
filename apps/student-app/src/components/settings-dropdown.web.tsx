import { useTheme } from '@/hooks/use-theme';

import type { SettingsDropdownProps } from './settings-dropdown';

export function SettingsDropdown({ label, value, options, disabled, onSelect }: SettingsDropdownProps) {
  const theme = useTheme();
  return (
    <select aria-label={label} value={value} disabled={disabled} onChange={(event) => onSelect(event.target.value)}
      style={{ minHeight: 44, maxWidth: 245, border: 0, background: 'transparent', color: theme.primary, fontSize: 15 }}>
      {options.map((option) => 'options' in option ? (
        <optgroup key={option.title} label={option.title}>
          {option.options.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </optgroup>
      ) : <option key={option.id} value={option.id}>{option.title}</option>)}
    </select>
  );
}
