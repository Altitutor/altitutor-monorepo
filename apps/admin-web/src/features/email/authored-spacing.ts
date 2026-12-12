export const authoredMailSpacing = {
  fontSize: "14px",
  lineHeight: "24px",
  blockGap: "8px",
  listIndent: "26px",
  quoteIndent: "16px",
};

export const providerHistorySelector =
  '.gmail_quote,.yahoo_quoted,.protonmail_quote,.moz-cite-prefix,#divRplyFwdMsg,blockquote[type="cite"],.ms-outlook-mobile-reference-message';

const authoredBlocks = "p, ul, ol, li, blockquote";

export function hasProviderHistory(html: string | null | undefined) {
  if (!html || typeof document === "undefined") return false;
  const template = document.createElement("template");
  template.innerHTML = html;
  return Boolean(template.content.querySelector(providerHistorySelector));
}

/** Carry the Mail editor's spacing into clients that render only message HTML. */
export function formatAuthoredMail(html: string) {
  const template = document.createElement("template");
  template.innerHTML = html;
  const unformatted = template.innerHTML;
  const history = template.content.querySelector(providerHistorySelector);
  const { fontSize, lineHeight, blockGap, listIndent, quoteIndent } =
    authoredMailSpacing;
  for (const block of template.content.querySelectorAll<HTMLElement>(
    authoredBlocks,
  )) {
    if (
      history &&
      (block.contains(history) ||
        Boolean(
          block.compareDocumentPosition(history) &
            Node.DOCUMENT_POSITION_PRECEDING,
        ))
    )
      continue;

    const lastInQuoteOrItem =
      !block.nextElementSibling &&
      block.parentElement?.matches("blockquote, li");
    block.style.fontSize = fontSize;
    block.style.lineHeight = lineHeight;
    block.style.margin = lastInQuoteOrItem ? "0" : `0 0 ${blockGap}`;
    if (block.matches("ol, ul")) {
      block.style.paddingLeft = listIndent;
      block.style.listStylePosition = "outside";
    }
    if (block.matches("blockquote")) {
      block.style.paddingLeft = quoteIndent;
      block.style.borderLeft = "4px solid #d1d5db";
      block.style.fontStyle = "italic";
    }
    // A real line box survives in Sent and recipient clients without an editor BR.
    if (block.matches("p:empty")) block.textContent = "\u00a0";
  }
  const formatted = template.innerHTML;
  return formatted === unformatted ? html : formatted;
}

export function restoreAuthoredBlankParagraphs(html: string) {
  return html.replace(
    /(<p\b[^>]*>)(?:&nbsp;|&#160;|&#xa0;|\u00a0)(<\/p>)/gi,
    "$1$2",
  );
}
