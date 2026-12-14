import type { Tables } from '../supabase/generated';

type Collection = Pick<Tables<'forms'>, 'id' | 'name' | 'purpose' | 'status' | 'collection_min_version'>;
type CollectionVersion = Pick<Tables<'form_versions'>, 'version_number' | 'name' | 'purpose'>;

export function canUseFormCollectionLink(form: Collection | null, version: CollectionVersion | null) {
  return form?.status === 'published' && !!version && version.version_number >= form.collection_min_version;
}

export function formCollectionIdentity(form: Collection, version: CollectionVersion) {
  return { id: form.id, name: version.name ?? form.name, purpose: version.purpose ?? form.purpose };
}
