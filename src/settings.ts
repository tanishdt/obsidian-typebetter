import { App, debounce, Notice, PluginSettingTab, Setting } from 'obsidian';
import type InkwellPlugin from './main';
import { renderSlashMenuSetting } from './slash-menu/slash-settings';
import {
	getVisibleSettingsTabs,
	renderSettingsTabBar,
	resolveSettingsTab,
	SettingsTabId,
	TABS_ROW_ATTRIBUTES,
	TABS_ROW_CLASSES,
} from './settings/settings-tabs';
import { ToolbarPreview } from './settings/toolbar-preview';
import { captureFocus, FOCUS_ATTR, restoreFocus, stampFocusIds } from './settings/focus-restore';
import { palettesForSelector, renderPaletteSelector } from './settings/palette-selector';
import {
	styleRadiusHint,
	styleSupportsReduceTransparency,
	TOOLBAR_RADIUS_MAX,
	TOOLBAR_RADIUS_MIN,
	TOOLBAR_STYLE_OPTIONS,
} from './ui/toolbar-appearance';
import {
	DEFAULT_SETTINGS,
	InkwellSettings,
	sanitizeSettings,
} from './settings/types';
import {
	CustomPalette,
	ImportConflictMode,
	PaletteColorItem,
	PaletteType,
} from './palette/types';
import {
	BUILTIN_HIGHLIGHT_PALETTE_ID,
	BUILTIN_TEXT_PALETTE_ID,
	createDefaultPalettes,
	exportPalettesToJson,
	isColorFavorite,
	reorderPaletteColors,
	resolvePalettesImport,
	toggleFavoriteColor,
} from './palette/palette-manager';
import { evaluateColorContrast, resolveEffectiveThemeBackground } from './palette/contrast';
import {
	ConfirmActionModal,
	CreatePaletteModal,
	EditColorModal,
	ImportPalettesModal,
	RenamePaletteModal,
} from './ui/palette-modals';
import { CustomFontItem, getInkwellFontsDir } from './fonts/types';
import {
	ensureFontsDirectory,
	generateUniqueFamilyName,
	getFontExtension,
	inferFontAttributes,
	isSupportedFontExtension,
	loadFontItemIntoDocument,
	resolveUniqueDisplayName,
	resolveUniqueFileName,
	unregisterFontFromDocument,
	validateFontFaceBuffer,
} from './fonts/font-manager';
import { ConfirmDeleteFontModal, RenameFontModal } from './ui/font-modals';

export { DEFAULT_SETTINGS, sanitizeSettings };
export type { InkwellSettings };

export class InkwellSettingTab extends PluginSettingTab {
	plugin: InkwellPlugin;
	private selectedPaletteId: string | null = null;
	/** Session-only UI state (not stored in data.json). */
	private activeTab: SettingsTabId = 'general';
	private previewState: { selectedIndex: number | null } = { selectedIndex: null };

	constructor(app: App, plugin: InkwellPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		const focusSnapshot = captureFocus(containerEl);
		containerEl.empty();
		containerEl.addClass('inkwell-settings');

		const visible = getVisibleSettingsTabs(this.plugin.settings);
		this.activeTab = resolveSettingsTab(this.activeTab, this.plugin.settings);
		// Ordinary setting row (see TABS_ROW_CLASSES) so Obsidian's keyboard navigation
		// reaches the tabs in both directions: sidebar → row → active tab → settings.
		const tabsRow = containerEl.createDiv({
			cls: [...TABS_ROW_CLASSES],
			attr: { ...TABS_ROW_ATTRIBUTES },
		});
		renderSettingsTabBar(tabsRow, visible, this.activeTab, (id, focus) => {
			this.activeTab = id;
			this.display();
			if (focus) {
				containerEl.querySelector<HTMLElement>(`.inkwell-settings-tab[data-tab="${id}"]`)?.focus();
			}
		});

		const panel = containerEl.createDiv({
			cls: 'inkwell-settings-panel',
			attr: { role: 'tabpanel' },
		});
		if (this.activeTab === 'toolbar') {
			this.renderToolbarTab(panel);
		} else if (this.activeTab === 'slash') {
			renderSlashMenuSetting(panel, this.plugin, () => this.display());
		} else {
			this.renderGeneralTab(panel);
		}

		stampFocusIds(containerEl);
		restoreFocus(containerEl, focusSnapshot, () =>
			containerEl.querySelector<HTMLElement>('.inkwell-settings-tab.is-active'),
		);
	}

	/* ---------------------------------------------------------------------- */
	/* Paramètres généraux                                                     */
	/* ---------------------------------------------------------------------- */

