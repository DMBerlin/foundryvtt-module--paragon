import {
  ABILITY_KEYS,
  ABILITY_LABELS,
  COMBAT_SKILL_KEYS,
  DISPLAY_MODES,
  MODULE_ID,
  SETTINGS,
  TABS,
} from "../constants.mjs";

const { HandlebarsApplicationMixin } = foundry.applications.api;
const { ActorSheetV2 } = foundry.applications.sheets;

function formatSigned(value) {
  const num = Number(value) || 0;
  return num >= 0 ? `+${num}` : `${num}`;
}

function clampPct(value, max) {
  const v = Number(value) || 0;
  const m = Number(max) || 0;
  if (m <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((v / m) * 100)));
}

function isWeaponEquipped(item) {
  const eq2 = item.system?.equipado2;
  if (eq2 && typeof eq2.slot === "number") return eq2.slot > 0;
  return Boolean(item.system?.equipado);
}

function summarizeWeapon(item) {
  const sys = item.system ?? {};
  const parts = [];
  if (sys.ataque !== undefined && sys.ataque !== null && sys.ataque !== "") {
    parts.push(`ATQ ${formatSigned(sys.ataque)}`);
  }
  const dmgRoll = sys.rolls?.find((r) => r.type === "dano");
  const dmgFormula = dmgRoll?.parts?.map((p) => p[0]).filter(Boolean).join(" + ") || sys.dano;
  if (dmgFormula) parts.push(dmgFormula);
  const critMargin = sys.criticoM ?? 20;
  const critMult = sys.criticoX ?? 2;
  parts.push(`${critMargin}/${critMult}x`);
  return parts.join(" · ");
}

