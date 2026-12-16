export type ParagraphAlignment = 'left' | 'center' | 'right' | 'justify';

export const alignmentMarker = (value: ParagraphAlignment) => `<span data-typebetter-align="${value}"></span>`;

export function splitAlignmentMarker(line: string): { marker: string; alignment?: ParagraphAlignment; body: string } {
	const match = /^<span data-typebetter-align="(left|center|right|justify)"><\/span>/.exec(line);
	return match ? { marker: match[0], alignment: match[1] as ParagraphAlignment, body: line.slice(match[0].length) }
		: { marker:'', body:line };
}
