import { EditorSelection } from '@codemirror/state';
import { ViewPlugin } from '@codemirror/view';
import { Platform, type Hotkey } from 'obsidian';
import type TypeBetter from '../main';
import { toggleSelectionFormat, type InlineFormatType } from '../commands/inline-format';
import { PerDocumentAttachment } from '../ui/toolbar-windows';
import { toolbarSurfaceFromNode, type ToolbarSurface } from './toolbar-surface';

export const formatActions = [
	{type:'bold', name:'Toggle bold', key:'B'},
	{type:'italic', name:'Toggle italic', key:'I'},
	{type:'underline', name:'Toggle underline', key:'U'},
	{type:'strikethrough', name:'Toggle strikethrough', key:null},
] as const;

export type FormatHotkeyEvent = Pick<KeyboardEvent,'key'|'ctrlKey'|'metaKey'|'shiftKey'|'altKey'>;
export function matchesFormatHotkey(event: FormatHotkeyEvent, hotkey: Hotkey, mac: boolean): boolean {
	const key = event.key === ' ' ? 'space' : event.key.toLowerCase();
	if (typeof hotkey.key !== 'string' || !Array.isArray(hotkey.modifiers) || key !== hotkey.key.toLowerCase()) return false;
	const mods = new Set<string>(hotkey.modifiers);
	if (mods.delete('Mod')) mods.add(mac ? 'Meta' : 'Ctrl');
	return [...mods].every(mod => ['Ctrl','Meta','Shift','Alt'].includes(mod))
		&& event.ctrlKey === mods.has('Ctrl') && event.metaKey === mods.has('Meta')
		&& event.shiftKey === mods.has('Shift') && event.altKey === mods.has('Alt');
}

export function formatForHotkey(event: FormatHotkeyEvent, custom: Readonly<Record<string,Hotkey[]>>, enabled: boolean,
	mac: boolean, id = 'typebetter'): InlineFormatType | undefined {
	// Customized commands win over our virtual defaults, including a user-created conflict among these actions.
	for (const action of formatActions) {
		const bindings = custom[id+':toggle-'+action.type];
		if (Array.isArray(bindings) && bindings.some(binding => binding && matchesFormatHotkey(event,binding,mac))) return action.type;
	}
	if (!enabled) return;
	for (const action of formatActions) {
		if (!action.key || Array.isArray(custom[id+':toggle-'+action.type])) continue;
		if (matchesFormatHotkey(event,{modifiers:['Mod'],key:action.key},mac)) return action.type;
	}
	return undefined;
}

export function registerTypeBetterFormatHotkeys(plugin: TypeBetter): void {
	type Handler = (surface: ToolbarSurface) => void;
	const editorActions = new Map<string,Handler>();
	for (const action of formatActions) {
		plugin.addCommand({
			id:'toggle-'+action.type,
			name:action.name,
			editorCallback: editor => { toggleSelectionFormat(editor,plugin.tracker,action.type,plugin.app.workspace.getActiveFile()?.path ?? null); },
		});
	}
	// Existing command IDs stay unchanged. This read-only compatibility hook lets the same
	// Obsidian hotkey assignments reach Canvas editors that do not have a Markdown leaf.
	for (const [id, apply] of plugin.formatEditorActions) editorActions.set(plugin.manifest.id+':'+id, apply);
	const docs = new PerDocumentAttachment<Document>(doc => {
		const win = doc.defaultView;
		if (!win) return;
		plugin.registerDomEvent(win,'keydown', (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.isComposing || !(event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || /^F\d+$/.test(event.key))) return;
			const target = event.target as Node | null;
			const element = target?.nodeType === 1 ? target as Element : target?.parentElement;
			if (!element?.closest('.cm-content') || element.closest('.modal-container,.prompt')) return;
			const surface = toolbarSurfaceFromNode(element);
			if (!surface?.view.hasFocus || surface.view.state.selection.ranges.length !== 1) return;
			// Keep Ctrl/Cmd+A inside the focused Canvas editor; the surrounding
			// Canvas still handles its native select-all when no text editor is active.
			if (surface.canvas && event.key.toLowerCase() === 'a' && !event.shiftKey && !event.altKey
				&& (Platform.isMacOS ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) {
				event.preventDefault();
				event.stopImmediatePropagation();
				surface.view.dispatch({ selection: EditorSelection.single(0, surface.view.state.doc.length), userEvent: 'select' });
				surface.host.dispatchEvent(new Event('typebetter:canvas-editor-selection', { bubbles: true }));
				return;
			}
			const manager = (plugin.app as unknown as {hotkeyManager?: {customKeys?: Record<string,Hotkey[]>}}).hotkeyManager;
			const custom = manager?.customKeys ?? {};
			const format = formatForHotkey(event,custom,plugin.settings.preferTypeBetterHotkeys,Platform.isMacOS,plugin.manifest.id);
			const consume = () => { event.preventDefault(); event.stopImmediatePropagation(); };
			if (format) {
				if (event.repeat || toggleSelectionFormat(surface.editor,plugin.tracker,format,surface.path)) consume();
				return;
			}
			if (!surface.canvas) return;
			for (const [id,apply] of editorActions) {
				const bindings = custom[id];
				if (!Array.isArray(bindings) || !bindings.some(binding => binding && matchesFormatHotkey(event,binding,Platform.isMacOS))) continue;
				consume();
				if (!event.repeat) apply(surface);
				return;
			}
		}, {capture:true});
	});
	const workspace = plugin.app.workspace;
	docs.ensure(workspace.containerEl.doc);
	workspace.iterateAllLeaves(leaf => { docs.ensure(leaf.view.containerEl.doc); });
	plugin.registerEvent(workspace.on('window-open', (_win, window) => { docs.ensure(window.document); }));
	plugin.registerEditorExtension(ViewPlugin.define(view => {
		docs.ensure(view.dom.ownerDocument);
		return {};
	}));
}
