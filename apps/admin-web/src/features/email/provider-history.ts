export const providerHistorySelector =
  '.gmail_quote,.yahoo_quoted,.protonmail_quote,.moz-cite-prefix,#divRplyFwdMsg,blockquote[type="cite"],.ms-outlook-mobile-reference-message';

export function splitProviderHtml(html: string, editingDraft = false) {
  if (typeof document === "undefined")
    return { main: html, history: "", wrapperDepth: 0 };
  // Detached template contents remain inert, including provider images/scripts.
  const template = document.createElement("template");
  template.innerHTML = html;
  const marker = template.content.querySelector(providerHistorySelector);
  if (!marker) return { main: html, history: "", wrapperDepth: 0 };
  const range = document.createRange();
  range.selectNodeContents(template.content);
  range.setStartBefore(marker);
  const history = document.createElement("template");
  let wrapperDepth = 0;
  if (editingDraft) {
    for (
      let parent = marker.parentElement;
      parent;
      parent = parent.parentElement
    )
      wrapperDepth++;
  }
  history.content.append(range.extractContents());
  return {
    main: template.innerHTML,
    history: history.innerHTML,
    wrapperDepth,
  };
}

export function joinProviderHtml(
  main: string,
  history: string,
  wrapperDepth: number,
) {
  if (!wrapperDepth) return main + history;
  const authoredBody = document.createElement("template");
  const providerBody = document.createElement("template");
  authoredBody.innerHTML = main;
  providerBody.innerHTML = history;

  function rejoin(
    prefix: Element | DocumentFragment,
    suffix: Element | DocumentFragment,
    depth: number,
  ) {
    const before = prefix.lastElementChild;
    const after = suffix.firstElementChild;
    if (
      depth &&
      before &&
      before === prefix.lastChild &&
      after &&
      after === suffix.firstChild &&
      sameWrapper(before, after)
    ) {
      rejoin(before, after, depth - 1);
      // Outlook can update attributes on a stable wrapper between draft saves.
      while (before.firstChild) after.append(before.firstChild);
      before.replaceWith(after);
    }
    while (suffix.firstChild) prefix.append(suffix.firstChild);
  }

  rejoin(authoredBody.content, providerBody.content, wrapperDepth);
  return authoredBody.innerHTML;
}

function sameWrapper(before: Element, after: Element) {
  if (before.id) return before.id === after.id;
  if (before.tagName !== after.tagName) return false;
  const names = before.getAttributeNames().filter((name) => name !== "id");
  return (
    names.length ===
      after.getAttributeNames().filter((name) => name !== "id").length &&
    names.every(
      (name) => before.getAttribute(name) === after.getAttribute(name),
    )
  );
}
