import { Notice, Setting } from 'obsidian';
import type InkwellPlugin from '../main';
import {
	decideSlashOpening,
	getNativeSlashState,
	NATIVE_SLASH_MANUAL_PROCEDURE,
} from './native-slash';
import { NativeSlashChoiceModal } from './native-slash-modal';
import {
	applyNativeReenabledRule,
	requestInkwellSlashMenu,
	SlashChoiceConfirm,
	turnOffInkwellSlashMenu,
} from './slash-gate';

/**
 * Renders the "slash menu" setting, mutually exclusive with Obsidian's native
 * "Slash commands" core plugin. Reads the native state when the tab is displayed
 * (no watcher) and applies the "native re-enabled → Inkwell's menu off" rule.
 */
export function renderSlashMenuSetting(
	containerEl: HTMLElement,
	plugin: InkwellPlugin,
	redisplay: () => void,
): void {
	// Settings mutation is synchronous inside the rule; saving completes in the background.
	const wasTurnedOff =
		decideSlashOpening(plugin.settings, getNativeSlashState(plugin.app)) === 'native-reenabled';
	if (wasTurnedOff) void applyNativeReenabledRule(plugin);

	const native = getNativeSlashState(plugin.app);
	const decision = decideSlashOpening(plugin.settings, native);

	const confirm: SlashChoiceConfirm = (mode) =>
		new Promise<boolean>((resolve) => {
			new NativeSlashChoiceModal(plugin.app, mode, resolve).open();
		});

	const chooseInkwell = async () => {
		const result = await requestInkwellSlashMenu(plugin, confirm);
		if (result.message) new Notice(result.message, result.enabled ? 6000 : 12000);
		redisplay();
	};

	const setting = new Setting(containerEl)
		.setName('Slash insert menu (/)')
		.setDesc(
			'Show an insert menu when you type / at the start of a blank line. Only one slash menu can be active at a time.',
		)
		.addToggle((toggle) => {
			toggle.setValue(plugin.settings.slashMenuEnabled).onChange(async (value) => {
				if (value) {
					await chooseInkwell();
				} else {
					await turnOffInkwellSlashMenu(plugin);
					redisplay();
				}
			});
		});

	const statusEl = setting.descEl.createDiv({ cls: 'setting-item-description' });
	if (wasTurnedOff) {
		statusEl.setText(
			'Obsidian Slash commands is on again, so the TypeBetter slash menu is off. Turn it on here to switch back.',
		);
	} else if (native === 'enabled') {
		statusEl.setText('Obsidian Slash commands: on.');
	} else if (native === 'disabled') {
		statusEl.setText('Obsidian Slash commands: off.');
	} else {
		statusEl.setText(
			`Obsidian Slash commands: could not detect. ${NATIVE_SLASH_MANUAL_PROCEDURE}`,
		);
	}

	// Both menus enabled without an explicit choice: offer the choice explicitly.
	if (decision === 'conflict' || decision === 'unknown') {
		new Setting(containerEl)
			.setName('Choose the slash menu')
			.setDesc(
				decision === 'conflict'
					? 'Both menus are on. TypeBetter waits for you to choose which menu to use.'
					: 'TypeBetter waits for you to confirm that Obsidian Slash commands is off.',
			)
			.addButton((btn) => {
				btn
					.setButtonText('Use the TypeBetter menu')
					.setCta()
					.onClick(() => {
						void chooseInkwell();
					});
			})
			.addButton((btn) => {
				btn
					.setButtonText(
						decision === 'conflict' ? 'Keep the Obsidian menu' : 'Turn off the TypeBetter menu',
					)
					.onClick(() => {
						void (async () => {
							await turnOffInkwellSlashMenu(plugin);
							redisplay();
						})();
					});
			});
	}
}
