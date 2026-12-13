import { redirect } from 'next/navigation';

export default async function DocumentsPage({ searchParams }: {
  searchParams: Promise<{ search?: string | string[] }>;
}) {
  const { search } = await searchParams;
  redirect(typeof search === 'string' && search ? `/files?${new URLSearchParams({ search })}` : '/files');
}
