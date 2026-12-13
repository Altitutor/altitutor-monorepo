import { entityTypes } from '../config/commandPalette.config';
import { parseSubjectQualifiedSearch } from '@altitutor/shared';
import type { FilterType } from './filtering';

const FILTER_TO_ENTITY_TYPE: Partial<Record<FilterType, keyof typeof entityTypes>> = {
  subject: 'subjects',
  topic: 'topics',
  file: 'files',
  flashcards: 'flashcards',
  class: 'classes',
};

const ALL_ENTITY_SEARCH_TYPES = Object.values(FILTER_TO_ENTITY_TYPE).filter(
  (type): type is keyof typeof entityTypes => type !== undefined,
);

export function getEntitySearchTypes(
  selectedFilters: FilterType[],
  allFilterTypes: FilterType[],
  search = '',
): (keyof typeof entityTypes)[] {
  if (selectedFilters.length >= allFilterTypes.length) return ALL_ENTITY_SEARCH_TYPES;

  return getEffectiveEntityFilters(selectedFilters, search).flatMap((filter) => {
    const type = FILTER_TO_ENTITY_TYPE[filter];
    return type ? [type] : [];
  });
}

export function getEffectiveEntityFilters(
  selectedFilters: FilterType[],
  search: string,
): FilterType[] {
  if (parseSubjectQualifiedSearch(search).mode === 'qualified') {
    return [...new Set<FilterType>([...selectedFilters, 'topic', 'file', 'flashcards'])];
  }
  return selectedFilters.includes('file') ? [...selectedFilters, 'topic'] : selectedFilters;
}

export function shouldRunEntitySearch(
  selectedFilters: FilterType[],
  allFilterTypes: FilterType[],
  search = '',
): boolean {
  return getEntitySearchTypes(selectedFilters, allFilterTypes, search).length > 0;
}
