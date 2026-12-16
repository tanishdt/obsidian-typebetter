import { applyParagraphAlignment, canAlignParagraphSelection } from '../commands/paragraph-alignment';
import { applyMultiLineFormat, multiLineFormatting, multiLineSegments } from '../commands/multi-line-format';
import { isVividMarker, VIVID_MARKER_INK } from '../format/vivid-marker';
import { applyCanvasCardFormat, canvasFormattingState } from '../commands/canvas-card-format';
import { SelectionToolbarCompat } from './selection-toolbar-compat';
import { addWholeDocumentCheckbox, type CanvasView } from './document-size';
import { parseDocumentSize } from '../editor/document-size-values';
import { ViewPlugin, type EditorView } from '@codemirror/view';
import { clearTypingStyle, readTypingStyle, setTypingStyle, type TypingStyle } from '../editor/typing-style';
import { toolbarPortalDocument, toolbarSurfaceFromNode, toolbarSurfaceInDocument, toToolbarPortalRect, type ToolbarSurface } from '../editor/toolbar-surface';
import {
	Editor,
	MarkdownView,
	Notice,
	setIcon,
	setTooltip,
} from 'obsidian';
import type InkwellPlugin from '../main';
import { PerDocumentAttachment, relocateToDocument } from './toolbar-windows';
import { applyToolbarAppearance } from './toolbar-appearance';
import { clearInkwellFormatting } from '../commands/clear-styles';
import {
	CapturedEditorSelection,
	applyLineChange,
	captureSelectionState,
} from '../commands/selection-state';
import {
	applyColorToCapturedRange,
	setSelectionColor,
} from '../commands/text-color';
import {
	applyHighlightToCapturedRange,
	removeHighlightAppearanceFromCapturedRange,
	setSelectionHighlight,
} from '../commands/text-highlight';
import { applySizeToCapturedRange } from '../commands/text-size';
import { applyFontFamilyToCapturedRange } from '../commands/font-family';
import { applyHeadingToCapturedRange, getLineHeadingLevel } from '../commands/heading';
import { loadAllCustomFonts, loadFontItemIntoDocument } from '../fonts/font-manager';
import { EmbedSelectionTracker } from '../editor/embed-selection';
import { HighlightAppearance, parseLine, transformLine, OperationType } from '../format/color-spans';
import { getLineSyntaxInfo } from '../format/syntax-helper';
import {
	COMMON_PT_SIZES,
	HEADING_OPTIONS,
} from '../utils/constants';
import {
	analyzeSelectionFormatting,
	FormatType,
} from '../format/markdown-formats';
import { addRecentColor } from '../palette/palette-manager';
import { evaluateColorContrast, resolveEffectiveThemeBackground } from '../palette/contrast';
import {
	calculatePopoverPosition,
	calculateToolbarPosition,
	Rect,
} from './toolbar-positioning';
import {
	CustomColorPickerModal,
	SaveToPaletteConfig,
} from './custom-color-modal';
import { isFormattingSpan } from '../editor/tag-navigation/simple-spans';

export type SelectionSupportStatus =
	| { type: 'valid'; captured: CapturedEditorSelection }
	| { type: 'disabled'; reason: 'link' | 'unmarked_span' | 'protected'; explanation: string; captured: CapturedEditorSelection }
	| { type: 'hidden' };

export class FloatingToolbarManager {
	private plugin: InkwellPlugin;
	private tracker: EmbedSelectionTracker;
	private toolbarEl: HTMLElement | null = null;
	private popoverEl: HTMLElement | null = null;
	private activePopover: 'color' | 'highlight' | 'size' | 'font' | 'cleanup' | 'alignment' | null = null;
	private activePaletteTab: 'palette' | 'favorites' | 'recents' = 'palette';

	private capturedSelection: CapturedEditorSelection | null = null;
	private currentEditor: Editor | null = null;
	private currentFilePath: string | null = null;
	private defaultSizeScope?: { input: HTMLInputElement; path: string };
	private surface: ToolbarSurface | undefined;
	private dismissedEditor: Editor | null = null;

	private dismissedKey: string | null = null;
	private isMouseDown = false;
	private buttons: HTMLButtonElement[] = [];
	private sizeButton?: HTMLButtonElement;
	private alignmentButton?: HTMLButtonElement;
	private formatButtons: Partial<Record<FormatType, HTMLButtonElement>> = {};
	private focusedButtonIndex = 0;
	private isDestroyed = false;
	private readonly selectionToolbarCompat = new SelectionToolbarCompat();
	private pinnedEvents: AbortController | null = null;
	
	constructor(plugin: InkwellPlugin, tracker: EmbedSelectionTracker, private noteView?: MarkdownView, private canvasView?: CanvasView) {
		this.plugin = plugin;
		this.tracker = tracker;
		this.buildToolbarDOM();
		if (this.pinnedView) this.registerPinnedListeners();
		else this.registerListeners();
	}

	private get pinnedView(): MarkdownView | CanvasView | undefined { return this.canvasView ?? this.noteView; }

	private getCanvasSurface(doc: Document, eventTarget?: EventTarget | null): ToolbarSurface | undefined {
		const root = this.canvasView?.contentEl;
		const active = toolbarSurfaceInDocument(doc, eventTarget);
		if (!root) return undefined;
		if (active?.canvas && root.contains(active.host)) return active;
		// Keyboard focus may be on the toolbar, not the editor it just formatted.
		if (this.controlsHaveFocus() && this.surface?.view.dom.isConnected
			&& !this.surface.view.state.readOnly && root.contains(this.surface.host)) return this.surface;
		return undefined;
	}

	private buildToolbarDOM(): void {
		// Main window document, not whichever window is active while the plugin loads
		// (e.g. a popout during an in-session update). It is moved on demand to the
		// editor's window in update().
		const doc = this.pinnedView?.contentEl?.ownerDocument ?? this.plugin.app.workspace.containerEl.doc;
		this.toolbarEl = doc.createElement('div');
		this.toolbarEl.className = this.pinnedView
			? 'inkwell-floating-toolbar typebetter-note-toolbar'
			: 'inkwell-floating-toolbar typebetter-selection-toolbar is-hidden';
		this.toolbarEl.setAttribute('role', 'toolbar');
		if (this.canvasView) this.toolbarEl.classList.add('typebetter-canvas-toolbar');
		this.toolbarEl.setAttribute('aria-label', this.canvasView ? 'TypeBetter Canvas formatting'
			: this.noteView ? 'TypeBetter note formatting' : 'TypeBetter selection formatting');
		const brand = doc.createElement('span');
		brand.className = 'typebetter-toolbar-brand';
		brand.textContent = 'TypeBetter';
		this.toolbarEl.appendChild(brand);
		if (this.canvasView) {
			const sizeButton = doc.createElement('button');
			sizeButton.className = 'typebetter-canvas-default-size';
			sizeButton.type = 'button';
			sizeButton.setText('Text size');
			sizeButton.setAttribute('aria-label', 'Default Canvas text size');
			sizeButton.addEventListener('click', event => {
				event.stopPropagation();
				if (!this.canvasView) return;
				const surface = this.getCanvasSurface(doc);
				if (surface && !surface.view.state.selection.main.empty) {
					this.update(doc);
					if (this.capturedSelection?.hasSelection && this.sizeButton && !this.sizeButton.disabled) this.togglePopover('size');
					return;
				}
				this.plugin.documentSizeManager.openCanvasTextSize(this.canvasView, surface?.view);
			});
			this.toolbarEl.appendChild(sizeButton);
			for (const type of ['pointerdown', 'mousedown', 'touchstart', 'dblclick']) {
				this.toolbarEl.addEventListener(type, event => event.stopPropagation());
			}
		}

		// Decorative material layers (visible only with the "glass-figma" style).
		// Order matters: Fill + Shadow below, Glass Effect above; both ignore pointer events.
		for (const layerClass of ['inkwell-glass-fill-layer', 'inkwell-glass-effect-layer']) {
			const layer = doc.createElement('div');
			layer.className = `inkwell-glass-layer ${layerClass}`;
			layer.setAttribute('aria-hidden', 'true');
			this.toolbarEl.appendChild(layer);
		}

		// Prevent mousedown from collapsing DOM selection or blurring editor
		this.toolbarEl.addEventListener('mousedown', (e) => {
			e.preventDefault();
		});

		this.toolbarEl.addEventListener('keydown', (e) => {
			this.handleToolbarKeyDown(e);
		});

		// Group 1: Text formatting (Bold, Italic, Underline, Strikethrough)
		const grpFormat = this.createGroup('Text formatting');
		const btnBold = this.createButton(
			'lucide-bold',
			'Bold',
			() => this.executeToggleFormat('bold'),
			grpFormat,
		);
		const btnItalic = this.createButton(
			'lucide-italic',
			'Italic',
			() => this.executeToggleFormat('italic'),
			grpFormat,
		);
		const btnUnderline = this.createButton(
			'lucide-underline',
			'Underline',
			() => this.executeToggleFormat('underline'),
			grpFormat,
		);
		const btnStrikethrough = this.createButton(
			'lucide-strikethrough',
			'Strikethrough',
			() => this.executeToggleFormat('strikethrough'),
			grpFormat,
		);
		this.formatButtons = {
			bold: btnBold,
			italic: btnItalic,
			underline: btnUnderline,
			strikethrough: btnStrikethrough,
		};

		this.addSeparator();

		// Group 2: Inkwell styles (Color, Highlight, Size, Font)
		const grpStyles = this.createGroup('Styles');
		const btnColor = this.createButton(
			'lucide-palette',
			'Text color',
			() => this.togglePopover('color'),
			grpStyles,
		);
		const btnHighlight = this.createButton(
			'lucide-highlighter',
			'Highlight',
			() => this.togglePopover('highlight'),
			grpStyles,
		);
		const btnSize = this.createButton(
			'lucide-type',
			'Size and headings',
			() => this.togglePopover('size'),
			grpStyles,
		);
		this.sizeButton = btnSize;
		const btnFontFamily = this.createButton(
			'lucide-case-sensitive',
			'Font family',
			() => this.togglePopover('font'),
			grpStyles,
		);

		this.addSeparator();

		// Group 3: Contextual edit
		const grpEdit = this.createGroup('Edit text');
		const btnEditText = this.createButton(
			'lucide-pencil',
			'Edit styled text',
			() => {
				if (this.currentEditor) {
					this.plugin.editPopover.open(this.currentEditor, btnEditText);
				}
			},
			grpEdit,
		);

		this.addSeparator();

		// Group 4: Cleanup
		const grpCleanup = this.createGroup('Clear formatting');
		const btnCleanupMenu = this.createButton(
			'lucide-eraser',
			'Remove color or highlight',
			() => this.togglePopover('cleanup'),
			grpCleanup,
		);
		const btnClearAll = this.createButton(
			'lucide-remove-formatting',
			'Clear TypeBetter formatting',
			() => this.executeClearAll(),
			grpCleanup,
		);

		this.alignmentButton = this.createButton(
			'lucide-align-center', 'Alignment', () => this.togglePopover('alignment'), grpStyles,
		);
		this.alignmentButton.setAttribute('aria-haspopup', 'menu');
		this.alignmentButton.setAttribute('aria-expanded', 'false');

		this.buttons = [
			btnBold,
			btnItalic,
			btnUnderline,
			btnStrikethrough,
			btnColor,
			btnHighlight,
			btnSize,
			btnFontFamily,
			btnEditText,
			btnCleanupMenu,
			btnClearAll,
			this.alignmentButton,
		];

		this.updateRovingTabIndex(0);
		this.applyThemeClasses();
		if (this.pinnedView) this.mountRibbon();
		else doc.body.appendChild(this.toolbarEl);
	}

