export const providerHistorySelector =
  '.gmail_quote,.yahoo_quoted,.protonmail_quote,.moz-cite-prefix,#divRplyFwdMsg,blockquote[type="cite"],.ms-outlook-mobile-reference-message';

export function splitProviderHtml(html: string, editingDraft = false) {
  if (typeof document === "undefined") return { main: html, history: "" };
  // Detached template contents remain inert, including provider images/scripts.
  const template = document.createElement("template");
  template.innerHTML = html;
  const marker = template.content.querySelector(providerHistorySelector);
  if (!marker) return { main: html, history: "" };
  const range = document.createRange();
  range.selectNodeContents(template.content);
  range.setStartBefore(marker);
  const history = document.createElement("template");
  const sharedWrappers: Element[] = [];
  if (editingDraft) {
    for (
      let parent = marker.parentElement;
      parent;
      parent = parent.parentElement
    )
      sharedWrappers.push(parent);
  }
  history.content.append(range.extractContents());
  // The provider history keeps the original IDs when a draft rejoins the fragments.
  for (const wrapper of sharedWrappers) wrapper.removeAttribute("id");
  return { main: template.innerHTML, history: history.innerHTML };
}
