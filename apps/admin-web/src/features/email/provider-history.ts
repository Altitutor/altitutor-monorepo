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
