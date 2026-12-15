import { App, Modal, Setting } from 'obsidian';

export interface AdoptModalOptions {
	count: number;
	scopeDescription: string;
	onConfirm: () => void;
	onCancel?: () => void;
}

export class AdoptModal extends Modal {
	private options: AdoptModalOptions;
	private confirmed = false;

	constructor(app: App, options: AdoptModalOptions) {
		super(app);
		this.options = options;
	}

	onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();

		contentEl.createEl('h2', { text: 'Adopt legacy formatting' });

		const info = contentEl.createDiv({ cls: 'inkwell-adopt-dialog-info' });
		info.createEl('p', {
			text: `${this.options.count} matching legacy formatting tags found.`,
		});
		info.createEl('p', {
			text: `Scope: ${this.options.scopeDescription}.`,
		});

		contentEl.createEl('p', {
			cls: 'inkwell-adopt-disclaimer',
			text:
				'These tags match the legacy Inkwell format, but their exact origin is unknown. Add the data-inkwell="1" marker so TypeBetter can manage them?',
		});

		new Setting(contentEl)
			.addButton((btn) => {
				btn
					.setButtonText('Adopt formatting')
					.setCta()
					.onClick(() => {
						this.confirmed = true;
						this.close();
						this.options.onConfirm();
					});
			})
			.addButton((btn) => {
				btn.setButtonText('Cancel').onClick(() => {
					this.confirmed = false;
					this.close();
					if (this.options.onCancel) this.options.onCancel();
				});
			});
	}

	onClose(): void {
		if (!this.confirmed && this.options.onCancel) {
			this.options.onCancel();
		}
	}
}
