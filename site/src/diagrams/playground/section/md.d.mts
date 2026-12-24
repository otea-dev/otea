export function escaped(text: string): string;
export function render(markdown: string): {
  title: string;
  body: string;
  headings: { id: string; text: string }[];
};