export class ParagonCharacterSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  #activeTab = "combat";

  static DEFAULT_OPTIONS = {
    id: "paragon-sheet-{id}",
    classes: ["paragon-app"],
    tag: "form",
    position: {
      width: 1180,
      height: 780,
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
        {
          action: "openClassicSheet",
          icon: "fa-solid fa-scroll",
          label: "PARAGON.Actions.OpenClassicSheet",
        },
      ],
    },
    form: {
      submitOnChange: true,
      closeOnSubmit: false,
    },
    actions: {
      toggleDisplayMode: ParagonCharacterSheet.#onToggleDisplayMode,
      openClassicSheet: ParagonCharacterSheet.#onOpenClassicSheet,
      switchTab: ParagonCharacterSheet.#onSwitchTab,
      pickFullBodyArt: ParagonCharacterSheet.#onPickFullBodyArt,
      resetFullBodyArt: ParagonCharacterSheet.#onResetFullBodyArt,
      rollAbility: ParagonCharacterSheet.#onRollAbility,
      rollSkill: ParagonCharacterSheet.#onRollSkill,
      rollItem: ParagonCharacterSheet.#onRollItem,
      editItem: ParagonCharacterSheet.#onEditItem,
      openRace: ParagonCharacterSheet.#onOpenRace,
      adjustResource: ParagonCharacterSheet.#onAdjustResource,
      openRest: ParagonCharacterSheet.#onOpenRest,
      toggleEffect: ParagonCharacterSheet.#onToggleEffect,
      editEffect: ParagonCharacterSheet.#onEditEffect,
      createEffect: ParagonCharacterSheet.#onCreateEffect,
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
    const displayMode = game.settings.get(MODULE_ID, SETTINGS.DISPLAY_MODE) || DISPLAY_MODES.WINDOWED;
    const customArt = actor.getFlag(MODULE_ID, "fullBodyArt") || "";

    const pv = system.attributes?.pv ?? { value: 0, max: 0, temp: 0 };
    const pm = system.attributes?.pm ?? { value: 0, max: 0, temp: 0 };
    const defesa = system.attributes?.defesa ?? { value: 10, atributo: "des", outros: 0 };
    const movementWalk = system.attributes?.movement?.walk ?? 9;
    const spellDC = system.attributes?.cd ?? null;

    const abilities = ABILITY_KEYS.map((key) => {
      const atr = system.atributos?.[key] ?? { value: 0, base: 0, racial: 0, bonus: 0 };
      return {
        key,
        abbr: ABILITY_LABELS[key],
        value: atr.value ?? 0,
        signed: formatSigned(atr.value ?? 0),
        base: atr.base ?? 0,
      };
    });

    const combatSkills = COMBAT_SKILL_KEYS.map((key) => {
      const sk = system.pericias?.[key];
      if (!sk) return null;
      return {
        key,
        label: sk.label || key.toUpperCase(),
        value: sk.value ?? 0,
        signed: formatSigned(sk.value ?? 0),
        trained: Boolean(sk.treinado),
      };
    }).filter(Boolean);

    const weapons = actor.items
      .filter((i) => i.type === "arma")
      .map((item) => ({
        id: item.id,
        name: item.name,
        img: item.img,
        equipped: isWeaponEquipped(item),
        summary: summarizeWeapon(item),
        qty: item.system?.qtd ?? 1,
      }))
      .sort((a, b) => Number(b.equipped) - Number(a.equipped) || a.name.localeCompare(b.name, "pt-BR"));

    const equippedGear = actor.items
      .filter((i) => i.type === "equipamento" && isWeaponEquipped(i))
      .map((item) => ({
        id: item.id,
        name: item.name,
        img: item.img,
        tipo: item.system?.tipo || "",
      }));

    const effects = actor.effects.contents
      .map((ef) => ({
        id: ef.id,
        name: ef.name,
        img: ef.img || "icons/svg/aura.svg",
        disabled: Boolean(ef.disabled),
        isTemporary: Boolean(ef.isTemporary),
      }))
      .sort((a, b) => Number(a.disabled) - Number(b.disabled) || a.name.localeCompare(b.name, "pt-BR"));

    const classesSummary = (actor.classes ?? []).map((cls) => ({
      id: cls.id,
      name: cls.name,
      level: cls.system?.niveis ?? 1,
    }));

    const counts = {
      inventory: actor.items.filter((i) => ["arma", "equipamento", "consumivel", "tesouro"].includes(i.type)).length,
      skills: Object.keys(system.pericias ?? {}).length,
      powers: actor.items.filter((i) => i.type === "poder").length,
      spells: actor.items.filter((i) => i.type === "magia").length,
    };

    const tabs = TABS.map((t) => ({
      ...t,
      active: t.id === this.#activeTab,
      count: counts[t.id] ?? null,
    }));

    const defenseAbilityOptions = [
      { value: "", label: "—" },
      ...ABILITY_KEYS.map((k) => ({ value: k, label: ABILITY_LABELS[k] })),
    ];

    return {
      ...context,
      actor,
      system,
      editable: this.isEditable,
      displayMode,
      isFullscreen: displayMode === DISPLAY_MODES.FULLSCREEN,
      fullBodyArt: customArt || actor.img,
      hasCustomArt: Boolean(customArt),
      race: actor.race ? { id: actor.race.id, name: actor.race.name } : null,
      classesSummary,
      level: system.attributes?.nivel?.value ?? 1,
      pv: { ...pv, pct: clampPct(pv.value, pv.max) },
      pm: { ...pm, pct: clampPct(pm.value, pm.max) },
      defesa,
      defenseAbilityOptions,
      movementWalk,
      spellDC,
      abilities,
      combatSkills,
      weapons,
      equippedGear,
      effects,
      tabs,
      activeTab: this.#activeTab,
      counts,
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const displayMode = game.settings.get(MODULE_ID, SETTINGS.DISPLAY_MODE) || DISPLAY_MODES.WINDOWED;
    this.element.dataset.displayMode = displayMode;
    this.element.dataset.theme = "clay-ember";
  }

  static async #onToggleDisplayMode() {
    const current = game.settings.get(MODULE_ID, SETTINGS.DISPLAY_MODE) || DISPLAY_MODES.WINDOWED;
    const next = current === DISPLAY_MODES.FULLSCREEN ? DISPLAY_MODES.WINDOWED : DISPLAY_MODES.FULLSCREEN;
    await game.settings.set(MODULE_ID, SETTINGS.DISPLAY_MODE, next);
  }

  static async #onOpenClassicSheet() {
    const sheetClasses = CONFIG.Actor?.sheetClasses?.character ?? {};
    const fallback = Object.values(sheetClasses).find((s) => !s.id?.startsWith(`${MODULE_ID}.`));
    if (!fallback?.cls) return;
    const classic = new fallback.cls(this.document);
    classic.render(true);
  }

  static #onSwitchTab(event, target) {
    const tabId = target.dataset.tab;
    if (!tabId || tabId === this.#activeTab) return;
    this.#activeTab = tabId;
    this.render();
  }

  static #onPickFullBodyArt() {
    if (!this.isEditable) return;
    const FP = foundry.applications.apps.FilePicker.implementation;
    const current = this.document.getFlag(MODULE_ID, "fullBodyArt") || this.document.img || "";
    const picker = new FP({
      type: "image",
      current,
      callback: async (path) => {
        if (path) await this.document.setFlag(MODULE_ID, "fullBodyArt", path);
      },
    });
    picker.render(true);
  }

  static async #onResetFullBodyArt() {
    if (!this.isEditable) return;
    await this.document.unsetFlag(MODULE_ID, "fullBodyArt");
  }

  static async #onRollAbility(event, target) {
    const key = target.dataset.ability;
    if (!key || typeof this.document.rollAtributo !== "function") return;
    await this.document.rollAtributo(key, { event });
  }

  static async #onRollSkill(event, target) {
    const key = target.dataset.skill;
    if (!key || typeof this.document.rollPericia !== "function") return;
    await this.document.rollPericia(key, { event });
  }

  static async #onRollItem(event, target) {
    const itemId = target.closest("[data-item-id]")?.dataset.itemId;
    const item = this.document.items.get(itemId);
    if (!item || typeof item.roll !== "function") return;
    await item.roll({ event });
  }

  static #onEditItem(event, target) {
    const itemId = target.closest("[data-item-id]")?.dataset.itemId;
    const item = this.document.items.get(itemId);
    item?.sheet?.render(true);
  }

  static #onOpenRace() {
    this.document.race?.sheet?.render(true);
  }

  static async #onAdjustResource(event, target) {
    if (!this.isEditable) return;
    const resource = target.dataset.resource;
    const delta = Number(target.dataset.delta) || 0;
    if (!["pv", "pm"].includes(resource) || !delta) return;
    const current = Number(this.document.system?.attributes?.[resource]?.value) || 0;
    const max = Number(this.document.system?.attributes?.[resource]?.max) || 0;
    const next = Math.max(0, max > 0 ? Math.min(max, current + delta) : current + delta);
    await this.document.update({ [`system.attributes.${resource}.value`]: next });
  }

  static async #onOpenRest() {
    const RestDialog = globalThis.tormenta20?.applications?.RestConfigDialog;
    if (RestDialog?.create) {
      await RestDialog.create([this.document]);
      return;
    }
    if (typeof this.document.descanso === "function") {
      await this.document.descanso();
    }
  }

  static async #onToggleEffect(event, target) {
    if (!this.isEditable) return;
    const effectId = target.closest("[data-effect-id]")?.dataset.effectId;
    const effect = this.document.effects.get(effectId);
    if (!effect) return;
    await effect.update({ disabled: !effect.disabled });
  }

  static #onEditEffect(event, target) {
    const effectId = target.closest("[data-effect-id]")?.dataset.effectId;
    const effect = this.document.effects.get(effectId);
    effect?.sheet?.render(true);
  }

  static async #onCreateEffect() {
    if (!this.isEditable) return;
    const [created] = await this.document.createEmbeddedDocuments("ActiveEffect", [
      {
        name: game.i18n.localize("PARAGON.Effects.NewName"),
        img: "icons/svg/aura.svg",
        origin: this.document.uuid,
        disabled: false,
      },
    ]);
    created?.sheet?.render(true);
  }
}
