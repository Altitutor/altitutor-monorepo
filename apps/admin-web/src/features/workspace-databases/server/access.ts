import 'server-only';

import { createClient } from '@/shared/lib/supabase/server-ssr';

export function databaseError(error: string, status = 400) {
  return Response.json({ error }, { status });
}

export async function requireDatabaseAccess() {
  const db = await createClient();
  const { data: { user }, error } = await db.auth.getUser();
  if (error || !user) {
    return { response: databaseError('Sign in to open databases.', 401) } as const;
  }
  return { db } as const;
}

export function databaseRpcError(error: { code: string; message: string }) {
  switch (error.code) {
    case '42501':
      return databaseError('AdminStaff access is required.', 403);
    case 'P0002':
      return databaseError('The database item is unavailable.', 404);
    case '22023':
      return databaseError(error.message);
    case '22P02':
    case '22008':
      return databaseError('Enter a valid value.');
    case '23514':
      return databaseError('Check the folder, linked item or field limits and try again.', 409);
    case '23505':
      return databaseError('That name or item already exists.', 409);
    default:
      return databaseError('Could not open or save the database. Try again.', 503);
  }
}
