const MODULE_ID = "paragon";
const SETTING_DISPLAY_MODE = "displayMode";
const DISPLAY_MODES = Object.freeze({
  WINDOWED: "windowed",
  FULLSCREEN: "fullscreen",
});

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

export class ParagonCharacterSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  static DEFAULT_OPTIONS = {
    id: "paragon-sheet-{id}",
    classes: ["paragon-app"],
    tag: "form",
    position: {
      width: 1120,
      height: 760,
    },
    window: {
      resizable: true,
      icon: "fa-solid fa-shield-halved",
      controls: [
        {
          action: "toggleDisplayMode",
          icon: "fa-solid fa-expand",
          label: "PARAGON.Actions.ToggleFullscreen",
        },
      ],
    },
    form: {
      submitOnChange: true,
      closeOnSubmit: false,
    },
    actions: {
      toggleDisplayMode: ParagonCharacterSheet.#onToggleDisplayMode,
    },
  };

  static PARTS = {
    sheet: {
      template: `modules/${MODULE_ID}/templates/paragon-sheet.hbs`,
    },
  };

  get title() {
    return this.document?.name || "Paragon";
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const actor = this.document;
    const system = actor.system ?? {};
    const displayMode = game.settings.get(MODULE_ID, SETTING_DISPLAY_MODE) || DISPLAY_MODES.WINDOWED;

    return {
      ...context,
      actor,
      system,
      displayMode,
      isFullscreen: displayMode === DISPLAY_MODES.FULLSCREEN,
      fullBodyArt: actor.getFlag(MODULE_ID, "fullBodyArt") || actor.img,
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const displayMode = game.settings.get(MODULE_ID, SETTING_DISPLAY_MODE) || DISPLAY_MODES.WINDOWED;
    this.element.dataset.displayMode = displayMode;
    this.element.dataset.theme = "clay-ember";
  }

  static async #onToggleDisplayMode() {
    const current = game.settings.get(MODULE_ID, SETTING_DISPLAY_MODE) || DISPLAY_MODES.WINDOWED;
    const next = current === DISPLAY_MODES.FULLSCREEN ? DISPLAY_MODES.WINDOWED : DISPLAY_MODES.FULLSCREEN;
    await game.settings.set(MODULE_ID, SETTING_DISPLAY_MODE, next);
  }
}

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, SETTING_DISPLAY_MODE, {
    name: "PARAGON.Settings.DisplayMode.Name",
    hint: "PARAGON.Settings.DisplayMode.Hint",
    scope: "client",
    config: true,
    type: String,
    choices: {
      [DISPLAY_MODES.WINDOWED]: "PARAGON.Settings.DisplayMode.Windowed",
      [DISPLAY_MODES.FULLSCREEN]: "PARAGON.Settings.DisplayMode.Fullscreen",
    },
    default: DISPLAY_MODES.WINDOWED,
    onChange: (value) => {
      for (const app of foundry.applications.instances.values()) {
        if (app instanceof ParagonCharacterSheet && app.element) {
          app.element.dataset.displayMode = value;
        }
      }
    },
  });

  foundry.documents.collections.Actors.registerSheet(MODULE_ID, ParagonCharacterSheet, {
    types: ["character"],
    makeDefault: false,
    label: "PARAGON.SheetLabel",
  });
});
