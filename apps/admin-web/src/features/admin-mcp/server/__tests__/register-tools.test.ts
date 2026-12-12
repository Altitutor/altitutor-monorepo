/** @jest-environment node */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Database } from '@altitutor/shared';
import { defineAdminTools } from '../register-tools';

it('prevents draft Document history from entering a write-enabled Agent turn', async () => {
  const rpc = jest.fn().mockResolvedValue({ data: [{ content: 'Unpublished fixture text' }] });
  const userClient = () => ({ rpc }) as unknown as SupabaseClient<Database>;
  const runs: Promise<unknown>[] = [];
  defineAdminTools((name, definition, execute) => {
    if (name !== 'get_admin_change_history') return;
    const input = definition.inputSchema.parse({
      kind: 'document', id: 'a5320000-0000-4000-8000-000000000045',
    });
    runs.push(execute(input, { userClient, publishedProceduresOnly: true }));
    runs.push(execute(input, { userClient, publishedProceduresOnly: false }));
  });
  const [writeEnabled, readOnly] = await Promise.all(runs);
  expect(writeEnabled).toMatchObject({ isError: true });
  expect(JSON.stringify(writeEnabled)).not.toContain('Unpublished fixture text');
  expect(JSON.stringify(readOnly)).toContain('Unpublished fixture text');
  expect(rpc).toHaveBeenCalledTimes(1);
});