	private createGroup(label: string): HTMLElement {
		const grp = (this.toolbarEl?.ownerDocument ?? activeWindow.document).createElement('div');
		grp.className = 'inkwell-toolbar-group';
		grp.setAttribute('role', 'group');
		grp.setAttribute('aria-label', label);
		this.toolbarEl?.appendChild(grp);
		return grp;
	}

	private createButton(
		iconId: string,
		title: string,
		onClick: () => void,
		container?: HTMLElement,
	): HTMLButtonElement {
		const btn = (this.toolbarEl?.ownerDocument ?? activeWindow.document).createElement('button');
		btn.className = 'inkwell-toolbar-btn';
		btn.setAttribute('type', 'button');
		btn.setAttribute('aria-label', title);
		btn.setAttribute('tabindex', '-1');
		btn.dataset.defaultTitle = title;
		setIcon(btn, iconId);
		setTooltip(btn, title);

		btn.addEventListener('click', (e) => {
			e.stopPropagation();
			if (this.pinnedView) this.update(this.toolbarEl?.ownerDocument);
			if (!btn.disabled) {
				onClick();
			}
		});

		(container ?? this.toolbarEl)?.appendChild(btn);
		return btn;
	}

	private addSeparator(): void {
		const sep = (this.toolbarEl?.ownerDocument ?? activeWindow.document).createElement('div');
		sep.className = 'inkwell-toolbar-separator';
		sep.setAttribute('role', 'separator');
		this.toolbarEl?.appendChild(sep);
	}

	private updateRovingTabIndex(newIndex: number): void {
		this.focusedButtonIndex = Math.max(0, Math.min(newIndex, this.buttons.length - 1));
		this.buttons.forEach((btn, idx) => {
			btn.tabIndex = idx === this.focusedButtonIndex ? 0 : -1;
		});
	}

	/** Re-attach if Obsidian rebuilt this note's editing view. */
	public mountRibbon(): void {
		if (!this.pinnedView || !this.toolbarEl) return;
		const host = this.canvasView?.contentEl ?? this.noteView?.contentEl.querySelector('.markdown-source-view');
		if (!host) return;
		if (this.canvasView) host.classList.add('typebetter-canvas-ribbon-host');
		if (this.toolbarEl.parentElement !== host) host.prepend(this.toolbarEl);
	}

	private registerPinnedListeners(): void {
		const doc = this.toolbarEl?.ownerDocument;
		const root = this.pinnedView?.contentEl;
		if (!doc || !root) return;
		this.pinnedEvents = new AbortController();
		const { signal } = this.pinnedEvents;
		const refresh = () => {
			if (this.popoverEl) return;
			if (this.canvasView || (doc.activeElement && root.contains(doc.activeElement))) this.update(doc);
		};
		doc.addEventListener('selectionchange', refresh, { signal });
		root.addEventListener('focusin', refresh, { signal });
		if (this.canvasView) root.addEventListener('typebetter:canvas-editor-selection', refresh, { signal });
		root.addEventListener('pointerup', refresh, { signal });
		doc.addEventListener('pointerdown', (event) => {
			const node = event.target as Node;
			if (!this.toolbarEl?.contains(node) && !this.popoverEl?.contains(node)) {
				this.closePopover();
				if (this.canvasView && !root.contains(node)) this.hide();
			}
		}, { signal });
		doc.defaultView?.addEventListener('resize', () => this.reposition(), { signal, passive: true });
		this.update(doc);
	}

	private registerListeners(): void {
		const workspace = this.plugin.app.workspace;
		const windows = new PerDocumentAttachment<Document>((doc) => {
			const win = doc.defaultView;
			this.plugin.registerDomEvent(doc, 'selectionchange', () => {
				if (!this.isMouseDown && !this.controlsHaveFocus()) this.update(doc);
			});
			this.plugin.registerDomEvent(doc, 'pointerdown', (event) => {
				const target = event.target as Node;
				if (this.toolbarEl?.contains(target) || this.popoverEl?.contains(target)) return;
				this.isMouseDown = event.pointerType === 'mouse';
				this.dismissedKey = null;
				this.closePopover();
			});
			this.plugin.registerDomEvent(doc, 'pointerup', (event) => {
				this.isMouseDown = false;
				const target = event.target as Node;
				if (this.toolbarEl?.contains(target) || this.popoverEl?.contains(target)) return;
				if (!this.controlsHaveFocus()) this.update(doc, event.target);
			});
			this.plugin.registerDomEvent(doc, 'pointercancel', () => { this.isMouseDown = false; });
			if (win) {
				this.plugin.registerDomEvent(win, 'scroll', () => this.reposition(), { capture: true, passive: true });
				this.plugin.registerDomEvent(win, 'resize', () => this.reposition(), { passive: true });
			}
		});
		windows.ensure(workspace.containerEl.doc);
		workspace.iterateAllLeaves((leaf) => { windows.ensure(leaf.view.containerEl.doc); });
		this.plugin.registerEvent(workspace.on('window-open', (_workspaceWindow, win) => { windows.ensure(win.document); }));
		this.plugin.registerEvent(workspace.on('file-open', () => this.hide()));
		this.plugin.registerEvent(workspace.on('active-leaf-change', () => this.hide()));

		// CodeMirror selection is authoritative in Canvas cards and keyboard selection;
		// it need not be accompanied by a top-level DOM selectionchange.
		this.plugin.registerEditorExtension(ViewPlugin.define(view => {
			const doc = view.dom.ownerDocument;
			windows.ensure(doc);
			return {
				update: (event) => {
					if (!(event.selectionSet || event.focusChanged || event.docChanged) || this.isMouseDown) return;
					queueMicrotask(() => {
						if (view.dom.isConnected && view.hasFocus && !this.controlsHaveFocus()) this.update(doc, view.dom);
					});
				},
				destroy: () => {
					if (this.surface?.view === view) this.hide();
				},
			};
		}));
	}

	private controlsHaveFocus(): boolean {
		const active = this.toolbarEl?.ownerDocument.activeElement;
		return !!active && !!(this.toolbarEl?.contains(active) || this.popoverEl?.contains(active));
	}

	public isVisible(): boolean {
		return !!this.toolbarEl && !this.toolbarEl.classList.contains('is-hidden');
	}

	public focus(): void {
		if (!this.isVisible() || this.buttons.length === 0) {
			new Notice('The TypeBetter selection toolbar is not visible.');
			return;
		}
		const targetBtn = this.buttons[this.focusedButtonIndex] ?? this.buttons[0];
		targetBtn?.focus();
	}

	public onSettingChanged(): void {
		this.applyThemeClasses();
		if (this.pinnedView ? !this.plugin.settings.noteToolbarEnabled : !this.plugin.settings.toolbarEnabled) {
			this.hide();
		} else {
			this.update();
		}
	}

	public applyThemeClasses(): void {
		if (!this.toolbarEl || this.pinnedView) return;
		const isLiquidGlass = this.plugin.settings.toolbarStyle === 'liquid-glass';
		const reduceTransparency = this.plugin.settings.toolbarReduceTransparency;

		// Same rules as the settings preview (style classes + custom corner radius).
		applyToolbarAppearance(this.toolbarEl, this.plugin.settings);

		if (this.popoverEl) {
			this.popoverEl.classList.toggle('inkwell-theme-liquid-glass', isLiquidGlass);
			this.popoverEl.classList.toggle('inkwell-reduce-transparency', reduceTransparency);
		}
	}

	/**
	 * Returns a static copy of the toolbar markup for the settings preview, created in `doc`.
	 * importNode copies no event listeners: the copy cannot run any toolbar action.
	 * Runtime state (position, visibility, selection states, compact mode) is stripped.
	 */
	public createPreviewTemplate(doc: Document): HTMLElement | null {
		if (!this.toolbarEl) return null;
		const clone = doc.importNode(this.toolbarEl, true);
		clone.removeAttribute('style');
		clone.classList.remove('is-hidden', 'is-compact');
		clone.setAttribute('aria-label', 'Toolbar preview');
		clone.querySelectorAll('button').forEach((btn) => {
			btn.type = 'button';
			btn.disabled = false;
			btn.classList.remove('is-active', 'is-mixed', 'is-disabled');
			if (btn.hasAttribute('aria-pressed')) btn.setAttribute('aria-pressed', 'false');
		});
		return clone;
	}

	public hide(): void {
		this.selectionToolbarCompat.stop();
		this.closePopover();
		if (this.toolbarEl) {
			if (!this.pinnedView) this.toolbarEl.classList.add('is-hidden');
		}
		this.capturedSelection = null;
		this.currentEditor = null;
		this.currentFilePath = null;
		this.surface = undefined;
	}

	public destroy(): void {
		this.isDestroyed = true;
		this.pinnedEvents?.abort();
		this.canvasView?.contentEl?.classList.remove('typebetter-canvas-ribbon-host');
		this.hide();
		this.toolbarEl?.remove();
		this.popoverEl?.remove();
		this.toolbarEl = null;
		this.popoverEl = null;
	}

