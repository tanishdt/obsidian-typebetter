import { HIGHLIGHT_PALETTE } from '../utils/constants';

/** The inline fallback also keeps exported Markdown/HTML readable in dark themes. */
export const VIVID_MARKER_INK = '#191622';
export const VIVID_MARKER_INK_STYLE = 'var(--typebetter-vivid-marker-ink, ' + VIVID_MARKER_INK + ')';

export function isVividMarker(background?: string | null): boolean {
	const norm = background?.trim().toLowerCase();
	return HIGHLIGHT_PALETTE.some(color => color.value.toLowerCase() === norm);
}

export function vividMarkerUsesInk(background?: string | null, appearance?: { thickness?: number; position?: number } | null): boolean {
	return isVividMarker(background) && (appearance?.thickness ?? 100) >= 100 && (appearance?.position ?? 0) <= 0;
}

export function isAutomaticMarkerInk(value?: string | null): boolean {
	return value?.replace(/\s+/g, '').toLowerCase() === VIVID_MARKER_INK_STYLE.replace(/\s+/g, '').toLowerCase();
}