	private renderGeneralTab(containerEl: HTMLElement): void {
		new Setting(containerEl).setName('Features').setHeading();

		new Setting(containerEl)
			.setName('Floating selection toolbar')
			.setDesc(
				'Show formatting options above selected text in Live Preview. This does not affect formatting commands or shortcuts.',
			)
			.addToggle((toggle) => {
				toggle.toggleEl.setAttribute(FOCUS_ATTR, 'toolbar-enabled');
				toggle
					.setValue(this.plugin.settings.toolbarEnabled)
					.onChange(async (value) => {
						this.plugin.settings.toolbarEnabled = value;
						await this.plugin.saveSettings();
						this.plugin.onToolbarSettingChanged();
						this.display();
					});
			});

		new Setting(containerEl)
			.setName('Hide duplicate selection toolbars')
			.setDesc('Hide competing floating formatting bars only while TypeBetter’s selection toolbar is open. Canvas card controls are not affected.')
			.addToggle(toggle => toggle.setValue(this.plugin.settings.hideDuplicateSelectionToolbars).onChange(async value => {
				this.plugin.settings.hideDuplicateSelectionToolbars = value;
				await this.plugin.saveSettings();
				this.plugin.onToolbarSettingChanged();
			}));
		new Setting(containerEl)
			.setName('Prefer TypeBetter formatting hotkeys')
			.setDesc('Use TypeBetter for Ctrl/Cmd+B, I and U in the text editor. Find TypeBetter commands in Settings → Hotkeys to customize them.')
			.addToggle(toggle => toggle.setValue(this.plugin.settings.preferTypeBetterHotkeys).onChange(async value => {
				this.plugin.settings.preferTypeBetterHotkeys = value;
				await this.plugin.saveSettings();
			}));

		new Setting(containerEl)
			.setName('Top formatting toolbar')
			.setDesc('Show a TypeBetter ribbon at the top of Markdown notes in editing mode and on Canvas. Formatting commands and shortcuts remain available when it is hidden.')
			.addToggle((toggle) => {
				toggle.toggleEl.setAttribute(FOCUS_ATTR, 'note-toolbar-enabled');
				toggle.setValue(this.plugin.settings.noteToolbarEnabled).onChange(async (value) => {
					this.plugin.settings.noteToolbarEnabled = value;
					await this.plugin.saveSettings();
					this.plugin.onToolbarSettingChanged();
				});
			});

		new Setting(containerEl).setName('Default colors').setHeading();
		this.buildDefaultTextColorSetting(containerEl);
		this.buildDefaultHighlightColorSetting(containerEl);

		new Setting(containerEl).setName('Editing').setHeading();

		// 3c. Page Width Mode (Standard vs Full Width)
		new Setting(containerEl)
			.setName('Page width')
			.setDesc(
				'Change the width of Markdown editors without changing vault settings. Full width uses the available space while keeping room for block controls.',
			)
			.addDropdown((dropdown) => {
				dropdown
					.addOption('full', 'Full width (comfortable margins)')
					.addOption('standard', 'Standard (Obsidian line length)')
					.setValue(this.plugin.settings.pageWidthMode)
					.onChange(async (value) => {
						this.plugin.settings.pageWidthMode =
							value === 'standard' ? 'standard' : 'full';
						await this.plugin.saveSettings();
						this.plugin.updateColumnPrototypeBodyClass();
					});
			});

		// 4. Tag Navigation & Hiding
		new Setting(containerEl)
			.setName('Navigate and hide formatting tags')
			.setDesc(
				'Hide TypeBetter tags in Live Preview and let the arrow keys skip them. On by default for new installations. Existing notes are not changed.',
			)
			.addToggle((toggle) => {
				toggle
					.setValue(this.plugin.settings.experimentalTagNavigation)
					.onChange(async (value) => {
						this.plugin.settings.experimentalTagNavigation = value;
						await this.plugin.saveSettings();
						this.plugin.onTagNavigationSettingChanged();
					});
			});

		// 5. Bold & Color support
		new Setting(containerEl)
			.setName('Color and bold support')
			.setDesc(
				'Requires tag navigation. Keeps combined bold and color hidden and preserves older formatting without migrating notes. On by default.',
			)
			.addToggle((toggle) => {
				toggle
					.setValue(this.plugin.settings.experimentalColorBoldSupport)
					.onChange(async (value) => {
						this.plugin.settings.experimentalColorBoldSupport = value;
						await this.plugin.saveSettings();
						this.plugin.onTagNavigationSettingChanged();
					});
			});

		// Resources used by commands stay reachable when the toolbar is disabled.
		if (!this.plugin.settings.toolbarEnabled) {
			new Setting(containerEl)
				.setName('Colors and fonts')
				.setDesc(
					'Choose the palettes and fonts used by TypeBetter commands. Toolbar customization is available when the floating toolbar is on.',
				)
				.setHeading();
			this.renderColorsAndFonts(containerEl);
		}

		new Setting(containerEl).setName('Restore defaults').setHeading();

		new Setting(containerEl)
			.setName('Restore all defaults')
			.setDesc(
				'Reset TypeBetter colors, toolbar settings, and navigation. Existing notes are not changed.',
			)
			.addButton((button) => {
				button
					.setButtonText('Reset everything')
					.setWarning()
					.onClick(() => {
						new ConfirmActionModal(
							this.app,
							'Restore all defaults?',
							'All TypeBetter settings will return to their defaults. Your notes will not change.',
							'Reset everything',
							() => {
								void (async () => {
									this.plugin.settings = { ...DEFAULT_SETTINGS };
									await this.plugin.saveSettings();
									this.plugin.onTagNavigationSettingChanged();
									this.plugin.onToolbarSettingChanged();
									this.display();
									new Notice('All settings were reset.');
								})();
							},
						).open();
					});
			});
	}

	/* ---------------------------------------------------------------------- */
	/* Toolbar                                                                 */
	/* ---------------------------------------------------------------------- */

	private renderToolbarTab(containerEl: HTMLElement): void {
		new Setting(containerEl).setName('Toolbar appearance').setHeading();
		this.renderToolbarPersonalization(containerEl);
		this.renderColorsAndFonts(containerEl);
	}