	public update(doc = activeWindow.document, eventTarget?: EventTarget | null): void {
		if (this.isDestroyed || !(this.pinnedView ? this.plugin.settings.noteToolbarEnabled : this.plugin.settings.toolbarEnabled)) {
			this.hide();
			return;
		}

		const validation = this.validateCurrentSelection(doc, eventTarget);
		if (validation.type === 'hidden') {
			this.hide();
			if (this.pinnedView) this.buttons.forEach((button) => {
				button.disabled = true;
				button.removeAttribute('aria-pressed');
				button.classList.remove('is-active', 'is-mixed');
				setTooltip(button, this.canvasView ? 'Edit a Canvas text card first' : 'Select text in this note first');
			});
			return;
		}

		const selKey = `${validation.captured.filePath}:${validation.captured.lineNo}:${validation.captured.fromCh}-${validation.captured.targetToLine}:${validation.captured.toCh}`;
		if (!this.pinnedView && this.dismissedKey && this.dismissedKey === selKey && this.dismissedEditor === validation.captured.editor) {
			// User dismissed the toolbar for this exact selection range via Escape
			return;
		}
		if (this.dismissedKey && (this.dismissedKey !== selKey || this.dismissedEditor !== validation.captured.editor)) {
			this.dismissedKey = null;
		}

		this.capturedSelection = validation.captured;
		this.currentEditor = validation.captured.editor;
		this.currentFilePath = validation.captured.filePath;

		// Show the toolbar in the window of the editor holding the selection.
		const editorDoc = this.surface ? toolbarPortalDocument(this.surface.view.dom.ownerDocument)
			: this.plugin.app.workspace.getActiveViewOfType(MarkdownView)?.containerEl.doc;
		if (!this.pinnedView && this.toolbarEl && relocateToDocument(this.toolbarEl, editorDoc)) {
			this.closePopover();
		}

		this.applyButtonStates(validation);
		this.toolbarEl?.classList.remove('is-hidden');
		if (!this.pinnedView && this.surface && validation.type === 'valid' && this.plugin.settings.hideDuplicateSelectionToolbars) {
			this.selectionToolbarCompat.start(this.surface);
		} else {
			this.selectionToolbarCompat.stop();
		}
		this.reposition();
	}

	private validateCurrentSelection(doc: Document, eventTarget?: EventTarget | null): SelectionSupportStatus {
		const leaf = this.noteView ?? (this.canvasView ? null : this.plugin.app.workspace.getActiveViewOfType(MarkdownView));
		this.surface = this.canvasView ? this.getCanvasSurface(doc, eventTarget)
			: this.noteView ? toolbarSurfaceFromNode(this.noteView.contentEl.querySelector('.cm-editor'))
				: toolbarSurfaceInDocument(doc, eventTarget);
		if (!this.surface && (!leaf || leaf.getMode() !== 'source')) return { type: 'hidden' };
		const editor = this.surface?.editor ?? leaf?.editor;
		if (!editor) return { type: 'hidden' };
		// Canvas text cards can own an editor without opening a Markdown leaf.
		const path = this.surface?.path ?? (this.surface?.canvas ? null : leaf?.file?.path ?? null);
		const captured = captureSelectionState(editor, this.tracker, path);

		if (!captured.hasSelection && !this.pinnedView) return { type: 'hidden' };

		if (captured.wholeCanvasText !== undefined) return { type: 'valid', captured };
		if (captured.multiLine) return multiLineFormatting(captured.multiLine).hasProse
			? { type: 'valid', captured }
			: { type: 'disabled', reason: 'protected', explanation: 'Select text outside code, equations or protected Markdown.', captured };
		if (captured.lineNo !== captured.targetToLine) return { type: 'hidden' };

		// Check links
		const view = (editor as Editor & { cm?: { state: { doc: { line: (n: number) => { from: number; to: number } } } } }).cm;
		if (view) {
			const lineObj = view.state.doc.line(captured.lineNo + 1);
			const syntax = getLineSyntaxInfo(view as never, lineObj.from, lineObj.to);
			const crossesLink =
				syntax.wikilinks.some((w) => captured.toCh > w.from && captured.fromCh < w.to) ||
				syntax.links.some((l) => captured.toCh > l.from && captured.fromCh < l.to);

			if (crossesLink) {
				return {
					type: 'disabled',
					reason: 'link',
					explanation: 'TypeBetter cannot format links.',
					captured,
				};
			}
		}

		// Check unmarked spans
		const parsed = parseLine(captured.lineText);
		const minRaw = Math.min(captured.fromCh, captured.toCh);
		const maxRaw = Math.max(captured.fromCh, captured.toCh);

		for (const seg of parsed) {
			if (seg.isUnmarked) {
				const attrMatch = seg.raw?.match(/<span\b([^>]*)>/i);
				if (attrMatch) {
					const { isFormatting } = isFormattingSpan(attrMatch[1] ?? '');
					if (isFormatting) {
						// Compatible legacy formatting span without data-inkwell="1": supported by Inkwell
						continue;
					}
				}
				const rawHit = maxRaw > seg.rawStart && minRaw < seg.rawEnd;
				const contentHit =
					captured.toCh > seg.contentStart &&
					captured.fromCh < seg.contentStart + seg.text.length;
				if (rawHit || contentHit) {
					return {
						type: 'disabled',
						reason: 'unmarked_span',
						explanation:
							'The selection overlaps an unmanaged HTML tag. Use the Adopt legacy formatting command first.',
						captured,
					};
				}
			}
		}

		return { type: 'valid', captured };
	}

	private applyButtonStates(validation: SelectionSupportStatus): void {
		if (validation.type === 'disabled') {
			this.buttons.forEach((btn) => {
				btn.disabled = true;
				btn.classList.add('is-disabled');
				setTooltip(btn, validation.explanation);
			});
			this.closePopover();
		} else if (validation.type === 'valid') {
			const whole = validation.captured.wholeCanvasText;
			const allowed = [this.sizeButton, ...Object.values(this.formatButtons)];
			this.buttons.forEach((btn) => {
				const title = btn.dataset.defaultTitle ?? '';
				const disabled = btn === this.alignmentButton ? !canAlignParagraphSelection(validation.captured)
					: (whole !== undefined && !allowed.includes(btn))
						|| (!!validation.captured.multiLine && title === 'Edit styled text');
				btn.disabled = disabled;
				btn.classList.toggle('is-disabled', disabled);
				btn.setAttribute('aria-label', title);
				setTooltip(btn, disabled ? (btn === this.alignmentButton ? 'Select part of a plain Markdown paragraph' : 'Select a smaller passage to use this option') : title);
			});

			const fmt = whole !== undefined ? canvasFormattingState(whole) : validation.captured.multiLine
				? multiLineFormatting(validation.captured.multiLine).state : analyzeSelectionFormatting(
				validation.captured.lineText,
				validation.captured.fromCh,
				validation.captured.toCh,
			);
			const formatTypes: FormatType[] = ['bold', 'italic', 'underline', 'strikethrough'];
			for (const f of formatTypes) {
				const btn = this.formatButtons[f];
				if (!btn) continue;
				const typing = this.getTypingView();
				const st = typing ? (readTypingStyle(typing)[f] ? 'all' : 'none') : fmt[f];
				btn.setAttribute('aria-pressed', st === 'all' ? 'true' : st === 'mixed' ? 'mixed' : 'false');
				btn.classList.toggle('is-active', st === 'all');
				btn.classList.toggle('is-mixed', st === 'mixed');
			}
		}
	}

	private reposition(): void {
		if (!this.toolbarEl || !this.currentEditor) return;
		if (this.pinnedView) {
			const win = this.toolbarEl.ownerDocument.defaultView;
			if (win) this.repositionPopover({ top: 0, left: 0, right: win.innerWidth, bottom: win.innerHeight, width: win.innerWidth, height: win.innerHeight });
			return;
		}

		const doc = this.toolbarEl.ownerDocument;
		const win = doc.defaultView;
		if (!win || !this.capturedSelection) return;

		const sourceCm = this.surface?.view ?? (this.currentEditor as Editor & { cm?: import('@codemirror/view').EditorView }).cm;
		const sourceDoc = sourceCm?.dom.ownerDocument ?? doc;
		const content = sourceCm?.contentDOM;
		const selection = sourceDoc.getSelection();
		const range = selection?.anchorNode
			&& (!content || content.contains(selection.anchorNode))
			&& selection.focusNode && (!content || content.contains(selection.focusNode))
			&& selection.rangeCount > 0 && !selection.isCollapsed ? selection.getRangeAt(0) : undefined;
		let rawRect = range?.getBoundingClientRect();
		let selRect = rawRect && (rawRect.width || rawRect.height) ? toToolbarPortalRect(rawRect, sourceDoc) : null;
		if (!selRect && sourceCm) {
			const { lineNo, targetToLine, fromCh, toCh } = this.capturedSelection;
			const from = this.currentEditor.posToOffset({ line: lineNo, ch: fromCh });
			const to = this.currentEditor.posToOffset({ line: targetToLine, ch: toCh });
			const a = sourceCm.coordsAtPos(from);
			const b = sourceCm.coordsAtPos(to);
			if (a && b) selRect = toToolbarPortalRect({
				left: Math.min(a.left, b.left), right: Math.max(a.right, b.right),
				top: Math.min(a.top, b.top), bottom: Math.max(a.bottom, b.bottom),
			}, sourceDoc);
		}
		if (!selRect) {
			this.toolbarEl.classList.add('is-hidden');
			return;
		}

		// Canvas cards can be much smaller than the toolbar when zoomed out. Clamp
		// to the Canvas viewport, not the individual card or its scaled iframe.
		const canvasHost = this.surface?.canvas
			? this.surface.host.closest<HTMLElement>('.canvas-wrapper, .canvas-container') : null;
		const region = this.surface?.canvas ? canvasHost : sourceCm?.scrollDOM;
		rawRect = region?.getBoundingClientRect();
		const bounds = rawRect && region ? toToolbarPortalRect(rawRect, region.ownerDocument) : {
			left: 0, top: 0, right: win.innerWidth, bottom: win.innerHeight,
		};
		const top = Math.max(0, bounds.top);
		const bottom = Math.min(win.innerHeight, bounds.bottom);
		const left = Math.max(0, bounds.left);
		const right = Math.min(win.innerWidth, bounds.right);
		const boundaryRect: Rect = { top, bottom, left, right, width: right - left, height: bottom - top };
		if (selRect.bottom < top || selRect.top > bottom || selRect.right < left || selRect.left > right || right <= left || bottom <= top) {
			this.toolbarEl.classList.add('is-hidden');
			this.closePopover();
			return;
		}
		this.toolbarEl.classList.remove('is-hidden');
		this.toolbarEl.style.maxWidth = `${Math.max(70, boundaryRect.width - 16)}px`;
		this.toolbarEl.classList.toggle('is-compact', boundaryRect.width < 360);
		const pos = calculateToolbarPosition(selRect, this.toolbarEl.offsetWidth, this.toolbarEl.offsetHeight, boundaryRect);
		this.toolbarEl.style.top = `${pos.top}px`;
		this.toolbarEl.style.left = `${pos.left}px`;

		if (this.popoverEl && this.activePopover) {
			this.repositionPopover(boundaryRect);
		}
	}

