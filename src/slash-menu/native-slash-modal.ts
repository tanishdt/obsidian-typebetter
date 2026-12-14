import { App, Modal, Setting } from 'obsidian';
import { NATIVE_SLASH_MANUAL_PROCEDURE } from './native-slash';

export type NativeSlashModalMode = 'disable-native' | 'manual-confirm';

/**
 * Asks the user to confirm the switch to Inkwell's slash menu.
 * - 'disable-native': Inkwell will turn off Obsidian's "Slash commands" core plugin.
 * - 'manual-confirm': the native state is unreadable; the user confirms having
 *   disabled it manually (Inkwell changes nothing in Obsidian).
 * `onResolve` is called exactly once: true on confirmation, false otherwise.
 */
export class NativeSlashChoiceModal extends Modal {
	private resolved = false;

	constructor(
		app: App,
		private readonly mode: NativeSlashModalMode,
		private readonly onResolve: (confirmed: boolean) => void,
	) {
		super(app);
	}

	override onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();

		if (this.mode === 'disable-native') {
			contentEl.createEl('h3', { text: 'Utiliser le menu slash d’TypeBetter ?' });
			contentEl.createEl('p', {
				text:
					'Obsidian Slash commands is on. TypeBetter can turn it off for this vault so only one slash menu opens.',
			});
			contentEl.createEl('p', {
				text:
					'You can turn Obsidian Slash commands back on at any time. Doing so turns off only the TypeBetter slash menu.',
			});
		} else {
			contentEl.createEl('h3', { text: 'Cannot detect setting' });
			contentEl.createEl('p', {
				text:
					'TypeBetter cannot read the Obsidian Slash commands setting and will not change it.',
			});
			contentEl.createEl('p', { text: NATIVE_SLASH_MANUAL_PROCEDURE });
		}

		const actions = new Setting(contentEl);
		actions.addButton((btn) => {
			btn.setButtonText('Cancel').onClick(() => this.close());
		});
		actions.addButton((btn) => {
			btn
				.setButtonText(
					this.mode === 'disable-native'
						? 'Turn off the Obsidian menu'
						: 'I turned it off',
				)
				.setCta()
				.onClick(() => {
					this.resolve(true);
					this.close();
				});
		});
	}

	override onClose(): void {
		this.contentEl.empty();
		this.resolve(false);
	}

	private resolve(confirmed: boolean): void {
		if (this.resolved) return;
		this.resolved = true;
		this.onResolve(confirmed);
	}
}
