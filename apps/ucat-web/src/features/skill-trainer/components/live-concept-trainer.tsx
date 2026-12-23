"use client";

import { extractSkillTrainerPlainText, findFindWordClickableTokens, type FindConceptItemContent } from "@altitutor/shared";
import { Button } from "@/components/ui/button";

export function LiveConceptTrainer({ content, disabled, onSelect, onSkip }: { content: FindConceptItemContent; disabled: boolean; onSelect: (index: number) => void; onSkip: () => void }) {
  const plain = extractSkillTrainerPlainText(content.passage);
  const tokens = findFindWordClickableTokens(plain);
  let cursor = 0;
  return <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_14rem]">
    <div className="whitespace-pre-wrap leading-relaxed" onClick={() => { if (!disabled) onSelect(-1); }}>{tokens.map((token) => {
      const before = plain.slice(cursor, token.start);
      cursor = token.end;
      const found = content.occurrences.some((range) => token.start < range.end && token.end > range.start);
      return <span key={token.start}>{before}<button type="button" disabled={disabled || found} onClick={(event) => { event.stopPropagation(); onSelect(token.start); }} className={found ? "rounded bg-green-100 text-green-900" : "rounded hover:bg-muted focus-visible:outline focus-visible:outline-2"}>{token.text}</button></span>;
    })}{plain.slice(cursor)}</div>
    <div className="space-y-3"><p className="text-sm font-medium">Find: {content.concept}</p><p className="text-xs text-muted-foreground">Select every occurrence in the passage.</p><Button type="button" variant="destructive" disabled={disabled} onClick={onSkip}>Skip</Button></div>
  </div>;
}
