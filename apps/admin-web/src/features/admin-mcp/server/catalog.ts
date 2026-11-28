import registry from "../catalog.json";

export const catalogVersion = "2026-11-28.1";
export type ReportingDataset = {
  name: string;
  area: string;
  description: string;
  rowGrain: { description: string; keys: string[] };
  limitations: string[];
  examples: string[];
  constraints: string[];
  fields: Record<
    string,
    {
      type: string;
      nullable: boolean;
      meaning: string;
      nullMeaning: string;
      values?: string[];
      timeSemantics?: string;
    }
  >;
  relationships: Array<{
    field: string;
    dataset: string;
    targetField: string;
    cardinality: string;
  }>;
};
export const datasets: ReportingDataset[] =
  (registry as unknown as ReportingDataset[]).filter(({ name }) => name !== "notes_daily");
export function dataset(name: string) {
  const canonical = name.trim().replace(/^admin_reporting\./i, "");
  const found = datasets.find((entry) => entry.name === canonical);
  if (!found)
    throw new Error(
      `Unknown reporting dataset: ${name}. Discover the catalog first.`,
    );
  return found;
}
export function describeCatalog(search = "", full = false) {
  const query = search.trim().toLowerCase().replaceAll('_', ' ');
  const terms = query.split(/[^a-z0-9_]+/).filter((term) => term.length > 2 && !['the', 'and', 'for', 'with'].includes(term));
  const matches = datasets.map((entry) => {
    const name = entry.name.replaceAll('_', ' ');
    const description = `${entry.area} ${entry.description}`.toLowerCase();
    const score = Number(name.includes(query)) * 20 + Number(description.includes(query)) * 10
      + terms.reduce((total, term) => total + (name.includes(term) ? 5 : description.includes(term) ? 1 : 0), 0);
    return { entry, score };
  }).filter(({ score }) => score > 0).sort((a, b) => b.score - a.score);
  return {
    version: catalogVersion,
    limitations: [
      "Existing records only; absent evidence is not zero.",
      "External PostHog, Stripe and accounting systems require their own connectors.",
      "Independent queries are not a cross-system snapshot.",
    ],
    areas: [...new Set(datasets.map(({ area }) => area))],
    totalDatasets: datasets.length,
    matches: matches.length,
    datasets: (full ? matches : matches.slice(0, query ? 20 : 40))
      .map(({ entry }) => entry)
      .map((entry) =>
        full
          ? entry
          : {
              name: entry.name,
              area: entry.area,
              description: entry.description,
            },
      ),
  };
}
