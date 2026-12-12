export const blankMailParagraph = "<p></p>";
export const hardBreakMailParagraph = "<p><br></p>";

export function textHtml(text: string, blank = hardBreakMailParagraph) {
  return text
    .split("\n")
    .map(
      (line) =>
        line
          ? `<p>${line.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</p>`
          : blank,
    )
    .join("");
}
export function signatureHtml(signature: string, blank?: string) {
  return /^\s*</.test(signature) ? signature : textHtml(signature, blank);
}