	private getAnchorIndex(type: 'color' | 'highlight' | 'size' | 'font' | 'cleanup' | 'alignment'): number {
		switch (type) {
			case 'color':
				return 4;
			case 'highlight':
				return 5;
			case 'size':
				return 6;
			case 'font':
				return 7;
			case 'cleanup':
				return 9;
			case 'alignment':
				return this.alignmentButton ? this.buttons.indexOf(this.alignmentButton) : -1;
		}
	}

	private togglePopover(type: 'color' | 'highlight' | 'size' | 'font' | 'cleanup' | 'alignment'): void {
		if (this.activePopover === type) {
			this.closePopover();
			return;
		}
		if (type === 'size') {
			this.openSizePopover();
		} else if (type === 'font') {
			this.openFontPopover();
		} else if (type === 'cleanup') {
			this.openCleanupPopover();
		} else if (type === 'alignment') {
			this.openAlignmentPopover();
		} else {
			this.openPopover(type);
		}
	}

	private openAlignmentPopover(): void {
		const captured = this.capturedSelection;
		const editor = this.currentEditor;
		if (!captured || !editor || !canAlignParagraphSelection(captured) || !this.toolbarEl) return;
		const source = editor.getValue();
		const anchor = editor.getCursor('anchor');
		const head = editor.getCursor('head');
		this.closePopover();
		this.activePopover = 'alignment';
		this.alignmentButton?.setAttribute('aria-expanded', 'true');
		const doc = this.toolbarEl.ownerDocument;
		const popover = doc.createElement('div');
		this.popoverEl = popover;
		popover.className = 'inkwell-toolbar-popover inkwell-cleanup-popover';
		popover.setAttribute('role', 'menu');
		popover.setAttribute('aria-label', 'Paragraph alignment');
		popover.addEventListener('mousedown', event => event.preventDefault());
		popover.addEventListener('keydown', event => this.handlePopoverKeyDown(event));
		const options = [
			['left','Left','lucide-align-left'],
			['center','Center','lucide-align-center'],
			['right','Right','lucide-align-right'],
			['justify','Justify','lucide-align-justify'],
			[null,'Reset alignment','lucide-rotate-ccw'],
		] as const;
		for (const [alignment, label, icon] of options) {
			const button = doc.createElement('button');
			button.type = 'button';
			button.className = 'inkwell-cleanup-item-btn';
			button.setAttribute('role','menuitem');
			button.tabIndex = alignment === 'left' ? 0 : -1;
			const graphic = doc.createElement('span');
			graphic.className = 'inkwell-cleanup-item-icon';
			graphic.setAttribute('aria-hidden','true');
			setIcon(graphic, icon);
			button.append(graphic,doc.createTextNode(label));
			button.addEventListener('click', event => {
				event.stopPropagation();
				const samePosition = (a: typeof anchor, b: typeof anchor) => a.line === b.line && a.ch === b.ch;
				if (!this.validateBeforeEdit() || this.currentEditor !== editor || editor.getValue() !== source
					|| !samePosition(anchor,editor.getCursor('anchor')) || !samePosition(head,editor.getCursor('head'))) {
					this.closePopover();
					return;
				}
				const success = applyParagraphAlignment(captured,alignment);
				this.closePopover();
				if (success) {
					editor.focus();
					this.afterEditSuccess(editor);
				} else this.alignmentButton?.focus();
			});
			popover.append(button);
		}
		this.applyThemeClasses();
		doc.body.appendChild(popover);
		this.reposition();
		popover.querySelector('button')?.focus();
	}

	private openCleanupPopover(): void {
		this.closePopover();
		this.activePopover = 'cleanup';

		const doc = this.toolbarEl?.ownerDocument ?? activeWindow.document;
		this.popoverEl = doc.createElement('div');
		this.popoverEl.className = 'inkwell-toolbar-popover inkwell-cleanup-popover';
		this.popoverEl.setAttribute('role', 'menu');
		this.popoverEl.setAttribute('aria-label', 'Remove a style');

		this.popoverEl.addEventListener('mousedown', (e) => {
			e.preventDefault();
		});

		this.popoverEl.addEventListener('keydown', (e) => {
			this.handlePopoverKeyDown(e);
		});

		const items = [
			{
				icon: 'lucide-eraser',
				label: 'Remove text color',
				action: () => {
					this.executeRemoveColor();
					this.closePopover();
				},
			},
			{
				icon: 'lucide-brush-cleaning',
				label: 'Remove highlight',
				action: () => {
					this.executeRemoveHighlight();
					this.closePopover();
				},
			},
		];

		items.forEach((item, index) => {
			const btn = doc.createElement('button');
			btn.className = 'inkwell-cleanup-item-btn';
			btn.setAttribute('type', 'button');
			btn.setAttribute('role', 'menuitem');
			btn.setAttribute('tabindex', index === 0 ? '0' : '-1');

			const iconSpan = doc.createElement('span');
			iconSpan.className = 'inkwell-cleanup-item-icon';
			setIcon(iconSpan, item.icon);
			btn.appendChild(iconSpan);

			const textSpan = doc.createElement('span');
			textSpan.className = 'inkwell-cleanup-item-label';
			textSpan.setText(item.label);
			btn.appendChild(textSpan);

			btn.addEventListener('click', (e) => {
				e.stopPropagation();
				item.action();
			});

			this.popoverEl?.appendChild(btn);
		});

		this.applyThemeClasses();
		doc.body.appendChild(this.popoverEl);
		this.reposition();
		const firstBtn = this.popoverEl.querySelector('button');
		firstBtn?.focus();
	}

