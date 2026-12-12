export const providerHistorySelector =
  '.gmail_quote,.yahoo_quoted,.protonmail_quote,.moz-cite-prefix,#divRplyFwdMsg,blockquote[type="cite"],.ms-outlook-mobile-reference-message';

export function splitProviderHtml(html: string) {
  if (typeof document === "undefined") return { main: html, history: "" };
  // Detached template contents remain inert, including provider images/scripts.
  const template = document.createElement("template");
  template.innerHTML = html;
  const marker = template.content.querySelector(providerHistorySelector);
  if (!marker) return { main: html, history: "" };
  const range = document.createRange();
  range.selectNodeContents(template.content);
  range.setStartBefore(marker);
  const history = document.createElement("div");
  history.append(range.extractContents());
  return { main: template.innerHTML, history: history.innerHTML };
}

/** Legacy editor recovery can contain the quote with its marker flattened. */
export function withoutRecoveredHistory(html: string, history: string) {
  const body = document.createElement("template");
  const quote = document.createElement("template");
  body.innerHTML = html;
  quote.innerHTML = history;
  const plain = (text: string | null) => text?.replace(/\s/g, "") ?? "";
  const historyText = plain(quote.content.textContent);
  if (!historyText) return null;

  let tail = "";
  for (let node = body.content.lastChild; node; node = node.previousSibling) {
    tail = plain(node.textContent) + tail;
    if (!historyText.endsWith(tail)) return null;
    if (tail === historyText) {
      const range = document.createRange();
      range.selectNodeContents(body.content);
      range.setStartBefore(node);
      range.deleteContents();
      return body.innerHTML;
    }
  }
  return null;
}
