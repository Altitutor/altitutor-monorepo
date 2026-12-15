type RichTextNode = Record<string, unknown>;

// Consume only the opening dollar until a candidate is accepted, so a
// currency amount before a formula cannot consume the formula's delimiter.
const INLINE_DOLLAR_MATH =
  /(?<![\\$])\$(?=([^\s$](?:[^$\r\n]*?[^\s$\\])?)\$(?![$\d]))/gu;
const DISPLAY_DOLLAR_MATH = /^\$\$([^$]+)\$\$$/u;
// Legacy inline formulas include TeX commands or notation such as "=1.88976".
// Require that signal to avoid treating nearby currency signs as delimiters.
const MATH_NOTATION = /\\(?:[a-z]+|%)|[=^_]/iu;
// Bare arithmetic must be a complete numeric expression with a binary operator.
const NUMERIC_ARITHMETIC =
  /^[-+]?\d+(?:\.\d+)?(?:[ \t]*[-+*/×÷−][ \t]*[-+]?\d+(?:\.\d+)?)+$/u;

function isRichTextNode(value: unknown): value is RichTextNode {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function displayFormula(node: RichTextNode): string | undefined {
  if (
    node.type !== "paragraph" ||
    !Array.isArray(node.content) ||
    node.content.length !== 1 ||
    Object.keys(node).some((key) => key !== "type" && key !== "content")
  ) {
    return undefined;
  }

  const text: unknown = node.content[0];
  if (
    !isRichTextNode(text) ||
    text.type !== "text" ||
    typeof text.text !== "string" ||
    Object.keys(text).some((key) => key !== "type" && key !== "text")
  ) {
    return undefined;
  }

  return DISPLAY_DOLLAR_MATH.exec(text.text.trim())?.[1]?.trim();
}

function splitInlineFormulas(node: RichTextNode): RichTextNode[] {
  const { text, marks } = node;
  if (
    typeof text !== "string" ||
    !text.includes("$") ||
    (Array.isArray(marks) &&
      marks.some(
        (mark: unknown) => isRichTextNode(mark) && mark.type === "code",
      ))
  ) {
    return [node];
  }

  const segments: RichTextNode[] = [];
  let offset = 0;
  for (const match of text.matchAll(INLINE_DOLLAR_MATH)) {
    const start = match.index ?? 0;
    const latex = match[1];
    if (
      start < offset ||
      !latex ||
      (!MATH_NOTATION.test(latex) && !NUMERIC_ARITHMETIC.test(latex))
    ) {
      continue;
    }

    if (offset < start)
      segments.push({ ...node, text: text.slice(offset, start) });
    segments.push({
      type: "inlineMath",
      attrs: { latex },
      ...(marks ? { marks } : {}),
    });
    offset = start + latex.length + 2;
  }
  if (offset === 0) return [node];
  if (offset < text.length)
    segments.push({ ...node, text: text.slice(offset) });
  return segments;
}

export function normalizeAnswerExplanationMath(
  doc: RichTextNode,
): RichTextNode {
  if (!Array.isArray(doc.content) || doc.type === "codeBlock") return doc;

  return {
    ...doc,
    content: doc.content.flatMap((child: unknown): unknown[] => {
      if (!isRichTextNode(child)) return [child];

      // Replacing a paragraph with a block is only safe at the document root.
      const latex = doc.type === "doc" ? displayFormula(child) : undefined;
      if (latex) return [{ type: "blockMath", attrs: { latex } }];

      if (child.type === "text") return splitInlineFormulas(child);
      return [normalizeAnswerExplanationMath(child)];
    }),
  };
}
