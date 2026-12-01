import { Pressable, StyleSheet, Text, View } from 'react-native';

import { withHaptic } from './calendar-haptics';
import type { CalendarTheme } from './calendar-theme';

export type CalendarFilterRow = { id: string; label: string; color: string; detail?: string | null };
export type CalendarFilterGroup = { id: string; title: string; rows: CalendarFilterRow[] };

export function CalendarFilterList({ theme, groups, hidden, toggle }: {
  theme: CalendarTheme;
  groups: CalendarFilterGroup[];
  hidden: ReadonlySet<string>;
  toggle: (id: string) => void;
}) {
  return (
    <>
      {groups.map((group) => (
        <View key={group.id} style={{ gap: 6 }}>
          <Text accessibilityRole="header" style={{ color: theme.textSecondary, fontWeight: '600', paddingHorizontal: 10 }}>
            {group.title}
          </Text>
          <View style={{ borderRadius: 16, overflow: 'hidden', backgroundColor: theme.backgroundElement }}>
            {group.rows.map((row, index) => {
              const checked = !hidden.has(row.id);
              return (
                <Pressable
                  key={row.id}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked }}
                  accessibilityLabel={row.detail ? `${row.label}, ${row.detail}` : row.label}
                  onPress={withHaptic(() => toggle(row.id))}
                  style={[
                    styles.row,
                    { borderColor: theme.border, borderTopWidth: index ? StyleSheet.hairlineWidth : 0 },
                  ]}>
                  <View style={[styles.checkbox, {
                    borderColor: row.color,
                    backgroundColor: checked ? row.color : 'transparent',
                  }]}>
                    {checked ? <Text style={[styles.checkmark, { color: theme.backgroundElement }]}>✓</Text> : null}
                  </View>
                  <View style={{ flex: 1, gap: 3 }}>
                    <Text style={{ color: theme.text, fontSize: 16, fontWeight: '500' }}>{row.label}</Text>
                    {row.detail ? <Text style={{ color: theme.textSecondary, fontSize: 13 }}>{row.detail}</Text> : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 50, paddingVertical: 8, paddingHorizontal: 12 },
  checkbox: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  checkmark: { fontSize: 13, fontWeight: '800', lineHeight: 16 },
});
