export interface CardBox {
	id: string;
	type?: string;
	file?: string;
	text?: string;
	x: number; y: number; width: number; height: number;
}

export interface CanvasCard {
	getData(): CardBox;
	resize(size: { width: number; height: number }): void;
	isEditing?: boolean;
	render?: () => void;
}

export interface ResizableCanvas {
	readonly?: boolean;
	nodes?: Map<string, CanvasCard>;
	requestSave?: () => void;
	getData?: () => unknown;
	pushHistory?: (data: unknown) => void;
}

function overlap(a: CardBox, b: CardBox): number {
	return Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x,b.x))
		* Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y,b.y));
}
function contains(a: CardBox, b: CardBox): boolean {
	return a.x <= b.x && a.y <= b.y && a.x + a.width >= b.x + b.width && a.y + a.height >= b.y + b.height;
}
export function isPlainTextCard(box: CardBox): boolean {
	if (box.type !== 'text' || typeof box.text !== 'string') return false;
	const text = box.text;
	// Any fenced language may contain a chart, widget or the Note Divider.
	return !/(?:^|\n)[ \t>]*(?:`{3,}|~{3,}|\$\$|\\\[|(?:[-*+] |\d+\. )\s*(?:`{3,}|~{3,}))/m.test(text)
		&& !/!\[|<\/?[a-z][\w-]*(?:\s|\/?>)|^\s*\|?.*?:?-{3,}:?\s*\|/im.test(text);
}
function mayContainText(box: CardBox): boolean {
	return box.type === 'text' || (box.type === 'file' && /\.md$/i.test(box.file ?? ''));
}

export function planCardResize(boxes: CardBox[], factor: number): {updates: CardBox[]; skipped: number; protectedCards: number} {
	const updates: CardBox[] = [];
	let skipped = 0;
	let protectedCards = 0;
	if (!Number.isFinite(factor) || factor <= 0 || Math.abs(factor-1) < 0.00001) return { updates, skipped, protectedCards };
	const current = new Map(boxes.map(box => [box.id, box]));
	for (const box of boxes) {
		if (!mayContainText(box)) continue;
		if (!isPlainTextCard(box)) { protectedCards++; continue; }
		const next = {...box, width: Math.max(40, Math.round(box.width * factor)), height: Math.max(40, Math.round(box.height * factor))};
		if (next.width === box.width && next.height === box.height) continue;
		const blocked = boxes.some(original => {
			if (original.id === box.id) return false;
			if (original.type === 'group') return contains(original, box) && !contains(original,next);
			const neighbor = current.get(original.id) ?? original;
			return overlap(next,neighbor) > overlap(box,neighbor);
		});
		if (blocked) { skipped++; continue; }
		current.set(box.id,next);
		updates.push(next);
	}
	return { updates, skipped, protectedCards };
}

export function resizeTextCards(canvas: ResizableCanvas | undefined, factor: number): { resized: number; skipped: number; protectedCards: number } {
	if (!Number.isFinite(factor) || factor <= 0 || Math.abs(factor-1) < 0.00001) return { resized: 0, skipped: 0, protectedCards: 0 };
	if (factor > 3) throw new Error('That font change is too large for a safe bulk resize. Resize those cards manually.');
	if (!canvas?.nodes || typeof canvas.requestSave !== 'function' || canvas.readonly) {
		throw new Error('This Canvas is read-only or card resizing is unavailable.');
	}
	const nodes = new Map<string, CanvasCard>();
	const boxes = [...canvas.nodes.values()].map(node => {
		const box = node.getData();
		if (!box.id || ![box.x,box.y,box.width,box.height].every(Number.isFinite) || box.width <= 0 || box.height <= 0) {
			throw new Error('A card could not be read safely. No cards were resized.');
		}
		nodes.set(box.id,node);
		return box;
	});
	const old = new Map(boxes.map(box => [box.id,box]));
	const {updates,skipped,protectedCards} = planCardResize(boxes,factor);
	if (!updates.length) return { resized: 0, skipped, protectedCards };
	// Preflight every card before changing any live geometry.
	for (const box of updates) {
		const node = nodes.get(box.id);
		if (!node || typeof node.resize !== 'function' || node.isEditing === true) {
			throw new Error('Finish editing the Canvas card before resizing cards.');
		}
	}
	const applied: CardBox[] = [];
	try {
		for (const box of updates) {
			const prior = old.get(box.id);
			const node = nodes.get(box.id);
			if (!node || !prior) throw new Error('A Canvas card disappeared.');
			applied.push(prior);
			node.resize({width:box.width,height:box.height});
			node.render?.();
		}
		if (typeof canvas.pushHistory === 'function' && typeof canvas.getData === 'function') canvas.pushHistory(canvas.getData());
		canvas.requestSave();
	} catch (error) {
		for (const box of applied.reverse()) {
			try { const node = nodes.get(box.id); node?.resize({width:box.width,height:box.height}); node?.render?.(); } catch { /* Best-effort rollback. */ }
		}
		canvas.requestSave();
		throw error;
	}
	return { resized: updates.length, skipped, protectedCards };
}
