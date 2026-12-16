import { applyMultiLineFormat } from './multi-line-format';
import { applyCanvasCardFormat } from './canvas-card-format';
import type { EditorView } from '@codemirror/view';
import { readTypingStyle, setTypingStyle } from '../editor/typing-style';
import { Editor, Notice } from 'obsidian';
import { EmbedSelectionTracker } from '../editor/embed-selection';
import { transformLine, OperationType } from '../format/color-spans';
import {
	applyLineChange,
	captureSelectionState,
} from './selection-state';

export type InlineFormatType = 'bold' | 'italic' | 'underline' | 'strikethrough';

/**
 * Toggles an inline format (bold, italic, underline, strikethrough)
 * using unified HTML representation (<span data-inkwell="1" style="...">).
 */
export function toggleSelectionFormat(
	editor: Editor,
	tracker: EmbedSelectionTracker,
	format: InlineFormatType,
	filePath: string | null = null,
): boolean {
	const view = (editor as Editor & {cm?:EditorView}).cm;
	if (view?.state.selection.main.empty) {
		return setTypingStyle(view,{[format]:!readTypingStyle(view)[format]});
	}
	const captured = captureSelectionState(editor, tracker, filePath);
	if (!captured.hasSelection) return false;
	if (captured.wholeCanvasText !== undefined) {
		return applyCanvasCardFormat(editor, captured.wholeCanvasText, { type: `toggle-${format}` });
	}

	if (captured.multiLine) return applyMultiLineFormat(editor, captured.multiLine, { type: `toggle-${format}` });
	if (captured.lineNo !== captured.targetToLine) {
		new Notice('Selections over several lines are not supported yet.');
		return false;
	}

	const line = editor.getLine(captured.lineNo);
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

	const res = transformLine(
		line,
		captured.fromCh,
		captured.toCh,
		{ type: opType },
	);

	if (!res.success) {
		if (res.errorReason === 'unmarked_span') {
			new Notice(
				'TypeBetter does not manage this tag. Use the Adopt legacy formatting command first.',
			);
		}
		return false;
	}

	if (res.result) {
		applyLineChange(editor, captured.lineNo, line, res.result);
		return true;
	}
	return false;
}
