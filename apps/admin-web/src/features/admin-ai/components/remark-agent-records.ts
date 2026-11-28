import type { AgentEntity } from '../chat-content';

type MarkdownNode = {
  type: string;
  value?: string;
  url?: string;
  children?: MarkdownNode[];
};

const excluded = new Set(['link', 'linkReference', 'image', 'imageReference', 'code', 'inlineCode']);
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function remarkAgentRecords(entities: readonly AgentEntity[]) {
  const names = new Map<string, AgentEntity | null>();
  for (const entity of entities) {
    // Single-word names are often ordinary prose. Leave those to explicit entity markers.
    if (!/\s/u.test(entity.label)) continue;
    const key = entity.label.toLowerCase();
    const prior = names.get(key);
    if (prior === undefined) names.set(key, entity);
    else if (prior && (prior.id !== entity.id || prior.type !== entity.type)) names.set(key, null);
  }
  const patterns = [...names.entries()].filter(([, entity]) => entity).map(([label]) => escape(label))
    .sort((left, right) => right.length - left.length);
  const pattern = patterns.length
    ? new RegExp(`(?<![\\p{L}\\p{N}_])(?:${patterns.join('|')})(?![\\p{L}\\p{N}_])`, 'giu')
    : null;

  return function plugin() {
    return (tree: MarkdownNode) => {
      if (!pattern) return;
      const entityPattern = pattern;
      function transform(node: MarkdownNode): MarkdownNode[] {
        if (excluded.has(node.type)) return [node];
        if (node.children) node.children = node.children.flatMap(transform);
        if (node.type !== 'text' || !node.value) return [node];
        const parts: MarkdownNode[] = [];
        let start = 0;
        for (const match of node.value.matchAll(entityPattern)) {
          const entity = names.get(match[0].toLowerCase());
          if (!entity) continue;
          const index = match.index ?? 0;
          if (index > start) parts.push({ type: 'text', value: node.value.slice(start, index) });
          parts.push({
            type: 'link',
            url: `#agent-entity-${encodeURIComponent(`${entity.type}:${entity.id}`)}`,
            children: [{ type: 'text', value: match[0] }],
          });
          start = index + match[0].length;
        }
        if (!parts.length) return [node];
        if (start < node.value.length) parts.push({ type: 'text', value: node.value.slice(start) });
        return parts;
      }
      transform(tree);
    };
  };
}