	private renderToolbarPersonalization(containerEl: HTMLElement): void {
		const preview = new ToolbarPreview(containerEl, this.plugin, this.previewState);
		const applyToolbar = () => {
			this.plugin.onToolbarSettingChanged();
			preview.refresh();
		};

		new Setting(containerEl)
			.setName('Toolbar style')
			.setDesc('Choose the look of your toolbar.')
			.addDropdown((dropdown) => {
				for (const option of TOOLBAR_STYLE_OPTIONS) {
					dropdown.addOption(option.value, option.label);
				}
				dropdown.setValue(this.plugin.settings.toolbarStyle).onChange(async (value: string) => {
					const known = TOOLBAR_STYLE_OPTIONS.find((o) => o.value === value);
					this.plugin.settings.toolbarStyle = known ? known.value : 'classic';
					await this.plugin.saveSettings();
					applyToolbar();
					renderSubOptions();
				});
			});

		const subEl = containerEl.createDiv({ cls: 'inkwell-toolbar-suboptions' });
		const renderSubOptions = () => {
			subEl.empty();
			this.renderCornerRadiusSetting(subEl, applyToolbar);
			if (styleSupportsReduceTransparency(this.plugin.settings.toolbarStyle)) {
				new Setting(subEl)
					.setName('Reduce transparency')
					.setDesc(
						'Use a solid background instead of translucent blur to make the toolbar easier to read.',
					)
					.addToggle((toggle) => {
						toggle
							.setValue(this.plugin.settings.toolbarReduceTransparency)
							.onChange(async (value) => {
								this.plugin.settings.toolbarReduceTransparency = value;
								await this.plugin.saveSettings();
								applyToolbar();
							});
					});
			}
		};
		renderSubOptions();
	}

	private renderCornerRadiusSetting(containerEl: HTMLElement, applyToolbar: () => void): void {
		const settings = this.plugin.settings;
		const describe = () =>
			settings.toolbarCornerRadius === null
				? 'Theme corner radius'
				: `${settings.toolbarCornerRadius} px`;

		const setting = new Setting(containerEl)
			.setName('Corner radius')
			.setDesc(
				`Toolbar corner radius, from ${TOOLBAR_RADIUS_MIN} to ${TOOLBAR_RADIUS_MAX} px. A radius over half the height gives a pill shape.`,
			);
		const valueEl = setting.controlEl.createSpan({
			cls: 'inkwell-radius-value',
			attr: { 'aria-live': 'polite' },
		});
		valueEl.setText(describe());

		let resetButton: { setDisabled: (disabled: boolean) => unknown } | null = null;
		const persist = debounce(
			async () => {
				await this.plugin.saveSettings();
			},
			250,
			true,
		);
		const applyValue = (value: number | null) => {
			settings.toolbarCornerRadius = value;
			valueEl.setText(describe());
			resetButton?.setDisabled(value === null);
			applyToolbar();
		};

		setting.addSlider((slider) => {
			// Only shows the current value; nothing is stored until the user moves the slider.
			slider
				.setLimits(TOOLBAR_RADIUS_MIN, TOOLBAR_RADIUS_MAX, 1)
				.setValue(settings.toolbarCornerRadius ?? styleRadiusHint(settings.toolbarStyle))
				.setDynamicTooltip();
			slider.sliderEl.setAttribute('aria-label', 'Toolbar corner radius in pixels');
			if (settings.toolbarCornerRadius === null) {
				slider.sliderEl.setAttribute('aria-valuetext', 'Theme corner radius');
			}
			// Live preview while dragging (works on every supported Obsidian version).
			slider.sliderEl.addEventListener('input', () => {
				const value = Number(slider.sliderEl.value);
				slider.sliderEl.removeAttribute('aria-valuetext');
				applyValue(value);
				persist();
			});
			slider.onChange((value) => {
				applyValue(value);
				persist();
			});
		});
		valueEl.parentElement?.prepend(valueEl);

		setting.addExtraButton((btn) => {
			resetButton = btn;
			btn
				.setIcon('rotate-ccw')
				.setTooltip('Restore the theme’s corner radius')
				.setDisabled(settings.toolbarCornerRadius === null)
				.onClick(() => {
					applyValue(null);
					void this.plugin.saveSettings();
					this.display();
				});
		});
	}

	/* ---------------------------------------------------------------------- */
	/* Palettes and fonts (Toolbar tab, or General when the toolbar is off)    */
	/* ---------------------------------------------------------------------- */

