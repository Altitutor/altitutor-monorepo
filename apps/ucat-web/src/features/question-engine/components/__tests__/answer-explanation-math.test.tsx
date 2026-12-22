import { render } from "@testing-library/react";
import { AnswerExplanation } from "@/features/question-engine/components/question-content";

jest.mock("@altitutor/ui", () => ({
  RichTextEditor: jest.requireActual(
    "@altitutor/ui/components/rich-text-editor",
  ).RichTextEditor,
}));

function paragraph(text: string) {
  return {
    type: "paragraph",
    content: [{ type: "text", text }],
  };
}

describe("AnswerExplanation mathematics", () => {
  it("typesets the inline and display LaTeX stored in an affected QR explanation", () => {
    const { container, getByText } = render(
      <AnswerExplanation
        json={{
          type: "doc",
          content: [
            {
              type: "bulletList",
              content: [
                {
                  type: "listItem",
                  content: [
                    paragraph(String.raw`Weight: $180\div2.2=81.82$ kg.`),
                  ],
                },
                {
                  type: "listItem",
                  content: [
                    paragraph(
                      String.raw`Height: $6.2\times30.48=188.976$ cm $=1.88976$ m.`,
                    ),
                  ],
                },
              ],
            },
            paragraph("Then:"),
            paragraph(String.raw`$$\text{BMI}=\frac{81.82}{1.88976^2}=22.9$$`),
          ],
        }}
      />,
    );

    expect(
      container.querySelectorAll('[data-type="inline-math"] .katex'),
    ).toHaveLength(3);
    expect(
      container.querySelectorAll('[data-type="block-math"] math mfrac'),
    ).toHaveLength(1);
    expect(getByText("Then:")).toBeInTheDocument();
  });

  it("keeps ordinary dollars and escaped delimiters alongside a real formula", () => {
    const { container, getByText } = render(
      <AnswerExplanation
        json={{
          type: "doc",
          content: [
            paragraph(
              String.raw`The price goes from $30 to $45. The ratio is $45\div30$.`,
            ),
            paragraph("Quoted prices: $4,809,120 and $7,572,500."),
            paragraph(String.raw`Compare $30 ($\frac{45}{30}$).`),
            paragraph(String.raw`An escaped delimiter: \$x=2$.`),
          ],
        }}
      />,
    );

    expect(
      getByText("The price goes from $30 to $45. The ratio is ."),
    ).toBeInTheDocument();
    expect(
      getByText("Quoted prices: $4,809,120 and $7,572,500."),
    ).toBeInTheDocument();
    expect(
      getByText(String.raw`An escaped delimiter: \$x=2$.`),
    ).toBeInTheDocument();
    expect(getByText("Compare $30 ().")).toBeInTheDocument();
    expect(container.querySelectorAll(".katex")).toHaveLength(2);
  });

  it("typesets dollar-delimited arithmetic and preserves dollar prices", () => {
    const { container, getByText } = render(
      <AnswerExplanation
        json={{
          type: "doc",
          content: [
            paragraph("Calculate $2+2$, $6 - 1.5$, $3 × 4$, and $9/3$."),
            paragraph(
              "The range is $25-$30. Another option is $12.50 + $3.00.",
            ),
          ],
        }}
      />,
    );

    expect(
      Array.from(
        container.querySelectorAll("math annotation"),
        (formula) => formula.textContent,
      ),
    ).toEqual(["2+2", "6 - 1.5", "3 × 4", "9/3"]);
    expect(
      getByText("The range is $25-$30. Another option is $12.50 + $3.00."),
    ).toBeInTheDocument();
  });

  it("updates the rendered formula when the surrounding prose stays the same", () => {
    const initial = {
      type: "doc",
      content: [paragraph("The result is $x=2$.")],
    };
    const updated = { ...initial, content: [paragraph("The result is $x=3$.")] };
    const { container, rerender } = render(<AnswerExplanation json={initial} />);
    const renderedFormula = () => container.querySelector("math annotation");

    expect(renderedFormula()?.textContent).toBe("x=2");
    rerender(<AnswerExplanation json={updated} />);
    expect(renderedFormula()?.textContent).toBe("x=3");
  });

  it("preserves native math, prose marks, and literal formulas in code", () => {
    const { container, getByText } = render(
      <AnswerExplanation
        json={{
          type: "doc",
          content: [
            {
              type: "paragraph",
              content: [
                { type: "inlineMath", attrs: { latex: "x=2" } },
                {
                  type: "text",
                  text: " Important ",
                  marks: [{ type: "bold" }],
                },
                { type: "text", text: "$x=2$", marks: [{ type: "code" }] },
              ],
            },
            {
              type: "codeBlock",
              content: [{ type: "text", text: "$x=2$" }],
            },
          ],
        }}
      />,
    );

    expect(container.querySelectorAll(".katex")).toHaveLength(1);
    expect(getByText("Important").tagName).toBe("STRONG");
    expect(container.querySelector("p code")).toHaveTextContent("$x=2$");
    expect(container.querySelector("pre code")).toHaveTextContent("$x=2$");
  });
});
