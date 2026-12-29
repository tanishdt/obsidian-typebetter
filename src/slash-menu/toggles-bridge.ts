import type { App } from 'obsidian';
import type { SlashMenuItem } from './types';

/** Optional integration: no changes to settings, no vault reads, no plugin load-order dependency. */
export function getTogglesSlashItems(app: App): SlashMenuItem[] {
	try {
		const plugins = (app as unknown as { plugins?: { getPlugin?: (id: string) => unknown; plugins?: Record<string, unknown> } }).plugins;
		const plugin = (plugins?.getPlugin?.('toggles-for-obsidian') ?? plugins?.plugins?.['toggles-for-obsidian']) as {
			getToggleSlashEntries?: () => unknown;
		} | undefined;
		const entries = plugin?.getToggleSlashEntries?.();
		if (!Array.isArray(entries) || entries.length !== 7) return [];
		return Array.from({ length: 7 }, (_, level) => {
			const entry = entries[level];
			const expected = '- [!toggle' + (level ? '-h' + level : '') + '] ';
			const label = level ? 'H' + level + ' Toggle' : 'Toggle';
			if (!entry || entry.level !== level || entry.name !== label || entry.insert !== expected) {
				throw new Error('Unsupported Toggles slash command format');
			}
			return {
				id: 'tfo-toggle-' + level, label, section: 'basic' as const,
				icon: level ? 'heading-' + level : 'chevron-right',
				keywords: ['toggle', 'toggleh' + level, 'h' + level + 'toggle'],
				execute: ({ view, from, to }) => {
					const safeFrom = Math.max(0, Math.min(from, view.state.doc.length));
					const safeTo = Math.max(safeFrom, Math.min(to, view.state.doc.length));
					view.dispatch({
						changes: { from: safeFrom, to: safeTo, insert: expected },
						selection: { anchor: safeFrom + expected.length },
						userEvent: 'input',
					});
					view.focus();
				},
			};
		});
	} catch {
		return [];
	}
}

export function mergeTogglesSlashItems(base: SlashMenuItem[], extra: SlashMenuItem[], query: string): SlashMenuItem[] {
	if (!extra.length) return base;
	// Explicit "toggle" search shows the dedicated seven choices instead of
	// TypeBetter's older, different heading-fold and callout commands.
	const q = query.toLowerCase();
	if (/^tog(?:g(?:l(?:e.*)?)?)?$/.test(q) || /^h[1-6]toggle/.test(q)) {
		return [...extra, ...base.filter(item => !['toggle-h1','toggle-h2','toggle-h3','collapsible-callout'].includes(item.id))];
	}
	return [...extra, ...base];
}
