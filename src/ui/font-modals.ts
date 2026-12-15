import { App, Modal, Notice, Setting } from 'obsidian';
import { CustomFontItem } from '../fonts/types';
import { resolveUniqueDisplayName } from '../fonts/font-manager';

/**
 * Modal to edit the display name of an imported custom font.
 */
export class RenameFontModal extends Modal {
	private font: CustomFontItem;
	private existingFonts: CustomFontItem[];
	private currentName: string;
	private onSave: (newName: string) => void;

	constructor(
		app: App,
		font: CustomFontItem,
		existingFonts: CustomFontItem[],
		onSave: (newName: string) => void,
	) {
		super(app);
		this.font = font;
		this.existingFonts = existingFonts;
		this.currentName = font.name;
		this.onSave = onSave;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl('h3', { text: `Rename font: ${this.font.name}` });

		new Setting(contentEl)
			.setName('Font display name')
			.setDesc('This name appears in the floating toolbar and menus.')
			.addText((text) => {
				text.setValue(this.currentName).onChange((val) => {
					this.currentName = val.trim();
				});
				text.inputEl.focus();
				text.inputEl.select();
			});

		new Setting(contentEl).addButton((btn) => {
			btn
				.setButtonText('Save')
				.setCta()
				.onClick(() => {
					if (!this.currentName) {
						new Notice('Enter a font name.');
						return;
					}
					const finalName = resolveUniqueDisplayName(
						this.existingFonts,
						this.currentName,
						this.font.id,
					);
					if (finalName !== this.currentName) {
						new Notice(
							`A font with that name already exists. Renamed to ${finalName}.`,
						);
					}
					this.onSave(finalName);
					this.close();
				});
		});
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

/**
 * Modal to confirm removal of an imported font.
 */
export class ConfirmDeleteFontModal extends Modal {
	private font: CustomFontItem;
	private onConfirm: () => void;

	constructor(app: App, font: CustomFontItem, onConfirm: () => void) {
		super(app);
		this.font = font;
		this.onConfirm = onConfirm;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();
		contentEl.createEl('h3', { text: `Remove the font ${this.font.name}?` });

		const desc = contentEl.createEl('p');
		desc.setText(
			`The file ${this.font.fileName} will be removed from the plugin’s font folder. Text using this font will display in a fallback font without changing its content.`,
		);

		const actions = new Setting(contentEl);
		actions.addButton((btn) => {
			btn.setButtonText('Cancel').onClick(() => {
				this.close();
			});
		});
		actions.addButton((btn) => {
			btn
				.setButtonText('Remove font')
				.setWarning()
				.onClick(() => {
					this.onConfirm();
					this.close();
				});
		});
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
