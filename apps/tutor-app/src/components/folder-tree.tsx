import { Image } from 'expo-image';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { Easing, FadeIn, FadeOut, LinearTransition, ReduceMotion, useAnimatedStyle, withTiming } from 'react-native-reanimated';

import { useTheme } from '@/hooks/use-theme';
import { haptic } from '@/lib/haptics';

export type FolderNode = {
  key: string;
  title: string;
  code?: string;
  count?: number;
  icon?: 'folder' | 'doc.text';
  children?: FolderNode[];
  onOpen?: () => void;
  onToggle?: () => void;
};

const easeOut = Easing.bezier(0.23, 1, 0.32, 1);
const folderLayout = LinearTransition.duration(180).easing(easeOut).reduceMotion(ReduceMotion.System);
const folderEnter = FadeIn.duration(160).reduceMotion(ReduceMotion.System);
const folderExit = FadeOut.duration(100).reduceMotion(ReduceMotion.System);

function trackAncestors(nodes: FolderNode[], key: string, expanded: Set<string>): boolean {
  for (const node of nodes) {
    if (node.key === key) return true;
    if (node.children && trackAncestors(node.children, key, expanded)) {
      expanded.add(node.key);
      return true;
    }
  }
  return false;
}

export function FolderTree({ nodes, selectedKey, expandRoot = false, plain = true }: {
  nodes: FolderNode[];
  selectedKey?: string;
  expandRoot?: boolean;
  plain?: boolean;
}) {
  const theme = useTheme();
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const defaultOpen = useMemo(() => {
    const keys = new Set(expandRoot ? nodes.map((node) => node.key) : []);
    if (selectedKey) trackAncestors(nodes, selectedKey, keys);
    return keys;
  }, [expandRoot, nodes, selectedKey]);

  function renderNode(node: FolderNode, depth: number) {
    const open = expanded[node.key] ?? defaultOpen.has(node.key);
    function toggle() {
      setExpanded((previous) => ({
        ...previous,
        [node.key]: !(previous[node.key] ?? defaultOpen.has(node.key)),
      }));
      node.onToggle?.();
    }
    return (
      <Animated.View key={node.key} layout={folderLayout}>
        <FolderRow node={node} depth={depth} selected={node.key === selectedKey} open={open} onToggle={toggle} />
        {open && node.children?.length ? (
          <Animated.View entering={folderEnter} exiting={folderExit}>
            {node.children.map((child) => renderNode(child, depth + 1))}
          </Animated.View>
        ) : null}
      </Animated.View>
    );
  }

  if (!nodes.length) return null;
  return (
    <View style={plain ? undefined : [styles.tree, { backgroundColor: theme.backgroundElement }]}>
      {nodes.map((node) => renderNode(node, 0))}
    </View>
  );
}

function FolderRow({ node, depth, selected, open, onToggle }: {
  node: FolderNode;
  depth: number;
  selected: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  const theme = useTheme();
  const expandable = Boolean(node.children?.length);
  const folderOnly = expandable && !node.onOpen;
  const label = [node.code, node.title].filter(Boolean).join(' ');
  const angle = useAnimatedStyle(() => ({
    transform: [{ rotate: withTiming(open ? '90deg' : '0deg', { duration: 160, easing: easeOut, reduceMotion: ReduceMotion.System }) }],
  }), [open]);
  const selection = (pressed: boolean) => pressed || selected ? theme.backgroundSelected : 'transparent';

  return (
    <View style={[styles.row, { paddingLeft: 8 + Math.min(depth, 8) * 18, borderBottomColor: theme.border, backgroundColor: selection(false) }]}>
      {expandable ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${open ? 'Collapse' : 'Expand'} ${label}`}
          accessibilityState={{ expanded: open }}
          onPressIn={() => haptic()}
          onPress={onToggle}
          style={({ pressed }) => [styles.disclosure, { backgroundColor: selection(pressed) }]}>
          <Animated.View style={angle}>
            {process.env.EXPO_OS === 'ios' ? (
              <Image source="sf:chevron.right" tintColor={theme.textSecondary} style={{ width: 12, height: 16 }} />
            ) : <Text style={{ color: theme.textSecondary, fontSize: 18 }}>›</Text>}
          </Animated.View>
        </Pressable>
      ) : <View style={styles.disclosure} />}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={folderOnly ? { expanded: open, selected } : { selected }}
        onPressIn={() => haptic()}
        onPress={node.onOpen ?? onToggle}
        style={({ pressed }) => [styles.content, { backgroundColor: selection(pressed) }]}>
        {node.icon && process.env.EXPO_OS === 'ios' ? (
          <Image source={`sf:${node.icon}`} tintColor={theme.primary} style={{ width: 20, height: 20 }} accessible={false} />
        ) : null}
        <Text style={[styles.title, { color: theme.text }]}>
          {node.code ? <Text style={{ color: theme.accent, fontWeight: '600' }}>{node.code}{node.title ? ' ' : ''}</Text> : null}
          {node.title}
        </Text>
        {node.count ? (
          <Text style={[styles.count, { color: theme.textSecondary }]}>{node.count}</Text>
        ) : null}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  tree: { borderRadius: 16, borderCurve: 'continuous', overflow: 'hidden' },
  row: { alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth, flexDirection: 'row', minHeight: 52, paddingRight: 14 },
  disclosure: { alignItems: 'center', justifyContent: 'center', width: 32, height: 44 },
  content: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: 10, minHeight: 44, paddingVertical: 10 },
  title: { flex: 1, fontSize: 16, fontWeight: '500' },
  count: { fontSize: 15, fontVariant: ['tabular-nums'] },
});
