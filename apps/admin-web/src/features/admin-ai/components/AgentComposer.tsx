'use client';

import { useCallback, useState } from 'react';
import { ArrowUp, Square } from 'lucide-react';
import { Button, RichTextEditorBottomToolbar, type JSONContent, type RichTextEditorProps } from '@altitutor/ui';
import { AdminRichTextEditor } from '@/shared/components/AdminRichTextEditor';
import { composerDocument, readComposer } from '../chat-content';

export function AgentComposer({
  document,
  onChange,
  onSubmit,
  onStop,
  busy,
}: {
  document: JSONContent | null;
  onChange: (document: JSONContent) => void;
  onSubmit: (document: JSONContent) => void;
  onStop: () => void;
  busy: boolean;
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
        {busy ? (
          <Button size="icon" variant="outline" type="button" onClick={onStop} aria-label="Stop"><Square className="size-3 fill-current" /></Button>
        ) : (
          <Button size="icon" type="submit" disabled={!canSend} aria-label="Send" title="Send (⌘/Ctrl + Enter)"><ArrowUp className="size-4" /></Button>
        )}
      </div>
    </form>
  );
}
