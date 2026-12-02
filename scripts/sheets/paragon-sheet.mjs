import {
  ABILITY_KEYS,
  ABILITY_LABELS,
  COMBAT_SKILL_KEYS,
  DISPLAY_MODES,
  INVENTORY_FILTERS,
  INVENTORY_ITEM_TYPES,
  MIN_GRID_CELLS,
  MODULE_ID,
  QUICK_BELT_SLOTS,
  SAVE_SKILL_KEYS,
  SETTINGS,
  TABS,
  WORN_LIMIT,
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

function usesEquipmentSlots() {
  try {
    return Boolean(game.settings.get("tormenta20", "equipmentSlots"));
  } catch {
    return false;
  }
}

function isItemEquipped(item) {
  if (!["arma", "equipamento"].includes(item.type)) return false;
  if (usesEquipmentSlots()) {
    return Number(item.system?.equipado2?.slot) > 0;
  }
  return Boolean(item.system?.equipado);
}

function isArmorItem(item) {
  return item.type === "equipamento" && ["leve", "pesada"].includes(item.system?.tipo);
}

function isShieldItem(item) {
  return item.type === "equipamento" && item.system?.tipo === "escudo";
}

function extractWeaponStats(item) {
  const sys = item.system ?? {};
  const attackBonus = sys.ataque !== undefined && sys.ataque !== null && sys.ataque !== ""
    ? formatSigned(sys.ataque)
    : "—";
  const dmgRoll = sys.rolls?.find((r) => r.type === "dano");
  const damage = dmgRoll?.parts?.map((p) => p[0]).filter(Boolean).join(" + ") || sys.dano || "—";
  const critMargin = sys.criticoM ?? 20;
  const critMult = sys.criticoX ?? 2;
  const critical = `${critMargin}/${critMult}x`;
  return {
    attackBonus,
    damage,
    critical,
    summary: `ATQ ${attackBonus} · ${damage} · ${critical}`,
  };
}

function matchesInventoryFilter(item, filter) {
  if (filter === "all") return true;
  if (filter === "arma") return item.type === "arma";
  if (filter === "armor") return isArmorItem(item) || isShieldItem(item);
  if (filter === "wearable") return item.type === "equipamento" && !isArmorItem(item) && !isShieldItem(item);
  if (filter === "consumivel") return item.type === "consumivel";
  if (filter === "tesouro") return item.type === "tesouro";
  return true;
}

function formatItemTooltip(item) {
  const spaces = item.espacosTotal ?? item.system?.espacos ?? 0;
  const qty = item.system?.qtd ?? 1;
  const price = item.system?.preco ? ` · T$ ${item.system.preco}` : "";
  const eq = isItemEquipped(item) ? " [Equipado]" : "";
  return `${item.name}${eq}\nQtd: ${qty} · Espaços: ${spaces}${price}`;
}

export class ParagonCharacterSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  #activeTab = "inventory";
  #inventoryFilter = "all";
  #inventoryView = "grid";

  static DEFAULT_OPTIONS = {
    id: "paragon-sheet-{id}",
    classes: ["paragon-app"],
    tag: "form",
    position: {
      width: 1260,
      height: 800,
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
      setInventoryFilter: ParagonCharacterSheet.#onSetInventoryFilter,
      toggleInventoryView: ParagonCharacterSheet.#onToggleInventoryView,
      pickPortrait: ParagonCharacterSheet.#onPickPortrait,
      pickFullBodyArt: ParagonCharacterSheet.#onPickFullBodyArt,
      resetFullBodyArt: ParagonCharacterSheet.#onResetFullBodyArt,
      rollAbility: ParagonCharacterSheet.#onRollAbility,
      rollSkill: ParagonCharacterSheet.#onRollSkill,
      rollItem: ParagonCharacterSheet.#onRollItem,
      toggleEquip: ParagonCharacterSheet.#onToggleEquip,
      activateInventoryItem: ParagonCharacterSheet.#onActivateInventoryItem,
      editItem: ParagonCharacterSheet.#onEditItem,
      deleteItem: ParagonCharacterSheet.#onDeleteItem,
      createItem: ParagonCharacterSheet.#onCreateItem,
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

    const cargaRaw = system.attributes?.carga ?? { value: 0, limit: 10, max: 20, pct: 0, encumbered: false };
    const carga = {
      value: Number(cargaRaw.value) || 0,
      limit: Number(cargaRaw.limit) || 10,
      max: Number(cargaRaw.max) || 20,
      pct: Math.max(0, Math.min(100, Number(cargaRaw.pct) || clampPct(cargaRaw.value, cargaRaw.max))),
      encumbered: Boolean(cargaRaw.encumbered),
    };

    const dinheiro = {
      to: Number(system.dinheiro?.to) || 0,
      tp: Number(system.dinheiro?.tp) || 0,
      tc: Number(system.dinheiro?.tc) || 0,
    };

    const abilities = ABILITY_KEYS.map((key) => {
      const atr = system.atributos?.[key] ?? { value: 0, base: 0 };
      return {
        key,
        abbr: ABILITY_LABELS[key].abbr,
        full: ABILITY_LABELS[key].full,
        value: atr.value ?? 0,
        signed: formatSigned(atr.value ?? 0),
        base: atr.base ?? 0,
      };
    });

    const mapSkill = (key) => {
      const sk = system.pericias?.[key];
      if (!sk) return null;
      return {
        key,
        label: sk.label || key.toUpperCase(),
        value: sk.value ?? 0,
        signed: formatSigned(sk.value ?? 0),
        trained: Boolean(sk.treinado),
      };
    };

    const saveSkills = SAVE_SKILL_KEYS.map(mapSkill).filter(Boolean);
    const combatSkills = COMBAT_SKILL_KEYS.map(mapSkill).filter(Boolean);

    const weapons = actor.items
      .filter((i) => i.type === "arma")
      .map((item) => {
        const stats = extractWeaponStats(item);
        return {
          id: item.id,
          name: item.name,
          img: item.img,
          equipped: isItemEquipped(item),
          qty: item.system?.qtd ?? 1,
          ...stats,
        };
      })
      .sort((a, b) => Number(b.equipped) - Number(a.equipped) || a.name.localeCompare(b.name, "pt-BR"));

    // Paper Doll slots (T20 JDA rules: Main Hand, Off Hand / Shield, Armor, 4 Worn items)
    const equippedWeapons = actor.items.filter((i) => i.type === "arma" && isItemEquipped(i));
    const equippedShield = actor.items.find((i) => isShieldItem(i) && isItemEquipped(i)) || null;
    const equippedArmor = actor.items.find((i) => isArmorItem(i) && isItemEquipped(i)) || null;
    const wornGear = actor.items.filter(
      (i) => i.type === "equipamento" && !isArmorItem(i) && !isShieldItem(i) && isItemEquipped(i),
    );

    const mainHandItem = equippedWeapons[0] || null;
    const offHandItem = equippedShield || equippedWeapons[1] || null;
    const featuredWeapon = mainHandItem
      ? { id: mainHandItem.id, name: mainHandItem.name, img: mainHandItem.img, ...extractWeaponStats(mainHandItem) }
      : weapons[0] || null;

    const toSlot = (slotKey, labelKey, icon, item) => ({
      slotKey,
      label: game.i18n.localize(labelKey),
      icon,
      item: item
        ? {
            id: item.id,
            name: item.name,
            img: item.img,
            type: item.type,
            tooltip: formatItemTooltip(item),
          }
        : null,
    });

    const leftSlots = [
      toSlot("mainHand", "PARAGON.PaperDoll.MainHand", "fa-solid fa-sword", mainHandItem),
      toSlot("offHand", "PARAGON.PaperDoll.OffHand", "fa-solid fa-shield", offHandItem),
      toSlot("armor", "PARAGON.PaperDoll.Armor", "fa-solid fa-shirt", equippedArmor),
    ];

    const rightSlots = Array.from({ length: WORN_LIMIT }, (_, idx) =>
      toSlot(`worn-${idx + 1}`, "PARAGON.PaperDoll.Worn", "fa-solid fa-ring", wornGear[idx] || null),
    );

    const wornCount = (equippedArmor ? 1 : 0) + wornGear.length;

    // Quick Belt (5 slots of consumables)
    const consumables = actor.items
      .filter((i) => i.type === "consumivel")
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
    const quickBelt = Array.from({ length: QUICK_BELT_SLOTS }, (_, idx) => {
      const item = consumables[idx] || null;
      return {
        index: idx + 1,
        item: item
          ? {
              id: item.id,
              name: item.name,
              img: item.img,
              qty: item.system?.qtd ?? 1,
              tooltip: formatItemTooltip(item),
            }
          : null,
      };
    });

    // Inventory Grid & List
    const allInventory = actor.items
      .filter((i) => INVENTORY_ITEM_TYPES.includes(i.type))
      .sort((a, b) => Number(isItemEquipped(b)) - Number(isItemEquipped(a)) || a.name.localeCompare(b.name, "pt-BR"));

    const filteredInventory = allInventory
      .filter((i) => matchesInventoryFilter(i, this.#inventoryFilter))
      .map((item) => ({
        id: item.id,
        name: item.name,
        img: item.img,
        type: item.type,
        qty: item.system?.qtd ?? 1,
        showQty: (item.system?.qtd ?? 1) > 1 || item.type === "consumivel",
        spaces: item.espacosTotal ?? item.system?.espacos ?? 0,
        equipped: isItemEquipped(item),
        equippable: ["arma", "equipamento"].includes(item.type),
        consumable: item.type === "consumivel",
        tooltip: formatItemTooltip(item),
      }));

    const emptyCellCount = Math.max(0, MIN_GRID_CELLS - filteredInventory.length);
    const emptyCells = Array.from({ length: emptyCellCount }, (_, i) => i);

    const inventoryFilters = INVENTORY_FILTERS.map((f) => ({
      ...f,
      active: f.id === this.#inventoryFilter,
    }));

    const effects = actor.effects.contents
      .map((ef) => ({
        id: ef.id,
        name: ef.name,
        img: ef.img || "icons/svg/aura.svg",
        disabled: Boolean(ef.disabled),
      }))
      .sort((a, b) => Number(a.disabled) - Number(b.disabled) || a.name.localeCompare(b.name, "pt-BR"));

    const classesSummary = (actor.classes ?? []).map((cls) => ({
      id: cls.id,
      name: cls.name,
      level: cls.system?.niveis ?? 1,
    }));

    const counts = {
      inventory: allInventory.length,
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
      ...ABILITY_KEYS.map((k) => ({ value: k, label: ABILITY_LABELS[k].abbr })),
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
      carga,
      dinheiro,
      abilities,
      saveSkills,
      combatSkills,
      weapons,
      featuredWeapon,
      offHandPreview: offHandItem ? { id: offHandItem.id, name: offHandItem.name, img: offHandItem.img } : null,
      leftSlots,
      rightSlots,
      wornCount,
      wornLimit: WORN_LIMIT,
      wornOverLimit: wornCount > WORN_LIMIT,
      quickBelt,
      inventoryFilters,
      inventoryView: this.#inventoryView,
      isGridView: this.#inventoryView === "grid",
      inventoryItems: filteredInventory,
      emptyCells,
      effects,
      tabs,
      activeTab: this.#activeTab,
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const displayMode = game.settings.get(MODULE_ID, SETTINGS.DISPLAY_MODE) || DISPLAY_MODES.WINDOWED;
    this.element.dataset.displayMode = displayMode;
    this.element.dataset.theme = "clay-ember";

    // Right-click on any item card/slot opens its item sheet
    this.element.querySelectorAll("[data-item-id]").forEach((el) => {
      el.addEventListener("contextmenu", (ev) => {
        ev.preventDefault();
        const item = this.document.items.get(el.dataset.itemId);
        item?.sheet?.render(true);
      });
    });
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
    new fallback.cls(this.document).render(true);
  }

  static #onSwitchTab(event, target) {
    const tabId = target.dataset.tab;
    if (!tabId || tabId === this.#activeTab) return;
    this.#activeTab = tabId;
    this.render();
  }

  static #onSetInventoryFilter(event, target) {
    const filter = target.dataset.filter;
    if (!filter || filter === this.#inventoryFilter) return;
    this.#inventoryFilter = filter;
    this.render();
  }

  static #onToggleInventoryView() {
    this.#inventoryView = this.#inventoryView === "grid" ? "list" : "grid";
    this.render();
  }

  static #onPickPortrait() {
    if (!this.isEditable) return;
    const FP = foundry.applications.apps.FilePicker.implementation;
    new FP({
      type: "image",
      current: this.document.img || "",
      callback: async (path) => {
        if (path) await this.document.update({ img: path });
      },
    }).render(true);
  }

  static #onPickFullBodyArt() {
    if (!this.isEditable) return;
    const FP = foundry.applications.apps.FilePicker.implementation;
    const current = this.document.getFlag(MODULE_ID, "fullBodyArt") || this.document.img || "";
    new FP({
      type: "image",
      current,
      callback: async (path) => {
        if (path) await this.document.setFlag(MODULE_ID, "fullBodyArt", path);
      },
    }).render(true);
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

  static async #onToggleEquip(event, target) {
    if (!this.isEditable) return;
    const itemId = target.closest("[data-item-id]")?.dataset.itemId;
    const item = this.document.items.get(itemId);
    if (!item || !["arma", "equipamento"].includes(item.type)) return;

    const nextEquipped = !isItemEquipped(item);
    const updateData = {
      "system.equipado": item.type === "arma" ? nextEquipped : nextEquipped ? 1 : 0,
    };
    if (item.system?.equipado2) {
      updateData["system.equipado2.slot"] = nextEquipped ? 1 : 0;
    }
    await item.update(updateData);
  }

  static async #onActivateInventoryItem(event, target) {
    const itemId = target.closest("[data-item-id]")?.dataset.itemId;
    const item = this.document.items.get(itemId);
    if (!item) return;

    if (["arma", "equipamento"].includes(item.type)) {
      await ParagonCharacterSheet.#onToggleEquip.call(this, event, target);
      return;
    }
    if (item.type === "consumivel" && typeof item.roll === "function") {
      await item.roll({ event });
      return;
    }
    item.sheet?.render(true);
  }

  static #onEditItem(event, target) {
    const itemId = target.closest("[data-item-id]")?.dataset.itemId;
    const item = this.document.items.get(itemId);
    item?.sheet?.render(true);
  }

  static async #onDeleteItem(event, target) {
    if (!this.isEditable) return;
    const itemId = target.closest("[data-item-id]")?.dataset.itemId;
    const item = this.document.items.get(itemId);
    if (!item) return;
    await item.delete();
  }

  static async #onCreateItem() {
    if (!this.isEditable) return;
    const typeMap = {
      arma: "arma",
      armor: "equipamento",
      wearable: "equipamento",
      consumivel: "consumivel",
      tesouro: "tesouro",
      all: "equipamento",
    };
    const type = typeMap[this.#inventoryFilter] || "equipamento";
    const [created] = await this.document.createEmbeddedDocuments("Item", [
      {
        name: game.i18n.localize("PARAGON.Inventory.NewItem"),
        type,
      },
    ]);
    created?.sheet?.render(true);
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