	private renderColorsAndFonts(containerEl: HTMLElement): void {
		new Setting(containerEl).setName('Color palettes').setHeading();

		const presets = new Setting(containerEl)
			.setName('Preset palettes')
			.setDesc('Choose a preset color palette.');
		// Inside the setting row so Obsidian's keyboard navigation reaches the listboxes.
		presets.settingEl.addClass('inkwell-palette-presets');
		const selectors = presets.settingEl.createDiv({ cls: 'inkwell-palette-selectors' });
		const choose = async (palette: CustomPalette) => {
			if (palette.type === 'text') {
				this.plugin.settings.activeTextPaletteId = palette.id;
			} else {
				this.plugin.settings.activeHighlightPaletteId = palette.id;
			}
			await this.plugin.saveSettings();
		};
		renderPaletteSelector(selectors, {
			label: 'Text color palette',
			palettes: palettesForSelector(this.plugin.settings.palettes, 'text'),
			activeId: this.plugin.settings.activeTextPaletteId,
			onSelect: (p) => void choose(p),
		});
		renderPaletteSelector(selectors, {
			label: 'Highlight palette',
			palettes: palettesForSelector(this.plugin.settings.palettes, 'highlight'),
			activeId: this.plugin.settings.activeHighlightPaletteId,
			onSelect: (p) => void choose(p),
		});

		new Setting(containerEl)
			.setName('Import palettes')
			.setDesc('Import your own palettes.')
			.addButton((btn) => {
				btn.setButtonText('Import from JSON').onClick(() => {
					new ImportPalettesModal(
						this.app,
						(imported: CustomPalette[], mode: ImportConflictMode) => {
							void (async () => {
								this.plugin.settings.palettes = resolvePalettesImport(
									this.plugin.settings.palettes,
									imported,
									mode,
								);
								await this.plugin.saveSettings();
								this.display();
								new Notice('Palettes imported.');
							})();
						},
					).open();
				});
			});

		new Setting(containerEl)
			.setName('Export palettes')
			.setDesc('Download your palettes as validated JSON (schema v1).')
			.addButton((btn) => {
				btn.setButtonText('Export as JSON').onClick(() => {
					this.exportPalettes();
				});
			});

		// Personal palettes (created or imported)
		const personal = this.plugin.settings.palettes.filter((p) => !p.isBuiltIn);
		const box = containerEl.createDiv({ cls: 'inkwell-settings-box' });
		box.createDiv({ cls: 'inkwell-settings-box-title', text: 'Custom palettes' });
		if (personal.length === 0) {
			box.createDiv({
				cls: 'inkwell-settings-box-empty',
				text: 'No custom palettes yet. Create one below or import a JSON file.',
			});
		} else {
			for (const palette of personal) {
				const row = box.createDiv({ cls: 'inkwell-personal-palette' });
				row.createSpan({ cls: 'inkwell-personal-palette-name', text: palette.name });
				row.createSpan({
					cls: 'inkwell-palette-option-meta',
					text: palette.type === 'text' ? 'Text' : 'Highlight',
				});
				const sw = row.createDiv({ cls: 'inkwell-palette-option-swatches', attr: { 'aria-hidden': 'true' } });
				for (const color of palette.colors.slice(0, 12)) {
					sw.createSpan({ cls: 'inkwell-palette-option-swatch' }).setCssProps({
						'--inkwell-swatch-color': color.value,
					});
				}
			}
		}

		new Setting(containerEl)
			.setName('Edit a palette')
			.setDesc(
				'Create, rename, or delete palettes and edit their colors. Changes are immediately available in the toolbar and commands.',
			)
			.setHeading();
		this.buildPaletteManagerSection(containerEl);

		new Setting(containerEl)
			.setName('Reset palettes')
			.setDesc(
				'Restore built-in text and highlight palettes without changing your other settings or notes.',
			)
			.addButton((btn) => {
				btn
					.setButtonText('Reset palettes')
					.setWarning()
					.onClick(() => {
						new ConfirmActionModal(
							this.app,
							'Reset palettes?',
							'This restores the built-in palettes and removes your custom palettes. Your notes and other settings stay unchanged.',
							'Reset palettes only',
							() => {
								void (async () => {
									this.plugin.settings.palettes = createDefaultPalettes();
									this.plugin.settings.activeTextPaletteId = BUILTIN_TEXT_PALETTE_ID;
									this.plugin.settings.activeHighlightPaletteId = BUILTIN_HIGHLIGHT_PALETTE_ID;
									this.selectedPaletteId = BUILTIN_TEXT_PALETTE_ID;

									// Verify fallbacks for default colors
									const textColors = this.plugin.settings.palettes[0]?.colors ?? [];
									if (!textColors.some((c) => c.value === this.plugin.settings.defaultColor)) {
										this.plugin.settings.defaultColor = textColors[0]?.value ?? '#e03131';
									}
									const hlColors = this.plugin.settings.palettes[1]?.colors ?? [];
									if (!hlColors.some((h) => h.value === this.plugin.settings.defaultHighlightColor)) {
										this.plugin.settings.defaultHighlightColor = hlColors[0]?.value ?? 'rgba(255, 212, 59, 0.35)';
									}

									await this.plugin.saveSettings();
									this.display();
									new Notice('Palettes reset to their defaults.');
								})();
							},
						).open();
					});
			});

		new Setting(containerEl).setName('Fonts').setHeading();
		this.buildCustomFontsSection(containerEl);
	}

