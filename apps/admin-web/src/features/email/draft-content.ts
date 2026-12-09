export function textHtml(text: string) {
  return text
    .split("\n")
    .map(
      (line) =>
        `<p>${line.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;") || "<br>"}</p>`,
    )
    .join("");
}
export function signatureHtml(signature: string) {
  return /^\s*</.test(signature) ? signature : textHtml(signature);
}
