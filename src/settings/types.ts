import { cleanDocumentSizes } from '../editor/document-size-values';
import {
	DEFAULT_HIGHLIGHT_COLOR,
	LEGACY_HIGHLIGHT_PALETTE,
	DEFAULT_TEXT_COLOR,
} from '../utils/constants';
import { CustomPalette } from '../palette/types';
import {
	BUILTIN_HIGHLIGHT_PALETTE_ID,
	BUILTIN_TEXT_PALETTE_ID,
	createDefaultPalettes,
	isValidColorValue,
	normalizeColorValue,
} from '../palette/palette-manager';
import { CustomFontItem } from '../fonts/types';
import { sanitizeToolbarCornerRadius } from '../ui/toolbar-appearance';

export interface InkwellSettings {
	defaultColor: string;
	defaultHighlightColor: string;
	toolbarEnabled: boolean;
	hideDuplicateSelectionToolbars: boolean;
	preferTypeBetterHotkeys: boolean;
	noteToolbarEnabled: boolean;
	documentFontSizes: Record<string, number>;
	experimentalTagNavigation: boolean;
	experimentalColorBoldSupport: boolean;
	slashMenuEnabled: boolean;

	// Exclusivity with Obsidian's native "Slash commands" core plugin
	/** The user explicitly chose Inkwell's slash menu (native menu off, or disabled with confirmation). */
	inkwellSlashChosen: boolean;
	/** Native state unreadable: the user confirmed having disabled the native menu manually. */
	nativeSlashManuallyConfirmed: boolean;
	/** The one-time "both menus active" notice has been shown. */
	slashConflictNoticeShown: boolean;

	// V1.1.0 — Palettes personnalisées
	palettes: CustomPalette[];
	recentColors: string[];
	recentHighlights: string[];
	favoriteColors: string[];
	favoriteHighlights: string[];
	activeTextPaletteId: string;
	activeHighlightPaletteId: string;

	// V1.2.0 — Polices personnelles
	customFonts: CustomFontItem[];

	// Prototype colonnes : 'notion' (Page sobre + blocs), 'widget' (Prototype A), ou 'callout' (Prototype B)
	columnPrototypeMode: 'notion' | 'callout' | 'widget';

	// Largeur de page pour les vues Markdown : 'standard' (respecte la longueur de ligne d'Obsidian) ou 'full' (pleine largeur avec marges confortables)
	pageWidthMode: 'standard' | 'full';

	// État des titres dépliants (H1-H3) par note : conserve de vrais titres Markdown '#' tout en mémorisant le caractère dépliant et l'état replié/déplié
	headingFoldStates?: Record<string, { isToggle?: boolean; collapsed?: boolean }>;

	// V1.4.0 — Toolbar presentation & style
	toolbarLayout: 'horizontal' | 'radial';
	toolbarStyle: 'classic' | 'liquid-glass' | 'glass-figma';
	toolbarReduceTransparency: boolean;
	// V2.0.0 — Custom corner radius of the toolbar container (0–23 px); null keeps the style's radius
	toolbarCornerRadius: number | null;
}

export const DEFAULT_SETTINGS: InkwellSettings = {
	defaultColor: DEFAULT_TEXT_COLOR,
	defaultHighlightColor: DEFAULT_HIGHLIGHT_COLOR,
	toolbarEnabled: true,
	hideDuplicateSelectionToolbars: true,
	preferTypeBetterHotkeys: true,
	noteToolbarEnabled: true,
	documentFontSizes: {},
	toolbarLayout: 'horizontal',
	toolbarStyle: 'classic',
	toolbarReduceTransparency: false,
	toolbarCornerRadius: null,
	experimentalTagNavigation: true,
	experimentalColorBoldSupport: true,
	slashMenuEnabled: true,
	inkwellSlashChosen: false,
	nativeSlashManuallyConfirmed: false,
	slashConflictNoticeShown: false,

	palettes: createDefaultPalettes(),
	recentColors: [],
	recentHighlights: [],
	favoriteColors: [],
	favoriteHighlights: [],
	activeTextPaletteId: BUILTIN_TEXT_PALETTE_ID,
	activeHighlightPaletteId: BUILTIN_HIGHLIGHT_PALETTE_ID,

	customFonts: [],
	columnPrototypeMode: 'notion',
	pageWidthMode: 'full',
	headingFoldStates: {},
};

