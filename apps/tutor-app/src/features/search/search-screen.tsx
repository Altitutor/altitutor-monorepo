import { getTutorSearchPathTopics, searchTutorEntities } from '@altitutor/shared';
import { useQuery } from '@tanstack/react-query';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Keyboard, Linking, Pressable, Text, View } from 'react-native';

import { Card, EmptyBlock, ErrorBlock, LoadingBlock, SectionTitle, TutorScreen } from '@/components/tutor-ui';
import { useResourceSubjects } from '@/features/resources/use-resource-subjects';
import {
  browseHref,
  getEffectiveSearchScopes,
  groupSearchResults,
  searchScopes,
  toggleSearchScope,
  type BrowseCategory,
  type SearchItem,
  type SearchScope,
} from '@/features/search/search-model';
import { useTheme } from '@/hooks/use-theme';
import { withHaptic } from '@/lib/haptics';
import { supabase } from '@/lib/supabase';
import { tutorWebUrl } from '@/lib/tutor-web';
import { useAuth } from '@/providers/auth-provider';

import { SearchField, SearchResultRow } from './search-controls';
import { useDebouncedSearch } from './use-debounced-search';

const placeholder = 'Search or try 12CHEM 2.2';
const browseCategories: BrowseCategory[] = ['subjects', 'files'];

export default function SearchScreen() {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<SearchScope[]>([]);
  const [openError, setOpenError] = useState<string>();
  const { session } = useAuth();
  const { trimmed, debounced, ready } = useDebouncedSearch(search);
  const scopes = getEffectiveSearchScopes(selected, trimmed);
  const entityTypes = scopes.filter((scope) => scope !== 'pages');
  const includePages = scopes.includes('pages');
  const subjects = useResourceSubjects(includePages);
  const shouldSearch = entityTypes.length > 0 && trimmed.length >= 2;
  const query = useQuery({
    queryKey: ['tutor-command-search', session?.user.id, debounced, entityTypes],
    queryFn: async ({ signal }) => {
      const entities = await searchTutorEntities(supabase, debounced, entityTypes);
      const topics = await getTutorSearchPathTopics(supabase, entities, signal);
      return { entities, topics };
    },
    enabled: Boolean(session) && shouldSearch && ready,
    staleTime: 30_000,
  });
  const data = ready ? query.data : undefined;
  const groups = groupSearchResults(scopes, trimmed, data?.entities ?? [], subjects.data, data?.topics);
  const categories = browseCategories.filter((category) => scopes.includes(category) && searchScopes[category].toLowerCase().includes(trimmed.toLowerCase()));
  const pending = (shouldSearch && (!ready || query.isPending)) || (includePages && subjects.isPending);
  const all = Object.keys(searchScopes).length;
  const allSelected = !selected.length || selected.length === all;

  function openItem({ destination, drillsDown }: SearchItem) {
    Keyboard.dismiss();
    setOpenError(undefined);
    if (destination.href) {
      if (drillsDown) router.push(destination.href);
      else router.navigate(destination.href);
      return;
    }
    const webPath = destination.webPath;
    if (!webPath) return;
    void Promise.resolve().then(() => Linking.openURL(tutorWebUrl(webPath))).catch(() => {
      setOpenError('Could not open Tutor Web.');
    });
  }

  return (
    <TutorScreen title="Search">
      <SearchField value={search} onChange={setSearch} placeholder={placeholder} />
      <View accessibilityLabel="Search in" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <ScopeButton label="All" selected={allSelected} onPress={() => setSelected(toggleSearchScope(selected))} />
        {Object.entries(searchScopes).map(([key, label]) => {
          const scope = key as SearchScope;
          return <ScopeButton
            key={scope}
            label={label}
            selected={!allSelected && selected.includes(scope)}
            onPress={() => setSelected((current) => toggleSearchScope(current, scope))}
          />;
        })}
      </View>
      {categories.length ? <Card divided>
        {categories.map((category) => {
          const item: SearchItem = {
            id: category, kind: category === 'subjects' ? 'subject' : 'topic', title: searchScopes[category], drillsDown: true,
            destination: { href: browseHref(category) },
          };
          return <SearchResultRow key={category} item={item} onPress={() => openItem(item)} />;
        })}
      </Card> : null}
      {pending ? <LoadingBlock label="Searching…" /> : null}
      {ready && query.isError ? <ErrorBlock message={query.error instanceof Error ? query.error.message : 'Could not search tutor resources.'} /> : null}
      {includePages && subjects.isError ? <ErrorBlock message={subjects.error.message} /> : null}
      {openError ? <ErrorBlock message={openError} /> : null}
      {groups.length === 0 && categories.length === 0 && !pending && !query.isError ? (
        <EmptyBlock>{trimmed.length >= 2 ? 'No results found.' : 'Enter at least two characters to search resources.'}</EmptyBlock>
      ) : null}
      {groups.map(({ scope, items }) => (
        <View key={scope} style={{ gap: 8 }}>
          <SectionTitle>{searchScopes[scope]}</SectionTitle>
          <Card divided>
            {items.map((item) => <SearchResultRow key={item.id} item={item} onPress={() => openItem(item)} />)}
          </Card>
        </View>
      ))}
    </TutorScreen>
  );
}

function ScopeButton({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Search in ${label}`}
      accessibilityState={{ selected }}
      onPress={withHaptic(onPress)}
      style={({ pressed }) => ({
        minHeight: 44,
        justifyContent: 'center',
        paddingHorizontal: 12,
        borderRadius: 22,
        borderCurve: 'continuous',
        backgroundColor: selected ? theme.backgroundSelected : theme.backgroundElement,
        opacity: pressed ? 0.65 : 1,
      })}
    >
      <Text style={{ color: selected ? theme.primary : theme.textSecondary, fontSize: 14, fontWeight: selected ? '700' : '500' }}>
        {label}
      </Text>
    </Pressable>
  );
}