	private buildDefaultTextColorSetting(containerEl: HTMLElement): void {
		const textPalettes = this.plugin.settings.palettes.filter((p) => p.type === 'text');
		const allTextColors: Array<{ name: string; value: string; paletteName: string }> = [];

		for (const p of textPalettes) {
			for (const c of p.colors) {
				allTextColors.push({
					name: c.name,
					value: c.value,
					paletteName: p.name,
				});
			}
		}

		// Ensure current default is in the list; if not, fallback to first available or #e03131
		const hasCurrent = allTextColors.some(
			(c) => c.value.toLowerCase() === this.plugin.settings.defaultColor.toLowerCase(),
		);
		if (!hasCurrent && allTextColors.length > 0) {
			this.plugin.settings.defaultColor = allTextColors[0]?.value ?? '#e03131';
			void this.plugin.saveSettings();
		}

		new Setting(containerEl)
			.setName('Default text color')
			.setDesc(
				'Color used by the quick text color command.',
			)
			.addDropdown((dropdown) => {
				for (const item of allTextColors) {
					dropdown.addOption(item.value, `${item.name} (${item.paletteName})`);
				}
				dropdown.setValue(this.plugin.settings.defaultColor);

				const swatch = containerEl.createSpan({
					cls: 'inkwell-setting-swatch',
				});
				this.updateSwatchDisplay(swatch, this.plugin.settings.defaultColor);
				dropdown.selectEl.parentElement?.appendChild(swatch);

				dropdown.onChange(async (value) => {
					this.plugin.settings.defaultColor = value;
					this.updateSwatchDisplay(swatch, value);
					await this.plugin.saveSettings();
				});
			});
	}

	private buildDefaultHighlightColorSetting(containerEl: HTMLElement): void {
		const hlPalettes = this.plugin.settings.palettes.filter((p) => p.type === 'highlight');
		const allHlColors: Array<{ name: string; value: string; paletteName: string }> = [];

		for (const p of hlPalettes) {
			for (const h of p.colors) {
				allHlColors.push({
					name: h.name,
					value: h.value,
					paletteName: p.name,
				});
			}
		}

		const hasCurrent = allHlColors.some(
			(h) =>
				h.value.replace(/\s+/g, '').toLowerCase() ===
				this.plugin.settings.defaultHighlightColor.replace(/\s+/g, '').toLowerCase(),
		);
		if (!hasCurrent && allHlColors.length > 0) {
			this.plugin.settings.defaultHighlightColor =
				allHlColors[0]?.value ?? 'rgba(255, 212, 59, 0.35)';
			void this.plugin.saveSettings();
		}

		new Setting(containerEl)
			.setName('Default highlight color')
			.setDesc(
				'Color used by the quick highlight command.',
			)
			.addDropdown((dropdown) => {
				for (const item of allHlColors) {
					dropdown.addOption(item.value, `${item.name} (${item.paletteName})`);
				}
				dropdown.setValue(this.plugin.settings.defaultHighlightColor);

				const swatch = containerEl.createSpan({
					cls: 'inkwell-setting-swatch',
				});
				this.updateSwatchDisplay(swatch, this.plugin.settings.defaultHighlightColor);
				dropdown.selectEl.parentElement?.appendChild(swatch);

				dropdown.onChange(async (value) => {
					this.plugin.settings.defaultHighlightColor = value;
					this.updateSwatchDisplay(swatch, value);
					await this.plugin.saveSettings();
				});
			});
	}

