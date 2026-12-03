import { DISPLAY_MODES, MODULE_ID, SETTINGS } from "./constants.mjs";
import { ParagonCharacterSheet } from "./sheets/paragon-sheet.mjs";

function toggleOwnCharacterSheet() {
  const actor = game.user?.character || canvas?.tokens?.controlled?.[0]?.actor;
  if (!actor || actor.type !== "character") {
    ui.notifications?.warn(game.i18n.localize("PARAGON.Notifications.NoCharacter"));
    return false;
  }

  const existing = [...foundry.applications.instances.values()].find(
    (app) => app instanceof ParagonCharacterSheet && app.document?.uuid === actor.uuid,
  );
  if (existing) {
    existing.close();
    return true;
  }

  if (actor.sheet instanceof ParagonCharacterSheet) {
    actor.sheet.render(true);
  } else {
    new ParagonCharacterSheet({ document: actor }).render(true);
  }
  return true;
}

function syncOpenSheetsDisplayMode(mode) {
  for (const app of foundry.applications.instances.values()) {
    if (app instanceof ParagonCharacterSheet) {
      app.applyDisplayMode(mode);
      app.render();
    }
  }
}

Hooks.once("init", () => {
  game.settings.register(MODULE_ID, SETTINGS.DISPLAY_MODE, {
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
    onChange: (value) => syncOpenSheetsDisplayMode(value),
  });

  game.settings.register(MODULE_ID, SETTINGS.HIDE_EQUIPPED_IN_BACKPACK, {
    name: "PARAGON.Settings.HideEquippedInBackpack.Name",
    hint: "PARAGON.Settings.HideEquippedInBackpack.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => {
      for (const app of foundry.applications.instances.values()) {
        if (app instanceof ParagonCharacterSheet) app.render();
      }
    },
  });

  game.settings.register(MODULE_ID, SETTINGS.TOKEN_STAGE_EFFECTS, {
    name: "PARAGON.Settings.TokenStageEffects.Name",
    hint: "PARAGON.Settings.TokenStageEffects.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: true,
    onChange: () => {
      for (const app of foundry.applications.instances.values()) {
        if (app instanceof ParagonCharacterSheet) app.render();
      }
    },
  });

  game.keybindings.register(MODULE_ID, "toggleSheet", {
    name: "PARAGON.Keybindings.ToggleSheet.Name",
    hint: "PARAGON.Keybindings.ToggleSheet.Hint",
    editable: [{ key: "KeyC", modifiers: ["Alt"] }],
    onDown: () => toggleOwnCharacterSheet(),
  });

  game.keybindings.register(MODULE_ID, "pinTooltip", {
    name: "PARAGON.Keybindings.PinTooltip.Name",
    hint: "PARAGON.Keybindings.PinTooltip.Hint",
    editable: [{ key: "KeyT" }],
    precedence: CONST.KEYBINDING_PRECEDENCE.PRIORITY,
    onDown: () => ParagonCharacterSheet.tryPinActiveTooltip(),
  });

  foundry.documents.collections.Actors.registerSheet(MODULE_ID, ParagonCharacterSheet, {
    types: ["character"],
    makeDefault: false,
    label: "PARAGON.SheetLabel",
  });
});

Hooks.on("collapseSidebar", () => {
  for (const app of foundry.applications.instances.values()) {
    if (app instanceof ParagonCharacterSheet) {
      app.updateFullscreenBounds();
    }
  }
});

Hooks.on("renderHotbar", () => {
  for (const app of foundry.applications.instances.values()) {
    if (app instanceof ParagonCharacterSheet) {
      app.render();
    }
  }
});