/**
 * Validates loaded data, filling missing fields with defaults.
 * Preserves existing defaultColor and defaultHighlightColor.
 * Preserves explicit boolean choices for toolbar and tag navigation.
 * Validates and restores custom palettes, recents, and favorites.
 * If values are unrecognized or missing, falls back safely to default values.
 */
export function sanitizeSettings(loaded: unknown): InkwellSettings {
	if (!loaded || typeof loaded !== 'object') {
		return { ...DEFAULT_SETTINGS };
	}
	const data = loaded as Record<string, unknown>;
	const rawColor = typeof data.defaultColor === 'string' ? data.defaultColor.trim() : '';
	const rawHighlight =
		typeof data.defaultHighlightColor === 'string'
			? data.defaultHighlightColor.trim()
			: '';
	const rawToolbar =
		typeof data.toolbarEnabled === 'boolean'
			? data.toolbarEnabled
			: DEFAULT_SETTINGS.toolbarEnabled;
	const rawNav =
		typeof data.experimentalTagNavigation === 'boolean'
			? data.experimentalTagNavigation
			: DEFAULT_SETTINGS.experimentalTagNavigation;
	const rawBold =
		typeof data.experimentalColorBoldSupport === 'boolean'
			? data.experimentalColorBoldSupport
			: DEFAULT_SETTINGS.experimentalColorBoldSupport;
	const rawSlash =
		typeof data.slashMenuEnabled === 'boolean'
			? data.slashMenuEnabled
			: DEFAULT_SETTINGS.slashMenuEnabled;

	const readBool = (value: unknown, fallback: boolean): boolean =>
		typeof value === 'boolean' ? value : fallback;
	const inkwellSlashChosen = readBool(
		data.inkwellSlashChosen,
		DEFAULT_SETTINGS.inkwellSlashChosen,
	);
	const nativeSlashManuallyConfirmed = readBool(
		data.nativeSlashManuallyConfirmed,
		DEFAULT_SETTINGS.nativeSlashManuallyConfirmed,
	);
	const slashConflictNoticeShown = readBool(
		data.slashConflictNoticeShown,
		DEFAULT_SETTINGS.slashConflictNoticeShown,
	);

	// Palettes sanitization
	let palettes: CustomPalette[] = DEFAULT_SETTINGS.palettes;
	let upgradedLegacyPalette = false;
	if (Array.isArray(data.palettes) && data.palettes.length > 0) {
		const validList: CustomPalette[] = [];
		for (const p of data.palettes) {
			if (!p || typeof p !== 'object') continue;
			const pRec = p as Record<string, unknown>;
			const id = typeof pRec.id === 'string' && pRec.id.trim() ? pRec.id.trim() : '';
			const name = typeof pRec.name === 'string' && pRec.name.trim() ? pRec.name.trim() : '';
			const type = pRec.type === 'highlight' ? 'highlight' : 'text';
			if (!id || !name) continue;
			const builtIn = pRec.isBuiltIn === true
				? DEFAULT_SETTINGS.palettes.find((palette) => palette.id === id && palette.type === type)
				: undefined;
			const legacyName = id === BUILTIN_TEXT_PALETTE_ID ? 'Palette intégrée' : 'Surlignages intégrés';
			const legacyColors: Record<string, string> = {
				red: 'Rouge', yellow: 'Jaune', green: 'Vert', blue: 'Bleu',
				purple: 'Violet', gray: 'Gris', pink: 'Rose',
			};

			const colors = Array.isArray(pRec.colors)
				? pRec.colors
						.filter(
							(c) =>
								c &&
								typeof c === 'object' &&
								typeof (c as Record<string, unknown>).value === 'string' &&
								isValidColorValue((c as Record<string, unknown>).value as string),
						)
						.map((c, idx) => {
							const cRec = c as Record<string, unknown>;
							const val = (cRec.value as string).trim();
							const cId =
								typeof cRec.id === 'string' && cRec.id.trim()
									? cRec.id.trim()
									: `color-${idx + 1}`;
							const cName =
								typeof cRec.name === 'string' && cRec.name.trim()
									? cRec.name.trim()
									: val;
							const legacyColor = id === BUILTIN_HIGHLIGHT_PALETTE_ID
								? LEGACY_HIGHLIGHT_PALETTE.find((color) => color.id === cId) : undefined;
							const defaultColor = builtIn && (legacyColor ?? builtIn.colors.find((color) => color.id === cId));
							const wasUntouched = defaultColor && cName === legacyColors[cId]
								&& normalizeColorValue(defaultColor.value) === normalizeColorValue(val);
							return { id: cId, name: wasUntouched ? defaultColor.name : cName, value: val };
						})
				: [];

			// Upgrade only the untouched stock palette. A renamed, edited, reordered,
			// or partial palette stays exactly as the owner left it.
			const isStockHighlight = builtIn && id === BUILTIN_HIGHLIGHT_PALETTE_ID
				&& (name === builtIn.name || name === legacyName)
				&& colors.length === LEGACY_HIGHLIGHT_PALETTE.length
				&& LEGACY_HIGHLIGHT_PALETTE.every((old, i) => {
					const current = colors[i];
					return current?.id === old.id && current.name === old.name
						&& normalizeColorValue(current.value) === normalizeColorValue(old.value);
				});
			if (isStockHighlight) {
				validList.push({ ...builtIn, colors: builtIn.colors.map(color => ({ ...color })) });
				upgradedLegacyPalette = true;
				continue;
			}

			validList.push({
				id,
				name: builtIn && name === legacyName ? builtIn.name : name,
				type,
				isBuiltIn: Boolean(pRec.isBuiltIn),
				colors,
			});
		}
		if (validList.length > 0) {
			palettes = validList;
			const stock = DEFAULT_SETTINGS.palettes.find((palette) => palette.id === BUILTIN_HIGHLIGHT_PALETTE_ID);
			if (stock && !palettes.some(p => p.id === 'typebetter-vivid-markers'
				|| p.type === 'highlight' && p.colors.some(c => normalizeColorValue(c.value) === DEFAULT_HIGHLIGHT_COLOR))) {
				palettes.push({ ...stock, id: 'typebetter-vivid-markers', name: 'Vivid markers',
					colors: stock.colors.map(color => ({ ...color })) });
			}
		}
	}

	// Sanitize recent colors (max 10, valid, deduplicated)
	const sanitizeColorList = (list: unknown, maxLen = 10): string[] => {
		if (!Array.isArray(list)) return [];
		const res: string[] = [];
		const seen = new Set<string>();
		for (const item of list) {
			if (typeof item === 'string' && isValidColorValue(item)) {
				const norm = normalizeColorValue(item);
				if (!seen.has(norm)) {
					seen.add(norm);
					res.push(item.trim());
					if (res.length >= maxLen) break;
				}
			}
		}
		return res;
	};

	const recentColors = sanitizeColorList(data.recentColors, 10);
	const recentHighlights = sanitizeColorList(data.recentHighlights, 10);
	const favoriteColors = sanitizeColorList(data.favoriteColors, 100);
	const favoriteHighlights = sanitizeColorList(data.favoriteHighlights, 100);

	const activeTextPaletteId =
		typeof data.activeTextPaletteId === 'string' &&
		palettes.some((p) => p.id === data.activeTextPaletteId && p.type === 'text')
			? data.activeTextPaletteId
			: palettes.find((p) => p.type === 'text')?.id ?? BUILTIN_TEXT_PALETTE_ID;

	const activeHighlightPaletteId =
		typeof data.activeHighlightPaletteId === 'string' &&
		palettes.some((p) => p.id === data.activeHighlightPaletteId && p.type === 'highlight')
			? data.activeHighlightPaletteId
			: palettes.find((p) => p.type === 'highlight')?.id ?? BUILTIN_HIGHLIGHT_PALETTE_ID;

	// Validate defaultColor & defaultHighlightColor: must be valid color values, else fallback explicitly
	const defaultColor = isValidColorValue(rawColor) ? rawColor : DEFAULT_SETTINGS.defaultColor;
	const oldDefault = LEGACY_HIGHLIGHT_PALETTE[0]?.value ?? '';
	const hasStoredPalettes = Array.isArray(data.palettes) && data.palettes.length > 0;
	const useNewDefault = (upgradedLegacyPalette || !hasStoredPalettes)
		&& normalizeColorValue(rawHighlight) === normalizeColorValue(oldDefault);
	const defaultHighlightColor = !useNewDefault && isValidColorValue(rawHighlight)
		? rawHighlight
		: DEFAULT_SETTINGS.defaultHighlightColor;

	// Custom fonts sanitization
	let customFonts: CustomFontItem[] = [];
	if (Array.isArray(data.customFonts)) {
		customFonts = data.customFonts.filter((f) => {
			if (!f || typeof f !== 'object') return false;
			const r = f as Record<string, unknown>;
			return (
				typeof r.id === 'string' &&
				typeof r.name === 'string' &&
				typeof r.familyName === 'string' &&
				typeof r.relativePath === 'string'
			);
		}) as CustomFontItem[];
	}

	const rawMode =
		data.columnPrototypeMode === 'notion' ||
		data.columnPrototypeMode === 'widget' ||
		data.columnPrototypeMode === 'callout'
			? data.columnPrototypeMode
			: DEFAULT_SETTINGS.columnPrototypeMode;

	const rawPageWidth =
		data.pageWidthMode === 'standard' || data.pageWidthMode === 'full'
			? data.pageWidthMode
			: DEFAULT_SETTINGS.pageWidthMode;

	const rawHeadingFoldStates: Record<string, { isToggle?: boolean; collapsed?: boolean }> = {};
	if (data.headingFoldStates && typeof data.headingFoldStates === 'object') {
		for (const [k, v] of Object.entries(data.headingFoldStates as Record<string, unknown>)) {
			if (v && typeof v === 'object') {
				const rec = v as Record<string, unknown>;
				rawHeadingFoldStates[k] = {
					isToggle: Boolean(rec.isToggle),
					collapsed: Boolean(rec.collapsed),
				};
			}
		}
	}

	const toolbarLayout: 'horizontal' | 'radial' =
		data.toolbarLayout === 'radial' ? 'radial' : DEFAULT_SETTINGS.toolbarLayout;
	const toolbarStyle: 'classic' | 'liquid-glass' | 'glass-figma' =
		data.toolbarStyle === 'liquid-glass' || data.toolbarStyle === 'glass-figma'
			? data.toolbarStyle
			: DEFAULT_SETTINGS.toolbarStyle;
	const toolbarReduceTransparency =
		typeof data.toolbarReduceTransparency === 'boolean'
			? data.toolbarReduceTransparency
			: DEFAULT_SETTINGS.toolbarReduceTransparency;

	return {
		defaultColor,
		defaultHighlightColor,
		toolbarEnabled: rawToolbar,
		hideDuplicateSelectionToolbars: readBool(data.hideDuplicateSelectionToolbars, DEFAULT_SETTINGS.hideDuplicateSelectionToolbars),
		preferTypeBetterHotkeys: readBool(data.preferTypeBetterHotkeys, DEFAULT_SETTINGS.preferTypeBetterHotkeys),
		noteToolbarEnabled: readBool(data.noteToolbarEnabled, DEFAULT_SETTINGS.noteToolbarEnabled),
		documentFontSizes: cleanDocumentSizes(data.documentFontSizes),
		toolbarLayout,
		toolbarStyle,
		toolbarReduceTransparency,
		toolbarCornerRadius: sanitizeToolbarCornerRadius(data.toolbarCornerRadius),
		experimentalTagNavigation: rawNav,
		experimentalColorBoldSupport: rawBold,
		slashMenuEnabled: rawSlash,
		inkwellSlashChosen,
		nativeSlashManuallyConfirmed,
		slashConflictNoticeShown,
		palettes,
		recentColors,
		recentHighlights,
		favoriteColors,
		favoriteHighlights,
		activeTextPaletteId,
		activeHighlightPaletteId,
		customFonts,
		columnPrototypeMode: rawMode,
		pageWidthMode: rawPageWidth,
		headingFoldStates: rawHeadingFoldStates,
	};
}