	private buildPaletteManagerSection(containerEl: HTMLElement): void {
		const palettes = this.plugin.settings.palettes;
		if (palettes.length === 0) {
			this.plugin.settings.palettes = createDefaultPalettes();
		}

		if (!this.selectedPaletteId || !palettes.some((p) => p.id === this.selectedPaletteId)) {
			this.selectedPaletteId = palettes[0]?.id ?? BUILTIN_TEXT_PALETTE_ID;
		}

		const activePalette =
			palettes.find((p) => p.id === this.selectedPaletteId) ?? palettes[0];
		if (!activePalette) return;

		// Palette Selector and Global Palette Actions
		const paletteToolbar = new Setting(containerEl)
			.setName('Palette to edit')
			.setDesc(
				`${activePalette.type === 'text' ? 'Text color palette' : 'Highlight palette'}${
					activePalette.isBuiltIn ? ' (built-in)' : ' (custom)'
				}`,
			)
			.addDropdown((dropdown) => {
				for (const p of palettes) {
					dropdown.addOption(
						p.id,
						`${p.name} [${p.type === 'text' ? 'Text' : 'Highlight'}]${
							p.isBuiltIn ? ' (built-in)' : ''
						}`,
					);
				}
				dropdown.setValue(this.selectedPaletteId!);
				dropdown.onChange((val) => {
					this.selectedPaletteId = val;
					this.display();
				});
			})
			.addButton((btn) => {
				btn.setButtonText('New palette').onClick(() => {
					new CreatePaletteModal(
						this.app,
						activePalette.type,
						(name: string, type: PaletteType) => {
							void (async () => {
								const newId = `custom-palette-${Date.now()}`;
								const newPalette: CustomPalette = {
									id: newId,
									name,
									type,
									isBuiltIn: false,
									colors: [],
								};
								this.plugin.settings.palettes.push(newPalette);
								this.selectedPaletteId = newId;
								await this.plugin.saveSettings();
								this.display();
								new Notice(`Created palette: ${name}.`);
							})();
						},
					).open();
				});
			});

		// Rename and Delete for custom palettes
		if (!activePalette.isBuiltIn) {
			paletteToolbar.addButton((btn) => {
				btn.setButtonText('Rename').onClick(() => {
					new RenamePaletteModal(this.app, activePalette.name, (newName: string) => {
						void (async () => {
							activePalette.name = newName;
							await this.plugin.saveSettings();
							this.display();
							new Notice('Palette renamed.');
						})();
					}).open();
				});
			});

			paletteToolbar.addButton((btn) => {
				btn
					.setButtonText('Delete')
					.setWarning()
					.onClick(() => {
						new ConfirmActionModal(
							this.app,
							`Delete palette ${activePalette.name}?`,
							'Colors in this palette will no longer be offered. Styles already saved in your notes stay unchanged.',
							'Delete palette',
							() => {
								void (async () => {
									this.plugin.settings.palettes = this.plugin.settings.palettes.filter(
										(p) => p.id !== activePalette.id,
									);
									this.selectedPaletteId =
										this.plugin.settings.palettes[0]?.id ?? BUILTIN_TEXT_PALETTE_ID;
									await this.plugin.saveSettings();
									this.display();
									new Notice('Palette deleted.');
								})();
							},
						).open();
					});
			});
		}

		// Colors List Header
		new Setting(containerEl)
			.setName(`Available colors (${activePalette.colors.length})`)
			.setDesc(
				'Reorder, favorite, edit, or remove colors in this palette.',
			)
			.addButton((btn) => {
				btn
					.setButtonText('Add a color')
					.setCta()
					.onClick(() => {
						new EditColorModal(
							this.app,
							activePalette.type === 'highlight',
							undefined,
							(newItem: PaletteColorItem) => {
								void (async () => {
									activePalette.colors.push(newItem);
									await this.plugin.saveSettings();
									this.display();
									new Notice(`Added color: ${newItem.name}.`);
								})();
							},
						).open();
					});
			});

		// Render list of color items
		const colorListContainer = containerEl.createDiv({ cls: 'inkwell-settings-color-list' });

		if (activePalette.colors.length === 0) {
			const emptyEl = colorListContainer.createDiv({ cls: 'inkwell-settings-empty' });
			emptyEl.setText('No colors in this palette. Click “Add a color”.');
			return;
		}

		const favList =
			activePalette.type === 'text'
				? this.plugin.settings.favoriteColors
				: this.plugin.settings.favoriteHighlights;

		activePalette.colors.forEach((c, index) => {
			const row = colorListContainer.createDiv({ cls: 'inkwell-settings-color-row' });

			// Swatch
			const swatch = row.createSpan({ cls: 'inkwell-modal-swatch' });
			swatch.setCssProps({ '--inkwell-swatch-color': c.value });

			// Info & Name
			const info = row.createDiv({ cls: 'inkwell-settings-color-info' });
			info.createSpan({ cls: 'inkwell-settings-color-name', text: c.name });
			info.createSpan({ cls: 'inkwell-settings-color-val', text: c.value });

			// Contrast indicator against theme
			const { background: themeBg, isRealMeasured, isDark: themeIsDark } = resolveEffectiveThemeBackground();
			const evalResult = evaluateColorContrast({
				textColor:
					activePalette.type === 'highlight'
						? themeIsDark
							? '#e0e0e0'
							: '#1e1e1e'
						: c.value,
				themeBackground: themeBg,
				isRealMeasured,
				isDarkTheme: themeIsDark,
				highlightColor: activePalette.type === 'highlight' ? c.value : null,
			});

			const contrastBadge = row.createSpan({
				cls: `inkwell-contrast-badge ${
					evalResult.passesNormal
						? 'is-pass-normal'
						: evalResult.passesLarge
							? 'is-pass-large'
							: 'is-low'
				}`,
				text: `${evalResult.ratio.toFixed(1)}:1`,
			});
			contrastBadge.setAttribute(
				'title',
				`Contraste sur fond ${evalResult.backgroundUsed} : ${
					evalResult.passesNormal
						? 'Conforme texte normal'
						: evalResult.passesLarge
							? 'Conforme grand texte'
							: 'Faible'
				}`,
			);

			// Action buttons container
			const actions = row.createDiv({ cls: 'inkwell-settings-color-actions' });

			// Favorite toggle button
			const isFav = isColorFavorite(favList, c.value);
			const favBtn = actions.createEl('button', {
				cls: `inkwell-btn-icon ${isFav ? 'is-favorite' : ''}`,
				text: isFav ? '★' : '☆',
			});
			favBtn.setAttribute(FOCUS_ATTR, `color:${activePalette.id}:${c.id}:favorite`);
			favBtn.setAttribute('title', isFav ? 'Remove from favorites' : 'Add to favorites');
			favBtn.addEventListener('click', () => {
				void (async () => {
					if (activePalette.type === 'text') {
						const res = toggleFavoriteColor(this.plugin.settings.favoriteColors, c.value);
						this.plugin.settings.favoriteColors = res.list;
					} else {
						const res = toggleFavoriteColor(
							this.plugin.settings.favoriteHighlights,
							c.value,
						);
						this.plugin.settings.favoriteHighlights = res.list;
					}
					await this.plugin.saveSettings();
					this.display();
				})();
			});

			// Move Up button
			const upBtn = actions.createEl('button', {
				cls: 'inkwell-btn-icon',
				text: '↑',
			});
			upBtn.setAttribute(FOCUS_ATTR, `color:${activePalette.id}:${c.id}:up`);
			upBtn.setAttribute('title', 'Move up');
			if (index === 0) upBtn.setAttribute('disabled', 'true');
			upBtn.addEventListener('click', () => {
				void (async () => {
					const updated = reorderPaletteColors(activePalette, index, index - 1);
					activePalette.colors = updated.colors;
					await this.plugin.saveSettings();
					this.display();
				})();
			});

			// Move Down button
			const downBtn = actions.createEl('button', {
				cls: 'inkwell-btn-icon',
				text: '↓',
			});
			downBtn.setAttribute(FOCUS_ATTR, `color:${activePalette.id}:${c.id}:down`);
			downBtn.setAttribute('title', 'Move down');
			if (index === activePalette.colors.length - 1) downBtn.setAttribute('disabled', 'true');
			downBtn.addEventListener('click', () => {
				void (async () => {
					const updated = reorderPaletteColors(activePalette, index, index + 1);
					activePalette.colors = updated.colors;
					await this.plugin.saveSettings();
					this.display();
				})();
			});

			// Edit color button
			const editBtn = actions.createEl('button', {
				cls: 'inkwell-btn-icon',
				text: '✎',
			});
			editBtn.setAttribute(FOCUS_ATTR, `color:${activePalette.id}:${c.id}:edit`);
			editBtn.setAttribute('title', 'Edit this color');
			editBtn.addEventListener('click', () => {
				new EditColorModal(
					this.app,
					activePalette.type === 'highlight',
					c,
					(modifiedItem: PaletteColorItem) => {
						void (async () => {
							activePalette.colors[index] = modifiedItem;
							await this.plugin.saveSettings();
							this.display();
							new Notice('Color updated.');
						})();
					},
				).open();
			});

			// Delete color button
			const delBtn = actions.createEl('button', {
				cls: 'inkwell-btn-icon is-danger',
				text: '×',
			});
			delBtn.setAttribute(FOCUS_ATTR, `color:${activePalette.id}:${c.id}:delete`);
			delBtn.setAttribute('title', 'Delete this color');
			delBtn.addEventListener('click', () => {
				void (async () => {
					activePalette.colors.splice(index, 1);
					await this.plugin.saveSettings();
					this.display();
					new Notice('Color removed from the palette.');
				})();
			});
		});
	}

