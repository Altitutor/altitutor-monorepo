'use client';

import { useCallback, useState } from 'react';
import { ArrowUp, Check, ChevronDown, Cpu, Square } from 'lucide-react';
import { Button, Input, Popover, PopoverContent, PopoverTrigger, RichTextEditorBottomToolbar, type JSONContent, type RichTextEditorProps } from '@altitutor/ui';
import { AdminRichTextEditor } from '@/shared/components/AdminRichTextEditor';
import { reasoningLabels, type AgentModelOption, type AgentReasoningEffort } from '../reasoning';
import { composerDocument, readComposer } from '../chat-content';

export function AgentComposer({
  document,
  onChange,
  onSubmit,
  onStop,
  busy,
  hasQueuedMessages,
  modelPicker,
}: {
  document: JSONContent | null;
  onChange: (document: JSONContent) => void;
  onSubmit: (document: JSONContent) => void;
  onStop: () => void;
  busy: boolean;
  hasQueuedMessages: boolean;
  modelPicker?: { models: AgentModelOption[]; value: string; onChange: (id: string) => void; reasoning: AgentReasoningEffort | null; onReasoningChange: (effort: AgentReasoningEffort | null) => void };
}) {
  const [modelSearch, setModelSearch] = useState('');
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
  const sendLabel = busy || hasQueuedMessages ? 'Queue message' : 'Send';
  return (
    <form className="rounded-2xl border bg-background p-2 shadow-sm focus-within:ring-1 focus-within:ring-ring" onSubmit={(event) => {
      event.preventDefault();
      if (document && canSend) onSubmit(document);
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
          placeholder="Ask anything. Type @ or drop a record to reference it."
          minHeight="2.75rem"
          autoHeight
          allowMedia={false}
          onEditorReady={connectEditor}
        />
      </div>
      <div className="flex items-center justify-between gap-2 px-1 pb-0.5">
        <div className="min-w-0 flex-1">
          <RichTextEditorBottomToolbar editor={editor} variant="plain" />
        </div>
        {document && (!parsed.success || text.length > 4000) && <p role="status" className="mr-auto text-xs text-destructive">Shorten this message to send it.</p>}
        {modelPicker && (
          <Popover onOpenChange={(open) => { if (!open) setModelSearch(''); }}>
            <PopoverTrigger asChild>
              <Button type="button" variant="ghost" size="sm" aria-label="Model and reasoning"
                title={selectedModel ? `${selectedModel.name} · ${modelPicker.reasoning ? reasoningLabels[modelPicker.reasoning] : 'Model default'}` : 'Choose model'}>
                <Cpu className="size-4" />
                <span className="hidden max-w-28 truncate sm:inline">{selectedModel?.name ?? 'Model'}</span>
                <ChevronDown className="size-3" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-64 space-y-2 p-2">
              <Input aria-label="Search models" placeholder="Search models…" value={modelSearch}
                onChange={(event) => setModelSearch(event.target.value)} />
              <div role="group" aria-label="Models" className="max-h-40 overflow-y-auto">
                {modelPicker.models.filter(({ name }) => name.toLowerCase().includes(modelSearch.toLowerCase())).map((option) => (
                  <Button key={option.id} type="button" variant="ghost" size="sm" aria-pressed={option.id === modelPicker.value}
                    className="w-full justify-between" onClick={() => { modelPicker.onChange(option.id); setModelSearch(''); }}>
                    <span className="truncate">{option.name}</span>
                    {option.id === modelPicker.value && <Check className="size-3.5 shrink-0" />}
                  </Button>
                ))}
              </div>
              {Boolean(selectedModel?.reasoningOptions.length) && (
                <div role="group" aria-label="Reasoning effort" className="space-y-1 border-t pt-2">
                  <p className="px-2 text-xs text-muted-foreground">Reasoning effort</p>
                  {[null, ...(selectedModel?.reasoningOptions ?? [])].map((effort) => (
                    <Button key={effort ?? 'default'} size="sm" variant="ghost" type="button" className="w-full justify-between"
                      aria-pressed={effort === modelPicker.reasoning} onClick={() => modelPicker.onReasoningChange(effort)}>
                      {effort ? reasoningLabels[effort] : 'Model default'}
                      {effort === modelPicker.reasoning && <Check className="size-3.5" />}
                    </Button>
                  ))}
                </div>
              )}
            </PopoverContent>
          </Popover>
        )}
        {busy && (
          <Button size="icon" variant="outline" type="button" onClick={onStop} aria-label="Stop"><Square className="size-3 fill-current" /></Button>
        )}
        <Button size="icon" type="submit" disabled={!canSend} aria-label={sendLabel}
          title={`${sendLabel} (⌘/Ctrl + Enter)`}><ArrowUp className="size-4" /></Button>
      </div>
    </form>
  );
}
