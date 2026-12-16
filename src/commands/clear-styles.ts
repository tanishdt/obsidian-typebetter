import { applyMultiLineFormat } from './multi-line-format';
import { Editor, Notice } from 'obsidian';
import { EmbedSelectionTracker } from '../editor/embed-selection';
import { transformLine } from '../format/color-spans';
import {
	applyLineChange,
	captureSelectionState,
} from './selection-state';

/**
 * Removes both text color and highlight from the selection or the span under cursor,
 * preserving markdown, other styles, and other HTML attributes.
 */
export function clearInkwellFormatting(
	editor: Editor,
	tracker: EmbedSelectionTracker,
	filePath: string | null,
): boolean {
	const captured = captureSelectionState(editor, tracker, filePath);

	if (captured.multiLine) return applyMultiLineFormat(editor, captured.multiLine, { type: 'clear-all' });
	if (captured.lineNo !== captured.targetToLine) {
		new Notice('Selections over several lines are not supported yet.');
		return false;
	}

	const line = editor.getLine(captured.lineNo);
	const res = transformLine(
		line,
		captured.fromCh,
		captured.toCh,
		{ type: 'clear-all' },
	);

	if (!res.success) {
		if (res.errorReason === 'unmarked_span') {
			new Notice(
				'TypeBetter does not manage this tag. Use the Adopt legacy formatting command first.',
			);
		} else {
			new Notice('No TypeBetter formatting to clear here.');
		}
		return false;
	}

	if (res.result) {
		applyLineChange(editor, captured.lineNo, line, res.result);
		return true;
	}
	return false;
}