	private updateSwatchDisplay(el: HTMLElement, value: string): void {
		el.setCssProps({
			'--inkwell-swatch-color': value,
		});
		el.setAttribute('title', value);
	}

	private exportPalettes(): void {
		const json = exportPalettesToJson(this.plugin.settings.palettes);
		try {
			const blob = new Blob([json], { type: 'application/json' });
			const url = URL.createObjectURL(blob);
			const a = activeWindow.document.createElement('a');
			a.href = url;
			a.download = 'inkwell-palettes.json';
			a.click();
			URL.revokeObjectURL(url);
			new Notice('Palette JSON file downloaded.');
		} catch {
			// Fallback copy to clipboard
			void navigator.clipboard.writeText(json);
			new Notice('Palettes copied to the clipboard as JSON.');
		}
	}

	private buildCustomFontsSection(containerEl: HTMLElement): void {
		const importZone = containerEl.createDiv({ cls: 'inkwell-font-import-zone' });
		const importSetting = new Setting(importZone)
			.setName('Import fonts')
			.setDesc(
				'Import .ttf, .otf, .woff, or .woff2 fonts. Each file is checked and copied into the plugin’s fonts folder.',
			);

		const fileInput = activeWindow.document.createElement('input');
		fileInput.type = 'file';
		fileInput.multiple = true;
		fileInput.accept = '.ttf,.otf,.woff,.woff2';
		fileInput.addClass('inkwell-hidden-file-input');
		containerEl.appendChild(fileInput);

		fileInput.addEventListener('change', () => {
			const files = Array.from(fileInput.files ?? []);
			if (files.length === 0) return;

			void (async () => {
				let importedCount = 0;
				for (const file of files) {
					const ext = getFontExtension(file.name);
					if (!isSupportedFontExtension(ext)) {
						new Notice(
							`"${file.name}" is not supported. Use .ttf, .otf, .woff, or .woff2.`,
						);
						continue;
					}

					const buffer = await file.arrayBuffer();
					if (buffer.byteLength === 0) {
						new Notice(`The file "${file.name}" is empty.`);
						continue;
					}

					const inferred = inferFontAttributes(file.name);
					const tempFamily = generateUniqueFamilyName(inferred.displayName, 'validation');
					const validation = await validateFontFaceBuffer(
						tempFamily,
						buffer,
						inferred.style,
						inferred.weight,
					);

					if (!validation.valid) {
						new Notice(
							`Could not load "${file.name}" as a valid font: ${validation.error}`,
						);
						continue;
					}

					// Duplicate detection and non-destructive resolution
					const uniqueFileName = resolveUniqueFileName(
						this.plugin.settings.customFonts,
						file.name,
					);
					const uniqueDisplayName = resolveUniqueDisplayName(
						this.plugin.settings.customFonts,
						inferred.displayName,
					);

					if (uniqueFileName !== file.name || uniqueDisplayName !== inferred.displayName) {
						new Notice(
							`A duplicate of "${file.name}" was saved as "${uniqueFileName}" ("${uniqueDisplayName}").`,
						);
					}

					await ensureFontsDirectory(this.app.vault);
					const relativePath = `${getInkwellFontsDir(this.app.vault)}/${uniqueFileName}`;
					await this.app.vault.adapter.writeBinary(relativePath, buffer);

					const id = `font-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
					const familyName = generateUniqueFamilyName(uniqueDisplayName, id);

					const fontItem: CustomFontItem = {
						id,
						name: uniqueDisplayName,
						familyName,
						fileName: uniqueFileName,
						relativePath,
						format: inferred.format,
						weight: inferred.weight,
						style: inferred.style,
						extension: inferred.extension,
						sizeBytes: buffer.byteLength,
						importedAt: new Date().toISOString(),
					};

					await loadFontItemIntoDocument(this.app.vault, fontItem, undefined, this.app);
					this.plugin.settings.customFonts.push(fontItem);
					importedCount++;
				}

				if (importedCount > 0) {
					await this.plugin.saveSettings();
					this.display();
					new Notice(
						importedCount === 1
							? 'Custom font imported.'
							: `${importedCount} custom fonts imported.`,
					);
				}
				fileInput.value = '';
			})();
		});

		importSetting.addButton((btn) => {
			btn
				.setButtonText('Import a font…')
				.setCta()
				.onClick(() => {
					fileInput.click();
				});
		});

		// Font items list, boxed under the import zone
		const fontsBox = containerEl.createDiv({ cls: 'inkwell-settings-box' });
		fontsBox.createDiv({ cls: 'inkwell-settings-box-title', text: 'Imported fonts' });
		const fonts = this.plugin.settings.customFonts;
		if (fonts.length === 0) {
			const emptyBox = fontsBox.createDiv({ cls: 'inkwell-fonts-empty' });
			emptyBox.createEl('p', {
				text: 'No custom fonts yet. Use the button above to add font files.',
			});
		} else {
			const listContainer = fontsBox.createDiv({ cls: 'inkwell-fonts-list' });

			fonts.forEach((font, index) => {
				const card = listContainer.createDiv({ cls: 'inkwell-font-card' });

				const topRow = card.createDiv({ cls: 'inkwell-font-card-top' });
				const titleWrap = topRow.createDiv({ cls: 'inkwell-font-card-title' });
				titleWrap.createSpan({ cls: 'inkwell-font-card-name', text: font.name });

				const badgesWrap = topRow.createDiv({ cls: 'inkwell-font-card-badges' });
				badgesWrap.createSpan({
					cls: 'inkwell-palette-badge',
					text: font.extension.toUpperCase(),
				});
				if (font.weight === 'bold') {
					badgesWrap.createSpan({ cls: 'inkwell-palette-badge', text: 'Bold' });
				} else if (font.weight !== 'normal') {
					badgesWrap.createSpan({ cls: 'inkwell-palette-badge', text: font.weight });
				}
				if (font.style === 'italic') {
					badgesWrap.createSpan({ cls: 'inkwell-palette-badge', text: 'Italic' });
				}
				badgesWrap.createSpan({
					cls: 'inkwell-palette-badge inkwell-font-size-badge',
					text: `${(font.sizeBytes / 1024).toFixed(1)} Ko`,
				});

				// Preview area
				const previewEl = card.createDiv({ cls: 'inkwell-font-card-preview' });
				previewEl.setText('The quick brown fox jumps over the lazy dog. 1234567890');
				previewEl.style.fontFamily = `'${font.familyName}', sans-serif`;
				previewEl.style.fontWeight = font.weight;
				previewEl.style.fontStyle = font.style;

				// Action buttons
				const actionsWrap = card.createDiv({ cls: 'inkwell-font-card-actions' });

				const renameBtn = actionsWrap.createEl('button', {
					cls: 'inkwell-font-action-btn',
					text: 'Rename',
				});
				renameBtn.setAttribute(FOCUS_ATTR, `font:${font.id}:rename`);
				renameBtn.addEventListener('click', () => {
					new RenameFontModal(
						this.app,
						font,
						this.plugin.settings.customFonts,
						(newName) => {
							void (async () => {
								font.name = newName;
								await this.plugin.saveSettings();
								this.display();
								new Notice(`Renamed font to "${newName}".`);
							})();
						},
					).open();
				});

				const deleteBtn = actionsWrap.createEl('button', {
					cls: 'inkwell-font-action-btn is-danger',
					text: 'Remove',
				});
				deleteBtn.setAttribute(FOCUS_ATTR, `font:${font.id}:remove`);
				deleteBtn.addEventListener('click', () => {
					new ConfirmDeleteFontModal(this.app, font, () => {
						void (async () => {
							unregisterFontFromDocument(font, undefined, this.app);
							try {
								const exists = await this.app.vault.adapter.exists(font.relativePath);
								if (exists) {
									await this.app.vault.adapter.remove(font.relativePath);
								}
							} catch (err) {
								console.warn('[TypeBetter] Could not delete the font file:', err);
							}
							this.plugin.settings.customFonts.splice(index, 1);
							await this.plugin.saveSettings();
							this.display();
							new Notice(`Removed font: ${font.name}.`);
						})();
					}).open();
				});
			});
		}

		// Notice card for sync documentation
		const docCard = containerEl.createDiv({ cls: 'inkwell-fonts-doc-card' });
		new Setting(docCard).setName('Transfer fonts with your vault').setHeading();
		const p1 = docCard.createEl('p');
		p1.setText(
			'To move your fonts to another device, copy the plugin’s fonts folder and data.json into the target vault. This works locally and offline.',
		);
		const p2 = docCard.createEl('p', { cls: 'inkwell-fonts-doc-disclaimer' });
		p2.setText(
			'TypeBetter renders these fonts in Obsidian. Other apps use a standard fallback if the font is unavailable, without changing your text.',
		);
	}
}
