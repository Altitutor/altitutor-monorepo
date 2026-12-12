"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "@altitutor/ui";
import { ChevronDown } from "lucide-react";
import { splitProviderHtml } from "../provider-history";

function splitText(text: string) {
  const match =
    /\n(?:On [^\n]{1,240}wrote:|[-_]{5,}\s*\n(?:From:|Forwarded)|-----Original Message-----|>\s)/i.exec(
      text,
    );
  return match
    ? {
        main: text.slice(0, match.index),
        history: text.slice(match.index).trim(),
      }
    : { main: text, history: "" };
}
function IsolatedBody({ html, title }: { html: string; title: string }) {
  const [height, setHeight] = useState(100);
  const cleanup = useRef<() => void>(() => {});
  useEffect(() => () => cleanup.current(), []);
  return (
    <iframe
      title={title}
      sandbox="allow-same-origin"
      referrerPolicy="no-referrer"
      scrolling="no"
      className="w-full overflow-hidden rounded-lg border-0 bg-white"
      style={{ height }}
      srcDoc={`<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'"><style>html{overflow:hidden}body{display:flow-root;box-sizing:border-box;font:14px/1.7 system-ui;color:#222;margin:0;padding:12px;overflow-wrap:anywhere}a{color:#2563eb}img,table{max-width:100%}table{table-layout:fixed}td{overflow-wrap:anywhere}</style></head><body>${html}</body></html>`}
      onLoad={(event) => {
        cleanup.current();
        const frame = event.currentTarget;
        const doc = frame.contentDocument;
        const body = doc?.body;
        if (!body || !doc) return;
        const measure = () =>
          setHeight(Math.max(1, Math.ceil(body.scrollHeight)));
        measure();
        const observer =
          typeof ResizeObserver === "undefined"
            ? null
            : new ResizeObserver(measure);
        observer?.observe(body);
        const keyboard = (key: KeyboardEvent) => {
          const target = key.target;
          if (
            key.defaultPrevented ||
            (target &&
              "closest" in target &&
              typeof target.closest === "function" &&
              target.closest(
                "input,textarea,select,[contenteditable],[role=combobox],[role=menu],[role=dialog]",
              ))
          )
            return;
          // Forward all non-editing keys so every global sequence and Option
          // character reaches the parent. Only handled events cancel the original.
          if (key.isComposing) return;
          const forwarded = new KeyboardEvent(key.type, {
            key: key.key,
            code: key.code,
            altKey: key.altKey,
            metaKey: key.metaKey,
            ctrlKey: key.ctrlKey,
            repeat: key.repeat,
            shiftKey: key.shiftKey,
            bubbles: true,
            cancelable: true,
          });
          if (!frame.dispatchEvent(forwarded)) key.preventDefault();
        };
        doc.addEventListener("keydown", keyboard);
        doc.addEventListener("keyup", keyboard);
        cleanup.current = () => {
          observer?.disconnect();
          doc.removeEventListener("keydown", keyboard);
          doc.removeEventListener("keyup", keyboard);
        };
      }}
    />
  );
}
export function EmailQuotedHistory({
  history,
  html,
}: {
  history: string;
  html: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  return (
    <div>
      <Button
        aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}
        variant="ghost"
        size="sm"
        className="h-7 px-2 text-xs text-muted-foreground"
      >
        <ChevronDown className={`h-3 w-3 ${expanded ? "rotate-180" : ""}`} />
        {expanded ? "Hide quoted history" : "Show quoted history"}
      </Button>
      <div>
        {expanded &&
          (html ? (
            <IsolatedBody html={history} title="Quoted email history" />
          ) : (
            <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">
              {history}
            </p>
          ))}
      </div>
    </div>
  );
}

/** Provider HTML stays isolated; quoted history is a disclosure, never discarded. */
export function EmailBody({
  html,
  text,
}: {
  html?: string | null;
  text: string;
}) {
  const [parts, setParts] = useState(() => ({
    ...(html ? { main: "", history: "" } : splitText(text)),
    revision: 0,
  }));
  useEffect(() => {
    setParts((previous) => ({
      ...(html ? splitProviderHtml(html) : splitText(text)),
      revision: previous.revision + 1,
    }));
  }, [html, text]);
  return (
    <div className="min-w-0 space-y-2">
      {html ? (
        <IsolatedBody html={parts.main} title="Email content" />
      ) : (
        <p className="whitespace-pre-wrap break-words text-sm leading-7">
          {parts.main}
        </p>
      )}
      {parts.history && (
        <EmailQuotedHistory
          key={parts.revision}
          history={parts.history}
          html={Boolean(html)}
        />
      )}
    </div>
  );
}
