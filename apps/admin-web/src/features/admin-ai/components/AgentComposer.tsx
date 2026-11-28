'use client';

import { useCallback, useState } from 'react';
import { ArrowUp, Brain, Cpu, Square } from 'lucide-react';
import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger, RichTextEditorBottomToolbar, SearchableSelect, type JSONContent, type RichTextEditorProps } from '@altitutor/ui';
import { AdminRichTextEditor } from '@/shared/components/AdminRichTextEditor';
import { reasoningEffortSchema, reasoningLabels, type AgentModelOption, type AgentReasoningEffort } from '../reasoning';
import { composerDocument, readComposer } from '../chat-content';

export function AgentComposer({
  document,
  onChange,
  onSubmit,
  onStop,
  busy,
  modelPicker,
}: {
  document: JSONContent | null;
  onChange: (document: JSONContent) => void;
  onSubmit: (document: JSONContent) => void;
  onStop: () => void;
  busy: boolean;
  modelPicker?: { models: AgentModelOption[]; value: string; onChange: (id: string) => void; reasoning: AgentReasoningEffort | null; onReasoningChange: (effort: AgentReasoningEffort | null) => void };
}) {
  const [editor, setEditor] = useState<Parameters<NonNullable<RichTextEditorProps['onEditorReady']>>[0] | null>(null);
  const connectEditor = useCallback<NonNullable<RichTextEditorProps['onEditorReady']>>((editor) => {
    setEditor(editor);
    editor.view.dom.setAttribute('role', 'textbox');
    editor.view.dom.setAttribute('aria-label', 'Message');
    editor.view.dom.setAttribute('aria-multiline', 'true');
  }, []);
  const parsed = composerDocument.safeParse(document);
  const text = parsed.success ? readComposer(parsed.data).text : '';
  const selectedModel = modelPicker?.models.find(({ id }) => id === modelPicker.value);
  const canSend = Boolean(text) && text.length <= 4000;
  return (
    <form className="rounded-2xl border bg-background p-2 shadow-sm focus-within:ring-1 focus-within:ring-ring" onSubmit={(event) => {
      event.preventDefault();
      if (document && canSend && !busy) onSubmit(document);
    }} onKeyDown={(event) => {
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.nativeEvent.isComposing) {
        event.preventDefault();
        event.currentTarget.requestSubmit();
      }
    }}>
      <div className="max-h-44 overflow-y-auto text-sm">
        <AdminRichTextEditor
          content={document}
          onChange={onChange}
          editable={!busy}
          placeholder="Ask anything. Type @ or drop a record to reference it."
          minHeight="2.75rem"
          autoHeight
          allowMedia={false}
          onEditorReady={connectEditor}
        />
      </div>
      <div className="flex items-center justify-between gap-2 px-1 pb-0.5">
        <div className="min-w-0 flex-1" inert={busy}>
          <RichTextEditorBottomToolbar editor={editor} variant="plain" />
        </div>
        {document && (!parsed.success || text.length > 4000) && <p role="status" className="mr-auto text-xs text-destructive">Shorten this message to send it.</p>}
        {modelPicker && (
          <SearchableSelect
            items={modelPicker.models}
            value={selectedModel ?? null}
            onValueChange={(item) => { if (item) modelPicker.onChange(item.id); }}
            getItemId={(item) => item.id}
            getItemLabel={(item) => item.name}
            placeholder="Choose model"
            searchPlaceholder="Search models…"
            emptyMessage="No configured models."
            align="end"
            trigger={
              <Button type="button" size="icon" variant="ghost" aria-label="Choose model"
                title={selectedModel?.name ?? 'Choose model'}>
                <Cpu className="size-4" />
              </Button>
            }
          />
        )}
        {modelPicker && Boolean(selectedModel?.reasoningOptions.length) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" size="icon" variant="ghost" aria-label="Reasoning effort"
                title={modelPicker.reasoning ? `Reasoning: ${reasoningLabels[modelPicker.reasoning]}` : 'Reasoning: Model default'}>
                <Brain className="size-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuRadioGroup value={modelPicker.reasoning ?? 'default'} onValueChange={(value) => {
                const result = reasoningEffortSchema.safeParse(value);
                modelPicker.onReasoningChange(result.success ? result.data : null);
              }}>
                <DropdownMenuRadioItem value="default">Model default</DropdownMenuRadioItem>
                {selectedModel?.reasoningOptions.map((effort) => (
                  <DropdownMenuRadioItem key={effort} value={effort}>{reasoningLabels[effort]}</DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        {busy ? (
          <Button size="icon" variant="outline" type="button" onClick={onStop} aria-label="Stop"><Square className="size-3 fill-current" /></Button>
        ) : (
          <Button size="icon" type="submit" disabled={!canSend} aria-label="Send" title="Send (⌘/Ctrl + Enter)"><ArrowUp className="size-4" /></Button>
        )}
      </div>
    </form>
  );
}
