import { providerHistorySelector } from "./provider-history";

export const authoredMailSpacing = {
  fontSize: "14px",
  lineHeight: "24px",
  blockGap: "8px",
  listIndent: "26px",
  quoteIndent: "16px",
};

const authoredBlocks = "p, ul, ol, li, blockquote";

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
    // The space gives empty paragraphs and legacy break-only paragraphs the
    // same final line box in message HTML that TipTap supplies in the editor.
    if (
      block.matches("p") &&
      (!block.lastChild || block.lastChild.nodeName === "BR")
    )
      block.append("\u00a0");
  }
  const formatted = template.innerHTML;
  return formatted === unformatted ? html : formatted;
}

export function restoreAuthoredBlankParagraphs(html: string) {
  return html.replace(
    /(<p\b[^>]*>|<br\s*\/?\s*>)(?:&nbsp;|&#160;|&#xa0;|\u00a0)(<\/p>)/gi,
    "$1$2",
  );
}
