const CODE_SEGMENT = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/gu;

export function normalizeAssistantMath(markdown: string): string {
  return markdown
    .split(CODE_SEGMENT)
    .map((segment, index) => {
      if (index % 2 === 1) {
        return segment;
      }
      return segment
        .replace(/\\\[([\s\S]*?)\\\]/gu, (_match, expression: string) => `\n$$\n${expression.trim()}\n$$\n`)
        .replace(/\\\(([\s\S]*?)\\\)/gu, (_match, expression: string) => `$${expression.trim()}$`);
    })
    .join("");
}