	private openSizePopover(): void {
		this.closePopover();
		this.activePopover = 'size';

		const doc = this.toolbarEl?.ownerDocument ?? activeWindow.document;
		this.popoverEl = doc.createElement('div');
		this.popoverEl.className = 'inkwell-toolbar-popover inkwell-size-popover';
		this.popoverEl.setAttribute('role', 'dialog');
		this.popoverEl.setAttribute('aria-label', 'Text size and Markdown headings');

		this.popoverEl.addEventListener('mousedown', (e) => {
			if ((e.target as HTMLElement)?.closest('input, .typebetter-default-size-check')) {
				return;
			}
			e.preventDefault();
		});

		this.popoverEl.addEventListener('keydown', (e) => {
			this.handlePopoverKeyDown(e);
		});

		// Heading levels edit block structure, not the whole-card range.
		if (this.capturedSelection?.wholeCanvasText === undefined && !this.capturedSelection?.multiLine) {
			const headingHeader = doc.createElement('div');
			headingHeader.className = 'inkwell-popover-group-label';
			headingHeader.setText('Markdown headings');
			this.popoverEl.appendChild(headingHeader);

			const currentHeading = this.capturedSelection
				? getLineHeadingLevel(this.capturedSelection.lineText)
				: null;

			HEADING_OPTIONS.forEach((opt, index) => {
				const btn = doc.createElement('button');
				btn.className = 'inkwell-heading-btn';
				btn.setAttribute('type', 'button');
				btn.setAttribute('data-heading-level', opt.level !== null ? String(opt.level) : 'normal');
				btn.setAttribute('aria-label', opt.label);
				btn.setAttribute('tabindex', index === 0 ? '0' : '-1');

				if (opt.level === currentHeading) {
					btn.classList.add('is-active');
				}

				const label = doc.createElement('span');
				label.className = `inkwell-heading-label inkwell-heading-preview-${opt.level !== null ? `h${opt.level}` : 'normal'}`;
				label.setText(opt.label);
				btn.appendChild(label);

				const badge = doc.createElement('span');
				badge.className = 'inkwell-heading-badge';
				badge.setText(opt.desc);
				btn.appendChild(badge);

				btn.addEventListener('click', (e) => {
					e.stopPropagation();
					this.applyHeading(opt.level);
				});

				this.popoverEl?.appendChild(btn);
			});
		}

		// 2. Section: Text size (Word-like pt sizing)
		const sizeHeader = doc.createElement('div');
		sizeHeader.className = 'inkwell-popover-group-label';
		sizeHeader.setText('Text size');
		this.popoverEl.appendChild(sizeHeader);

		// Determine current selection sizes
		const sizes = new Set<string>();
		if (this.capturedSelection?.multiLine) {
			for (const seg of multiLineSegments(this.capturedSelection.multiLine)) sizes.add(seg.fontSize ?? 'default');
		} else if (this.capturedSelection && this.capturedSelection.wholeCanvasText === undefined) {
			const parsed = parseLine(this.capturedSelection.lineText);
			const minSel = Math.min(this.capturedSelection.fromCh, this.capturedSelection.toCh);
			const maxSel = Math.max(this.capturedSelection.fromCh, this.capturedSelection.toCh);
			for (const seg of parsed) {
				if (seg.rawStart < maxSel && seg.rawEnd > minSel) {
					sizes.add(seg.fontSize ?? 'default');
				}
			}
		}
		const isMixed = sizes.size > 1;
		const activeSize = sizes.size === 1 ? Array.from(sizes)[0] : undefined;

		// Numeric exact pt input row
		const inputRow = doc.createElement('div');
		inputRow.className = 'inkwell-size-input-row';

		const numInput = doc.createElement('input');
		numInput.className = 'inkwell-size-pt-input';
		numInput.setAttribute('type', 'number');
		numInput.setAttribute('min', '4');
		numInput.setAttribute('max', '144');
		numInput.setAttribute('step', '1');
		numInput.setAttribute('placeholder', '12');
		numInput.setAttribute('aria-label', 'Custom size in points');

		if (activeSize && activeSize !== 'default' && activeSize.endsWith('pt')) {
			const numericPart = activeSize.slice(0, -2);
			numInput.value = numericPart;
		}

		inputRow.appendChild(numInput);

		const unitSpan = doc.createElement('span');
		unitSpan.className = 'inkwell-size-pt-unit';
		unitSpan.innerText = 'pt';
		inputRow.appendChild(unitSpan);

		const applyBtn = doc.createElement('button');
		applyBtn.className = 'inkwell-size-apply-btn';
		applyBtn.setAttribute('type', 'button');
		applyBtn.setText('Apply');
		inputRow.appendChild(applyBtn);

		const handleApplyCustomPt = () => {
			const raw = numInput.value.trim().toLowerCase().replace(/pt$/, '').trim();
			if (!raw) {
				new Notice('Enter a size in points.');
				return;
			}
			const num = parseFloat(raw);
			if (isNaN(num) || num < 4 || num > 144) {
				new Notice('Size must be between 4 and 144 pt.');
				return;
			}
			const formatted = Math.round(num * 10) / 10;
			this.applySize(`${formatted}pt`);
		};

		applyBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			handleApplyCustomPt();
		});

		numInput.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				e.stopPropagation();
				handleApplyCustomPt();
			}
		});

		this.popoverEl.appendChild(inputRow);

		const notePath = this.noteView?.file?.path;
		if (notePath && this.capturedSelection?.hasSelection === false) {
			const checkbox = addWholeDocumentCheckbox(this.popoverEl, false);
			this.defaultSizeScope = {input: checkbox, path: notePath};
			checkbox.addEventListener('change', () => {
				const size = this.plugin.settings.documentFontSizes[notePath];
				if (checkbox.checked && !numInput.value && size !== undefined) numInput.value = String(size);
			});
		}

		const hintEl = doc.createElement('div');
		hintEl.className = 'inkwell-size-hint';
		hintEl.setText('Enter a size from 4 to 144 pt');
		this.popoverEl.appendChild(hintEl);

		// Quick sizes grid (Word-like common sizes)
		const quickGrid = doc.createElement('div');
		quickGrid.className = 'inkwell-size-quick-grid';

		COMMON_PT_SIZES.forEach((pt) => {
			const quickBtn = doc.createElement('button');
			quickBtn.className = 'inkwell-size-quick-btn';
			quickBtn.setAttribute('type', 'button');
			quickBtn.setAttribute('data-pt', String(pt));
			quickBtn.setAttribute('aria-label', `${pt} points`);
			quickBtn.setText(String(pt));

			const targetVal = `${pt}pt`;
			if (!isMixed && activeSize === targetVal) {
				quickBtn.classList.add('is-active');
			}

			quickBtn.addEventListener('click', (e) => {
				e.stopPropagation();
				this.applySize(targetVal);
			});

			quickGrid.appendChild(quickBtn);
		});

		this.popoverEl.appendChild(quickGrid);

		// Option: Taille par défaut
		const defaultBtn = doc.createElement('button');
		defaultBtn.className = 'inkwell-size-btn';
		defaultBtn.setAttribute('type', 'button');
		defaultBtn.setAttribute('data-size-id', 'default');
		defaultBtn.setAttribute('aria-label', 'Default size');
		defaultBtn.setAttribute('tabindex', '-1');

		if (!isMixed && (activeSize === 'default' || activeSize === undefined)) {
			defaultBtn.classList.add('is-active');
		}

		const defaultLabel = doc.createElement('span');
		defaultLabel.className = 'inkwell-size-label';
		defaultLabel.setText('Default size');
		defaultBtn.appendChild(defaultLabel);

		const defaultBadge = doc.createElement('span');
		defaultBadge.className = 'inkwell-size-badge';
		defaultBadge.setText('Default');
		defaultBtn.appendChild(defaultBadge);

		defaultBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			this.applySize(null);
		});
		this.popoverEl.appendChild(defaultBtn);

		if (isMixed) {
			const mixedBadge = doc.createElement('div');
			mixedBadge.className = 'inkwell-size-mixed-info';
			mixedBadge.setText('Mixed sizes');
			this.popoverEl.appendChild(mixedBadge);
		}

		this.applyThemeClasses();
		doc.body.appendChild(this.popoverEl);
		this.reposition();
	}

	private applyHeading(level: number | null): void {
		if (!this.validateBeforeEdit() || !this.currentEditor || !this.capturedSelection) return;
		const editor = this.currentEditor;
		const success = applyHeadingToCapturedRange(
			editor,
			this.capturedSelection,
			this.currentFilePath,
			level,
		);
		this.closePopover();
		if (success) {
			this.afterEditSuccess(editor);
		} else {
			this.hide();
		}
	}

	private getTypingView(): EditorView | undefined {
		if (!this.pinnedView || this.capturedSelection?.hasSelection !== false) return undefined;
		const cm = this.surface?.view ?? (this.currentEditor ? (this.currentEditor as Editor & { cm?: EditorView }).cm : undefined);
		if (cm?.dom.isConnected && cm.state.selection.main.empty && !cm.state.readOnly) return cm;
		return undefined;
	}

	/** A collapsed caret means format the next input, never restyle existing text. */
	private applyTypingPatch(patch: Partial<TypingStyle>): boolean {
		const cm = this.getTypingView();
		if (!cm) return false;
		if (!setTypingStyle(cm, patch)) {
			new Notice('TypeBetter cannot start styled typing at this position.');
			return true;
		}
		this.closePopover();
		cm.focus();
		this.update(cm.dom.ownerDocument);
		return true;
	}


	private applySize(size: string | null): void {
		const scope = this.defaultSizeScope;
		if (scope?.input.checked) {
			if (this.noteView?.file?.path !== scope.path || !this.getTypingView()) {
				new Notice('Clear the selection and reopen the text-size menu first.');
				this.closePopover();
				return;
			}
			const value = size === null ? null : parseDocumentSize(size);
			if (size !== null && value === null) return;
			this.closePopover();
			void this.plugin.documentSizeManager.set(scope.path, value)
				.catch(() => new Notice('TypeBetter could not save the text size.'));
			return;
		}
		if (this.applyTypingPatch({ size })) return;
		if (!this.validateBeforeEdit() || !this.currentEditor || !this.capturedSelection) return;
		const editor = this.currentEditor;
		const success = applySizeToCapturedRange(
			editor,
			this.capturedSelection,
			this.currentFilePath,
			size,
		);
		this.closePopover();
		if (success) {
			this.afterEditSuccess(editor);
		} else {
			this.hide();
		}
	}

	private openFontPopover(): void {
		this.closePopover();
		this.activePopover = 'font';

		const doc = this.toolbarEl?.ownerDocument ?? activeWindow.document;
		this.popoverEl = doc.createElement('div');
		this.popoverEl.className = 'inkwell-toolbar-popover inkwell-font-popover';
		this.popoverEl.setAttribute('role', 'dialog');
		this.popoverEl.setAttribute('aria-label', 'Font family picker');

		this.popoverEl.addEventListener('mousedown', (e) => {
			e.preventDefault();
		});

		this.popoverEl.addEventListener('keydown', (e) => {
			this.handlePopoverKeyDown(e);
		});

		// Determine current selection font families
		const fonts = new Set<string | null>();
		if (this.capturedSelection?.multiLine) {
			for (const seg of multiLineSegments(this.capturedSelection.multiLine)) fonts.add(seg.fontFamily);
		} else if (this.capturedSelection) {
			const parsed = parseLine(this.capturedSelection.lineText);
			const minSel = Math.min(this.capturedSelection.fromCh, this.capturedSelection.toCh);
			const maxSel = Math.max(this.capturedSelection.fromCh, this.capturedSelection.toCh);
			for (const seg of parsed) {
				if (seg.rawStart < maxSel && seg.rawEnd > minSel) {
					fonts.add(seg.fontFamily);
				}
			}
		}
		const isMixed = fonts.size > 1;
		const activeFont = fonts.size === 1 ? Array.from(fonts)[0] : undefined;

		let isFirstButton = true;

		// 1. Option: Police par défaut (removes font-family only)
		const defaultBtn = doc.createElement('button');
		defaultBtn.className = 'inkwell-font-btn';
		defaultBtn.setAttribute('type', 'button');
		defaultBtn.setAttribute('data-font-id', 'default');
		defaultBtn.setAttribute('aria-label', 'Default font');
		defaultBtn.setAttribute('tabindex', isFirstButton ? '0' : '-1');
		isFirstButton = false;

		if (!isMixed && (activeFont === null || activeFont === undefined)) {
			defaultBtn.classList.add('is-active');
		}

		const defaultLabel = doc.createElement('span');
		defaultLabel.className = 'inkwell-font-label';
		defaultLabel.setText('Default font');
		defaultBtn.appendChild(defaultLabel);

		const defaultBadge = doc.createElement('span');
		defaultBadge.className = 'inkwell-font-desc';
		defaultBadge.setText('Default');
		defaultBtn.appendChild(defaultBadge);

		defaultBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			this.applyFontFamily(null);
		});
		this.popoverEl.appendChild(defaultBtn);

		// 2. Custom imported fonts
		const customFonts = this.plugin.settings.customFonts;
		if (customFonts.length > 0) {
			void loadAllCustomFonts(
				this.plugin.app.vault,
				customFonts,
				doc,
				this.plugin.app,
			);

			const customHeader = doc.createElement('div');
			customHeader.className = 'inkwell-popover-group-label';
			customHeader.setText('Custom fonts');
			this.popoverEl.appendChild(customHeader);

			customFonts.forEach((customFont) => {
				const btn = doc.createElement('button');
				btn.className = 'inkwell-font-btn';
				btn.setAttribute('type', 'button');
				btn.setAttribute('data-font-id', customFont.id);
				btn.setAttribute('aria-label', customFont.name);
				btn.setAttribute('tabindex', '-1');

				const isMatch =
					!isMixed &&
					activeFont &&
					(activeFont === customFont.familyName ||
						activeFont.includes(customFont.familyName) ||
						activeFont.replace(/['"]/g, '').trim().startsWith(customFont.familyName));

				if (isMatch) {
					btn.classList.add('is-active');
				}

				const label = doc.createElement('span');
				label.className = 'inkwell-font-label';
				label.setText(customFont.name);
				label.style.fontFamily = `'${customFont.familyName}', sans-serif`;
				btn.appendChild(label);

				const badge = doc.createElement('span');
				badge.className = 'inkwell-font-desc';
				const badgeText =
					customFont.weight === 'bold'
						? 'Bold'
						: customFont.style === 'italic'
							? 'Italic'
							: customFont.extension.toUpperCase();
				badge.setText(badgeText);
				btn.appendChild(badge);

				btn.addEventListener('click', (e) => {
					e.stopPropagation();
					void loadFontItemIntoDocument(
						this.plugin.app.vault,
						customFont,
						doc,
						this.plugin.app,
					);
					this.applyFontFamily(`'${customFont.familyName}', sans-serif`);
				});
				this.popoverEl?.appendChild(btn);
			});
		}

		// 3. Generic standard fonts
		const genericHeader = doc.createElement('div');
		genericHeader.className = 'inkwell-popover-group-label';
		genericHeader.setText('Standard fonts');
		this.popoverEl.appendChild(genericHeader);

		const genericOptions = [
			{ id: 'sans', name: 'Sans serif', value: 'sans-serif', desc: 'sans-serif' },
			{ id: 'serif', name: 'Serif', value: 'serif', desc: 'serif' },
			{ id: 'mono', name: 'Monospace', value: 'monospace', desc: 'monospace' },
		];

		genericOptions.forEach((opt) => {
			const btn = doc.createElement('button');
			btn.className = 'inkwell-font-btn';
			btn.setAttribute('type', 'button');
			btn.setAttribute('data-font-id', opt.id);
			btn.setAttribute('aria-label', `${opt.name} (${opt.desc})`);
			btn.setAttribute('tabindex', '-1');

			if (!isMixed && activeFont === opt.value) {
				btn.classList.add('is-active');
			}

			const label = doc.createElement('span');
			label.className = 'inkwell-font-label';
			label.setText(opt.name);
			label.style.fontFamily = opt.value;
			btn.appendChild(label);

			const badge = doc.createElement('span');
			badge.className = 'inkwell-font-desc';
			badge.setText(opt.desc);
			btn.appendChild(badge);

			btn.addEventListener('click', (e) => {
				e.stopPropagation();
				this.applyFontFamily(opt.value);
			});

			this.popoverEl?.appendChild(btn);
		});

		// 4. Multiple fonts indicator
		if (isMixed) {
			const mixedBadge = doc.createElement('div');
			mixedBadge.className = 'inkwell-font-mixed-info';
			mixedBadge.setText('Mixed fonts');
			this.popoverEl.appendChild(mixedBadge);
		}

		this.applyThemeClasses();
		doc.body.appendChild(this.popoverEl);
		this.reposition();
	}

	private applyFontFamily(fontFamily: string | null): void {
		if (this.applyTypingPatch({ fontFamily })) return;
		if (!this.validateBeforeEdit() || !this.currentEditor || !this.capturedSelection) return;
		const editor = this.currentEditor;
		const success = applyFontFamilyToCapturedRange(
			editor,
			this.capturedSelection,
			this.currentFilePath,
			fontFamily,
		);
		this.closePopover();
		if (success) {
			this.afterEditSuccess(editor);
		} else {
			this.hide();
		}
	}

	private executeToggleFormat(format: FormatType): void {
		const typing = this.getTypingView();
		if (typing && this.applyTypingPatch({ [format]: !readTypingStyle(typing)[format] })) return;
		if (!this.validateBeforeEdit() || !this.currentEditor || !this.capturedSelection) return;
		const editor = this.currentEditor;
		const multiline = this.capturedSelection.multiLine;
		if (multiline) {
			if (applyMultiLineFormat(editor, multiline, { type: `toggle-${format}` })) this.afterEditSuccess(editor);
			return;
		}
		const whole = this.capturedSelection.wholeCanvasText;
		if (whole !== undefined) {
			if (applyCanvasCardFormat(editor, whole, { type: `toggle-${format}` })) this.afterEditSuccess(editor);
			return;
		}
		const lineNo = this.capturedSelection.lineNo;
		const lineText = this.capturedSelection.lineText;
		const fromCh = this.capturedSelection.fromCh;
		const toCh = this.capturedSelection.toCh;

		let opType: OperationType['type'];
		switch (format) {
			case 'bold':
				opType = 'toggle-bold';
				break;
			case 'italic':
				opType = 'toggle-italic';
				break;
			case 'underline':
				opType = 'toggle-underline';
				break;
			case 'strikethrough':
				opType = 'toggle-strikethrough';
				break;
		}

		const res = transformLine(lineText, fromCh, toCh, { type: opType });
		if (!res.success || !res.result) return;

		applyLineChange(editor, lineNo, lineText, res.result);

		this.afterEditSuccess(editor);
	}

	private getSelectionColorContext(): {
		textColor: string | null;
		highlightColor: string | null;
		highlightAppearance: HighlightAppearance | null;
		isMixed: boolean;
		isLargeOrBoldText: boolean;
	} {
		const cm = this.getTypingView();
		if (cm) {
			const style = readTypingStyle(cm);
			return { textColor: style.color, highlightColor: style.highlight, highlightAppearance: style.highlightAppearance, isMixed: false, isLargeOrBoldText: style.bold || style.size === '1.25em' };
		}
		if (!this.capturedSelection) {
			return { textColor: null, highlightColor: null, highlightAppearance: null, isMixed: false, isLargeOrBoldText: false };
		}
		const parsed = parseLine(this.capturedSelection.lineText);
		const minSel = Math.min(this.capturedSelection.fromCh, this.capturedSelection.toCh);
		const maxSel = Math.max(this.capturedSelection.fromCh, this.capturedSelection.toCh);
		const overlapping = this.capturedSelection.multiLine ? multiLineSegments(this.capturedSelection.multiLine)
			: parsed.filter((s) => s.rawStart < maxSel && s.rawEnd > minSel);

		const colors = new Set<string>();
		const highlights = new Set<string>();
		let highlightAppearance: HighlightAppearance | null = null;
		let hasLarge = false;

		for (const seg of overlapping) {
			if (seg.color) colors.add(seg.color.toLowerCase());
			if (seg.highlight) {
				highlights.add(seg.highlight.toLowerCase());
				if (seg.highlightAppearance) {
					highlightAppearance = seg.highlightAppearance;
				}
			}
			if (seg.fontSize === '1.25em') hasLarge = true;
		}

		const hasMultipleColors = colors.size > 1;
		const hasMultipleHighlights = highlights.size > 1;
		const hasColorAndPlain =
			colors.size > 0 &&
			overlapping.some((s) => !s.color && s.text.trim().length > 0);
		const hasHighlightAndPlain =
			highlights.size > 0 &&
			overlapping.some((s) => !s.highlight && s.text.trim().length > 0);

		const isMixed =
			hasMultipleColors ||
			hasMultipleHighlights ||
			hasColorAndPlain ||
			hasHighlightAndPlain;
		const textColor = !isMixed && colors.size === 1 ? Array.from(colors)[0] ?? null : null;
		const highlightColor = !isMixed && highlights.size === 1 ? Array.from(highlights)[0] ?? null : null;

		const isHeading = this.capturedSelection.lineText.trim().startsWith('#');
		const isBold = this.capturedSelection.lineText.includes('**');

		return {
			textColor,
			highlightColor,
			highlightAppearance,
			isMixed,
			isLargeOrBoldText: hasLarge || isHeading || isBold,
		};
	}

	private updateContrastDisplay(
		contrastContainer: HTMLElement,
		evaluatedColor: string,
		isHighlightMode: boolean,
		selCtx: {
			textColor: string | null;
			highlightColor: string | null;
			isMixed: boolean;
			isLargeOrBoldText: boolean;
		},
	): void {
		contrastContainer.empty();

		const doc = this.toolbarEl?.ownerDocument ?? activeWindow.document;
		const { background: themeBg, isRealMeasured, isDark } = resolveEffectiveThemeBackground(doc);

		// 1. Current applied color or highlight
		const curRow = contrastContainer.createDiv({ cls: 'inkwell-contrast-row' });
		curRow.createSpan({
			cls: 'inkwell-contrast-label',
			text: isHighlightMode ? 'Current highlight: ' : 'Current color: ',
		});
		curRow.createSpan({
			cls: 'inkwell-contrast-val',
			text: isHighlightMode
				? (selCtx.isMixed ? 'Mixed selection' : (selCtx.highlightColor ?? 'None'))
				: (selCtx.isMixed ? 'Mixed selection' : (selCtx.textColor ?? 'Theme default')),
		});

		// 2. Proposed color / highlight
		const propRow = contrastContainer.createDiv({ cls: 'inkwell-contrast-row' });
		propRow.createSpan({
			cls: 'inkwell-contrast-label',
			text: isHighlightMode ? 'Proposed highlight: ' : 'Proposed color: ',
		});
		propRow.createSpan({
			cls: 'inkwell-contrast-val',
			text: evaluatedColor,
		});

		// 3. Mixed selection handling
		if (selCtx.isMixed) {
			const mixedBadge = contrastContainer.createSpan({
				cls: 'inkwell-contrast-badge is-mixed',
				text: '⚠️ Mixed selection: contrast unavailable',
			});
			setTooltip(
				mixedBadge,
				'The selection contains several colors or backgrounds, so one contrast ratio cannot describe it.',
			);
			return;
		}

		// 4. Contrast computation
		const textColor = isHighlightMode
			? (selCtx.textColor ?? (isVividMarker(evaluatedColor) ? VIVID_MARKER_INK : isDark ? '#dadada' : '#1e1e1e'))
			: evaluatedColor;
		const highlightColor = isHighlightMode ? evaluatedColor : (selCtx.highlightColor ?? null);

		const evaluation = evaluateColorContrast({
			textColor,
			highlightColor,
			themeBackground: themeBg,
			isRealMeasured,
			isDarkTheme: isDark,
			isLargeOrBoldText: selCtx.isLargeOrBoldText,
		});

		const badge = contrastContainer.createSpan({ cls: 'inkwell-contrast-badge' });
		if (evaluation.passesNormal) {
			badge.addClass('is-pass-normal');
			badge.setText(`${evaluation.ratioFormatted} ✓ Passes for normal text`);
		} else if (evaluation.passesLarge) {
			badge.addClass('is-pass-large');
			badge.setText(`${evaluation.ratioFormatted} ✓ Passes for large text`);
		} else {
			badge.addClass('is-low');
			badge.setText(`${evaluation.ratioFormatted} ⚠️ Low contrast`);
		}

		contrastContainer.createSpan({
			cls: 'inkwell-contrast-bg',
			text: `Background checked: ${evaluation.backgroundUsed}`,
		});

		if (evaluation.suggestedColor && !evaluation.passesNormal) {
			const sugg = contrastContainer.createSpan({
				cls: 'inkwell-contrast-suggestion',
				text: `Suggested alternative: ${evaluation.suggestedColor}`,
			});
			setTooltip(sugg, 'Optional alternative for better contrast');
		}
	}

	public openPopover(type: 'color' | 'highlight'): void {
		this.closePopover();
		this.activePopover = type;
		this.activePaletteTab = 'palette';

		const doc = this.toolbarEl?.ownerDocument ?? activeWindow.document;
		this.popoverEl = doc.createElement('div');
		this.popoverEl.className = 'inkwell-toolbar-popover inkwell-palette-popover';
		this.popoverEl.setAttribute('role', 'dialog');
		this.popoverEl.setAttribute(
			'aria-label',
			type === 'color' ? 'Color palettes' : 'Highlight palette',
		);

		this.popoverEl.addEventListener('mousedown', (e) => {
			if ((e.target as HTMLElement)?.closest('select')) {
				return;
			}
			e.preventDefault();
		});

		this.popoverEl.addEventListener('keydown', (e) => {
			this.handlePopoverKeyDown(e);
		});

		const selCtx = this.getSelectionColorContext();

		// Header with Tabs (Palette, Favoris, Récents) and Palette Selector
		const header = doc.createElement('div');
		header.className = 'inkwell-popover-header';

		const tabs = doc.createElement('div');
		tabs.className = 'inkwell-popover-tabs';

		const targetPaletteType = type === 'color' ? 'text' : 'highlight';
		const palettes = this.plugin.settings.palettes.filter((p) => p.type === targetPaletteType);
		const activePaletteId =
			type === 'color'
				? this.plugin.settings.activeTextPaletteId
				: this.plugin.settings.activeHighlightPaletteId;
		let curPalette =
			palettes.find((p) => p.id === activePaletteId) ?? palettes[0] ?? null;

		const favList =
			type === 'color'
				? this.plugin.settings.favoriteColors
				: this.plugin.settings.favoriteHighlights;
		const recentList =
			type === 'color'
				? this.plugin.settings.recentColors
				: this.plugin.settings.recentHighlights;

		const tabItems: Array<{ id: 'palette' | 'favorites' | 'recents'; label: string; count?: number }> = [
			{ id: 'palette', label: 'Palette' },
			{ id: 'favorites', label: 'Favorites', count: favList.length },
			{ id: 'recents', label: 'Recent', count: recentList.length },
		];

		const selectorContainer = doc.createElement('div');
		selectorContainer.className = 'inkwell-popover-palette-select-container';

		const paletteSelect = doc.createElement('select');
		paletteSelect.className = 'dropdown inkwell-popover-palette-select';
		paletteSelect.setAttribute('aria-label', 'Choose palette');

		palettes.forEach((p) => {
			const opt = doc.createElement('option');
			opt.value = p.id;
			opt.textContent = `${p.name}${p.isBuiltIn ? ' (built-in)' : ''}`;
			if (p.id === curPalette?.id) opt.selected = true;
			paletteSelect.appendChild(opt);
		});

		selectorContainer.appendChild(paletteSelect);

		const swatchesContainer = doc.createElement('div');
		swatchesContainer.className = 'inkwell-swatches-grid';

		const contrastContainer = doc.createElement('div');
		contrastContainer.className = 'inkwell-popover-contrast';

		const renderSwatches = () => {
			swatchesContainer.empty();
			let items: Array<{ name: string; value: string }> = [];

			if (this.activePaletteTab === 'palette') {
				if (curPalette) {
					items = curPalette.colors.map((c) => ({ name: c.name, value: c.value }));
				}
			} else if (this.activePaletteTab === 'favorites') {
				items = favList.map((val) => ({ name: val, value: val }));
			} else if (this.activePaletteTab === 'recents') {
				items = recentList.map((val) => ({ name: val, value: val }));
			}

			if (items.length === 0) {
				const emptyMsg = doc.createElement('div');
				emptyMsg.className = 'inkwell-popover-empty';
				emptyMsg.setText(
					this.activePaletteTab === 'favorites'
						? 'No favorite colors'
						: this.activePaletteTab === 'recents'
							? 'No recent colors'
							: 'Palette vide',
				);
				swatchesContainer.appendChild(emptyMsg);
				return;
			}

			items.forEach((item, index) => {
				const btn = doc.createElement('button');
				btn.className = 'inkwell-swatch-btn';
				btn.setAttribute('type', 'button');
				btn.setAttribute('aria-label', item.name);
				btn.setAttribute('data-color', item.value);
				btn.setAttribute('tabindex', index === 0 ? '0' : '-1');
				setTooltip(btn, item.name);

				const circle = doc.createElement('span');
				circle.className = 'inkwell-swatch-circle';
				circle.style.setProperty('--inkwell-swatch-color', item.value);
				if (type === 'highlight' && isVividMarker(item.value)) {
					circle.classList.add('typebetter-vivid-swatch');
					circle.textContent = 'Aa';
					circle.setAttribute('aria-hidden', 'true');
				}
				btn.appendChild(circle);

				btn.addEventListener('mouseenter', () => {
					this.updateContrastDisplay(
						contrastContainer,
						item.value,
						type === 'highlight',
						selCtx,
					);
				});
				btn.addEventListener('focus', () => {
					this.updateContrastDisplay(
						contrastContainer,
						item.value,
						type === 'highlight',
						selCtx,
					);
				});

				btn.addEventListener('click', (e) => {
					e.stopPropagation();
					if (type === 'color') {
						this.applyColor(item.value);
					} else {
						this.applyHighlight(item.value);
					}
				});

				swatchesContainer.appendChild(btn);
			});

			const firstColor = items[0]?.value;
			if (firstColor) {
				this.updateContrastDisplay(
					contrastContainer,
					firstColor,
					type === 'highlight',
					selCtx,
				);
			}
		};

		paletteSelect.addEventListener('change', () => {
			const selectedId = paletteSelect.value;
			const found = palettes.find((p) => p.id === selectedId);
			if (found) {
				curPalette = found;
				if (type === 'color') {
					this.plugin.settings.activeTextPaletteId = found.id;
				} else {
					this.plugin.settings.activeHighlightPaletteId = found.id;
				}
				void this.plugin.saveSettings();
				renderSwatches();
				this.reposition();
			}
		});

		tabItems.forEach((tab) => {
			const tabBtn = doc.createElement('button');
			tabBtn.className = 'inkwell-popover-tab-btn';
			if (this.activePaletteTab === tab.id) tabBtn.addClass('is-active');
			const labelText = tab.count !== undefined ? `${tab.label} (${tab.count})` : tab.label;
			tabBtn.setText(labelText);

			tabBtn.addEventListener('click', (e) => {
				e.stopPropagation();
				this.activePaletteTab = tab.id;
				tabs.querySelectorAll('.inkwell-popover-tab-btn').forEach((b) => b.removeClass('is-active'));
				tabBtn.addClass('is-active');
				selectorContainer.toggleClass('is-hidden', tab.id !== 'palette');
				renderSwatches();
				this.reposition();
			});

			tabs.appendChild(tabBtn);
		});

		header.appendChild(tabs);
		header.appendChild(selectorContainer);
		this.popoverEl.appendChild(header);
		this.popoverEl.appendChild(swatchesContainer);
		this.popoverEl.appendChild(contrastContainer);

		// Footer with Custom Color Picker button & Default Appearance reset
		const footer = doc.createElement('div');
		footer.className = 'inkwell-popover-footer';

		const customColorBtn = doc.createElement('button');
		customColorBtn.className = 'inkwell-popover-custom-btn';
		customColorBtn.setAttribute('type', 'button');
		customColorBtn.setText(type === 'highlight' ? 'Custom highlight…' : 'Custom color…');
		customColorBtn.setAttribute('tabindex', '0');
		customColorBtn.addEventListener('click', (e) => {
			e.stopPropagation();
			this.openCustomColorPicker(type);
		});
		footer.appendChild(customColorBtn);

		if (type === 'highlight') {
			const defaultAppearanceBtn = doc.createElement('button');
			defaultAppearanceBtn.className = 'inkwell-popover-custom-btn inkwell-popover-reset-btn';
			defaultAppearanceBtn.setAttribute('type', 'button');
			defaultAppearanceBtn.setText('Default appearance');
			defaultAppearanceBtn.setAttribute('aria-label', 'Restore default highlight appearance');
			defaultAppearanceBtn.setAttribute('tabindex', '0');
			defaultAppearanceBtn.addEventListener('click', (e) => {
				e.stopPropagation();
				this.executeRemoveHighlightAppearance();
			});
			footer.appendChild(defaultAppearanceBtn);
		}

		this.popoverEl.appendChild(footer);

		renderSwatches();

		this.applyThemeClasses();
		doc.body.appendChild(this.popoverEl);
		this.reposition();
	}

	private repositionPopover(boundaryRect: Rect): void {
		if (!this.popoverEl || !this.toolbarEl || !this.activePopover) return;

		const anchorIdx = this.getAnchorIndex(this.activePopover);
		const anchorBtn = this.buttons[anchorIdx];
		if (!anchorBtn) return;

		const anchorRect = anchorBtn.getBoundingClientRect();
		const popoverWidth = this.popoverEl.offsetWidth || 180;
		const popoverHeight = this.popoverEl.offsetHeight || 110;

		const pos = calculatePopoverPosition(
			anchorRect,
			popoverWidth,
			popoverHeight,
			boundaryRect,
			'bottom',
		);

		this.popoverEl.style.top = `${pos.top}px`;
		this.popoverEl.style.left = `${pos.left}px`;
	}

	public closePopover(): void {
		this.alignmentButton?.setAttribute('aria-expanded', 'false');
		this.defaultSizeScope = undefined;
		if (this.popoverEl) {
			this.popoverEl.remove();
			this.popoverEl = null;
		}
		this.activePopover = null;
	}

	private validateBeforeEdit(): boolean {
		if (!this.currentEditor || !this.capturedSelection) return false;
		const view = this.surface?.view;
		const activeFile = this.noteView ? this.noteView.file : this.plugin.app.workspace.getActiveFile();
		if (view ? !view.dom.isConnected || view.state.readOnly : (activeFile?.path ?? null) !== this.capturedSelection.filePath) {
			new Notice('Note has changed. Operation cancelled.');
			this.hide();
			return false;
		}
		if (
			this.capturedSelection.lineNo >= this.currentEditor.lineCount() ||
			this.currentEditor.getLine(this.capturedSelection.lineNo) !== this.capturedSelection.lineText
		) {
			new Notice('Content has changed. Operation cancelled.');
			this.hide();
			return false;
		}
		return true;
	}

	private applyColor(color: string): void {
		if (!this.validateBeforeEdit() || !this.currentEditor || !this.capturedSelection) return;
		const editor = this.currentEditor;

		// Record in recent colors
		this.plugin.settings.recentColors = addRecentColor(
			this.plugin.settings.recentColors,
			color,
		);
		void this.plugin.saveSettings();

		if (this.applyTypingPatch({ color })) return;
		const success = applyColorToCapturedRange(
			editor,
			this.capturedSelection,
			this.currentFilePath,
			color,
		);
		this.closePopover();
		if (success) {
			this.afterEditSuccess(editor);
		} else {
			this.hide();
		}
	}

	public applyHighlight(
		highlight: string,
		appearance?: HighlightAppearance | null,
	): boolean {
		if (!this.validateBeforeEdit() || !this.currentEditor || !this.capturedSelection) return false;
		const editor = this.currentEditor;

		// Record in recent highlights
		this.plugin.settings.recentHighlights = addRecentColor(
			this.plugin.settings.recentHighlights,
			highlight,
		);
		void this.plugin.saveSettings();

		if (this.applyTypingPatch({ highlight, highlightAppearance: appearance ?? null })) return true;
		const success = applyHighlightToCapturedRange(
			editor,
			this.capturedSelection,
			this.currentFilePath,
			highlight,
			appearance,
		);
		this.closePopover();
		if (success) {
			this.afterEditSuccess(editor);
		} else {
			this.hide();
		}
		return success;
	}

	public openCustomColorPicker(type: 'color' | 'highlight'): void {
		if (!this.validateBeforeEdit() || !this.currentEditor || !this.capturedSelection) return;
		const editor = this.currentEditor;
		const captured = this.capturedSelection;
		const filePath = this.currentFilePath;

		const typing = this.getTypingView();
		const typingPosition = typing?.state.selection.main.head;

		this.closePopover();

		const selCtx = this.getSelectionColorContext();
		const initialColor =
			type === 'color'
				? (selCtx.textColor ?? this.plugin.settings.defaultColor ?? '#1971c2')
				: (selCtx.highlightColor ??
					this.plugin.settings.defaultHighlightColor ??
					'rgba(255, 212, 59, 0.35)');

		const modal = new CustomColorPickerModal(
			this.plugin.app,
			this.plugin,
			type === 'highlight',
			initialColor,
			(
				finalColor: string,
				saveToPalette?: SaveToPaletteConfig,
				appearance?: HighlightAppearance | null,
			) => {
				if (saveToPalette) {
					const pal = this.plugin.settings.palettes.find(
						(p) => p.id === saveToPalette.paletteId,
					);
					if (pal) {
						pal.colors.push({
							id: `color-${Date.now()}`,
							name: saveToPalette.name,
							value: finalColor,
						});
					}
				}

				if (typing) {
					if (!typing.dom.isConnected || typing.state.selection.main.head !== typingPosition) return;
					const patch = type === 'color' ? { color: finalColor }
						: { highlight: finalColor, highlightAppearance: appearance ?? null };
					if (setTypingStyle(typing, patch)) {
						typing.focus();
						this.update(typing.dom.ownerDocument);
					}
					return;
				}

				if (type === 'color') {
					this.plugin.settings.recentColors = addRecentColor(
						this.plugin.settings.recentColors,
						finalColor,
					);
					void this.plugin.saveSettings();

					const success = applyColorToCapturedRange(
						editor,
						captured,
						filePath,
						finalColor,
					);
					if (success) {
						this.afterEditSuccess(editor);
					} else {
						this.hide();
					}
				} else {
					this.plugin.settings.recentHighlights = addRecentColor(
						this.plugin.settings.recentHighlights,
						finalColor,
					);
					void this.plugin.saveSettings();

					const success = applyHighlightToCapturedRange(
						editor,
						captured,
						filePath,
						finalColor,
						appearance,
					);
					if (success) {
						this.afterEditSuccess(editor);
					} else {
						this.hide();
					}
				}
			},
			() => {
				editor.focus();
				editor.setSelection(
					{ line: captured.lineNo, ch: captured.fromCh },
					{ line: captured.targetToLine, ch: captured.toCh },
				);
				this.update();
			},
			type === 'highlight' ? selCtx.highlightAppearance : undefined,
		);
		modal.open();
	}


	public removeHighlightAppearance(): boolean {
		if (this.applyTypingPatch({ highlightAppearance: null })) return true;
		if (!this.validateBeforeEdit() || !this.currentEditor || !this.capturedSelection) return false;
		const editor = this.currentEditor;
		const captured = this.capturedSelection;
		const filePath = this.currentFilePath;
		this.closePopover();
		const success = removeHighlightAppearanceFromCapturedRange(editor, captured, filePath);
		if (success) {
			this.afterEditSuccess(editor);
		} else {
			this.hide();
		}
		return success;
	}

	private executeRemoveHighlightAppearance(): void {
		this.removeHighlightAppearance();
	}

	private executeRemoveColor(): void {
		if (this.applyTypingPatch({ color: null })) return;
		if (!this.validateBeforeEdit() || !this.currentEditor) return;
		const editor = this.currentEditor;
		const success = setSelectionColor(editor, this.tracker, null, this.currentFilePath);
		if (success) {
			this.afterEditSuccess(editor);
		} else {
			this.hide();
		}
	}

	private executeRemoveHighlight(): void {
		if (this.applyTypingPatch({ highlight: null })) return;
		if (!this.validateBeforeEdit() || !this.currentEditor) return;
		const editor = this.currentEditor;
		const success = setSelectionHighlight(editor, this.tracker, null, this.currentFilePath);
		if (success) {
			this.afterEditSuccess(editor);
		} else {
			this.hide();
		}
	}

	private executeClearAll(): void {
		const cm = this.getTypingView();
		if (cm) {
			if (clearTypingStyle(cm)) {
				this.closePopover();
				cm.focus();
				this.update(cm.dom.ownerDocument);
			}
			return;
		}
		if (!this.validateBeforeEdit() || !this.currentEditor) return;
		const editor = this.currentEditor;
		const success = clearInkwellFormatting(editor, this.tracker, this.currentFilePath);
		if (success) {
			this.afterEditSuccess(editor);
		} else {
			this.hide();
		}
	}

	/**
	 * Chains selection after a successful edit:
	 * applyLineChange sets editor selection over the styled content synchronously.
	 * We update captured selection state immediately, and schedule reposition on next frame.
	 */
	private afterEditSuccess(editor: Editor): void {
		const updated = captureSelectionState(editor, this.tracker, this.currentFilePath);
		if (updated.hasSelection && (updated.wholeCanvasText !== undefined || updated.multiLine || updated.lineNo === updated.targetToLine)) {
			if (updated.wholeCanvasText !== undefined || updated.multiLine) editor.focus();
			this.capturedSelection = updated;
			this.currentEditor = editor;
			this.currentFilePath = updated.filePath;
			this.applyButtonStates({ type: 'valid', captured: updated });
			this.toolbarEl?.ownerDocument.defaultView?.requestAnimationFrame(() => {
				if (this.isVisible()) {
					this.reposition();
				}
			});
		} else {
			this.hide();
		}
	}

	private handleToolbarKeyDown(e: KeyboardEvent): void {
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			if (this.activePopover) {
				const anchorIdx = this.getAnchorIndex(this.activePopover);
				this.closePopover();
				this.buttons[anchorIdx]?.focus();
			} else {
				// Dismiss toolbar and return focus to editor
				if (this.capturedSelection) {
					this.dismissedEditor = this.capturedSelection.editor;
					this.dismissedKey = `${this.capturedSelection.filePath}:${this.capturedSelection.lineNo}:${this.capturedSelection.fromCh}-${this.capturedSelection.targetToLine}:${this.capturedSelection.toCh}`;
				}
				const editor = this.currentEditor;
				this.hide();
				editor?.focus();
			}
			return;
		}

		if (e.key === 'ArrowRight') {
			e.preventDefault();
			const nextIdx = (this.focusedButtonIndex + 1) % this.buttons.length;
			this.updateRovingTabIndex(nextIdx);
			const nextBtn = this.buttons[nextIdx];
			if (nextBtn) nextBtn.focus();
			return;
		}

		if (e.key === 'ArrowLeft') {
			e.preventDefault();
			const prevIdx = (this.focusedButtonIndex - 1 + this.buttons.length) % this.buttons.length;
			this.updateRovingTabIndex(prevIdx);
			const prevBtn = this.buttons[prevIdx];
			if (prevBtn) prevBtn.focus();
			return;
		}
	}

	private handlePopoverKeyDown(e: KeyboardEvent): void {
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation();
			const anchorIdx = this.activePopover ? this.getAnchorIndex(this.activePopover) : 0;
			this.closePopover();
			this.buttons[anchorIdx]?.focus();
			return;
		}

		if (!this.popoverEl) return;
		const items = Array.from(
			this.popoverEl.querySelectorAll<HTMLButtonElement>(
				'.inkwell-swatch-btn, .inkwell-size-btn, .inkwell-font-btn, .inkwell-popover-custom-btn, .inkwell-cleanup-item-btn',
			),
		);
		if (items.length === 0) return;

		const currentIdx = items.indexOf(this.popoverEl.ownerDocument.activeElement as HTMLButtonElement);

		if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
			e.preventDefault();
			const nextIdx = currentIdx === -1 ? 0 : (currentIdx + 1) % items.length;
			items.forEach((s, idx) => (s.tabIndex = idx === nextIdx ? 0 : -1));
			const nextItem = items[nextIdx];
			if (nextItem) nextItem.focus();
			return;
		}

		if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
			e.preventDefault();
			const prevIdx = currentIdx === -1 ? 0 : (currentIdx - 1 + items.length) % items.length;
			items.forEach((s, idx) => (s.tabIndex = idx === prevIdx ? 0 : -1));
			const prevItem = items[prevIdx];
			if (prevItem) prevItem.focus();
			return;
		}
	}
}
