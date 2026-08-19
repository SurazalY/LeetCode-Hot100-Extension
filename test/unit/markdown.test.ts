import { describe, expect, it } from "vitest";
import { Marked, type MarkedExtension } from "marked";
import { normalizeAssistantMath } from "../../src/markdown";

describe("normalizeAssistantMath", () => {
  it("normalizes common LaTeX delimiters outside code", () => {
    expect(normalizeAssistantMath("行内 \\(a^2+b^2\\)\n\\[x = 1\\]")).toBe("行内 $a^2+b^2$\n\n$$\nx = 1\n$$\n");
  });

  it("does not rewrite delimiters inside code", () => {
    expect(normalizeAssistantMath("`\\(raw\\)`\n```text\n\\[raw\\]\n```"))
      .toBe("`\\(raw\\)`\n```text\n\\[raw\\]\n```");
  });

  it("renders normalized inline and block formulas with KaTeX", async () => {
    const markedKatex = (await import("marked-katex-extension")).default;
    const parser = new Marked();
    parser.use(markedKatex({ nonStandard: true, throwOnError: true }) as unknown as MarkedExtension);
    const html = parser.parse(normalizeAssistantMath("行内 \\(x^2\\)\n\n\\[y = \\sum_i i\\]"));
    expect(html).toContain('class="katex"');
    expect(html).toContain('class="katex-display"');
  });
});
