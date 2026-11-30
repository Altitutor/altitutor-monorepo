import type { Database, QuickFilter, TablesInsert, TablesUpdate } from '@altitutor/shared';
import { getSupabaseClient } from '@/shared/lib/supabase/client';
import type { SupabaseClient } from '@supabase/supabase-js';

async function starterId(key: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  bytes[6] = (bytes[6] & 15) | 128;
  bytes[8] = (bytes[8] & 63) | 128;
  const id = Array.from(bytes.subarray(0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return [id.slice(0, 8), id.slice(8, 12), id.slice(12, 16), id.slice(16, 20), id.slice(20)].join("-");
}

async function readSavedViewRows(target?: string): Promise<QuickFilter[]> {
  const supabase = getSupabaseClient() as SupabaseClient<Database>;
  const rows: QuickFilter[] = [];
  const pageSize = 500;
  for (let offset = 0; ; offset += pageSize) {
    let query = supabase.from('quick_filters').select('*');
    if (target) query = query.eq('target_entity', target);
    const { data, error } = await query.order('target_entity').order('name').order('id').range(offset, offset + pageSize - 1);
    if (error) throw error;
    const page = (data ?? []) as QuickFilter[];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
}

export const quickFiltersApi = {
  async seed(target: string, starterViews: QuickFilter[]) {
    const existing = await quickFiltersApi.list(target);
    const stored = new Set(existing.map((view) => view.config.$seed_key?.[0]));
    const missing = starterViews.filter((view) => !stored.has(view.id));
    if (!missing.length) return false;
    const rows = await Promise.all(missing.map(async (view) => ({
      id: await starterId(`altitutor:admin-view:${target}:${view.id}`),
      name: view.name,
      user_id: null,
      target_entity: target,
      config: { ...view.config, $seed_key: [view.id] },
    })));
    const supabase = getSupabaseClient() as SupabaseClient<Database>;
    // Another tab or admin may seed the same preset concurrently. Keep the existing configuration.
    const { data, error } = await supabase
      .from("quick_filters")
      .upsert(rows as TablesInsert<"quick_filters">[], { onConflict: "id", ignoreDuplicates: true })
      .select("id");
    if (error) throw error;
    return Boolean(data?.length);
  },
  list: (target: string) => readSavedViewRows(target),
  listAll: () => readSavedViewRows(),

  /**
   * Create a new quick filter
   */
  create: async (filter: Omit<QuickFilter, 'id' | 'created_at' | 'updated_at'>): Promise<QuickFilter> => {
    const supabase = getSupabaseClient() as SupabaseClient<Database>;
    
    const { data, error } = await supabase
      .from('quick_filters')
      .insert(filter as TablesInsert<'quick_filters'>)
      .select()
      .single();

    if (error) throw error;
    return data as QuickFilter;
  },

  /**
   * Update a quick filter
   */
  update: async (id: string, updates: Partial<QuickFilter>): Promise<QuickFilter> => {
    const supabase = getSupabaseClient() as SupabaseClient<Database>;
    
    const { data, error } = await supabase
      .from('quick_filters')
      .update(updates as TablesUpdate<'quick_filters'>)
      .eq('id', id)
      .select()
      .single();

    if (error) throw error;
    return data as QuickFilter;
  },

  /**
   * Delete a quick filter
   */
  delete: async (id: string): Promise<void> => {
    const supabase = getSupabaseClient() as SupabaseClient<Database>;
    
    const { error } = await supabase
      .from('quick_filters')
      .delete()
      .eq('id', id);

    if (error) throw error;
  },
};
