/** Document sizes are saved as points. Never accept arbitrary CSS from settings. */
export function parseDocumentSize(value: unknown): number | null {
	if (typeof value === 'string') {
		const match = /^(\d+(?:\.\d+)?)pt$/i.exec(value.trim());
		if (!match) return null;
		value = Number(match[1]);
	}
	return typeof value === 'number' && Number.isFinite(value) && value >= 4 && value <= 144
		? Math.round(value * 10) / 10 : null;
}

export function isSizeDocument(path: string): boolean {
	return /(?:\.md|\.canvas)$/i.test(path);
}

export function cleanDocumentSizes(data: unknown): Record<string, number> {
	const clean = Object.create(null) as Record<string, number>;
	if (!data || typeof data !== 'object' || Array.isArray(data)) return clean;
	for (const [path, value] of Object.entries(data)) {
		const size = parseDocumentSize(value);
		if (isSizeDocument(path) && size !== null) clean[path] = size;
	}
	return clean;
}

export function scaledHeading(value: string, level: number): string | null {
	// em and percent sizes already scale with the base. Fixed CSS units do not.
	return /^(?:\d+\.?\d*|\.\d+)(?:px|rem|pt)$/i.test(value.trim())
		? 'calc(var(--h' + level + '-size) * var(--typebetter-doc-size-ratio))' : null;
}
