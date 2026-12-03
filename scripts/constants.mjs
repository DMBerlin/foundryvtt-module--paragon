export const MODULE_ID = "paragon";

export const SETTINGS = Object.freeze({
  DISPLAY_MODE: "displayMode",
  HIDE_EQUIPPED_IN_BACKPACK: "hideEquippedInBackpack",
  TOKEN_STAGE_EFFECTS: "tokenStageEffects",
});

export const DISPLAY_MODES = Object.freeze({
  WINDOWED: "windowed",
  FULLSCREEN: "fullscreen",
});

export const TABS = Object.freeze([
  { id: "inventory", icon: "fa-solid fa-backpack", label: "PARAGON.Tabs.Inventory" },
  { id: "character", icon: "fa-solid fa-user-shield", label: "PARAGON.Tabs.Character" },
  { id: "biography", icon: "fa-solid fa-feather-pointed", label: "PARAGON.Tabs.Biography" },
]);

export const CHARACTER_SUBTABS = Object.freeze([
  { id: "summary", icon: "fa-solid fa-id-card", label: "PARAGON.Tabs.Summary" },
  { id: "combat", icon: "fa-solid fa-swords", label: "PARAGON.Tabs.Combat" },
  { id: "effects", icon: "fa-solid fa-sparkles", label: "PARAGON.Tabs.Effects" },
  { id: "powers", icon: "fa-solid fa-burst", label: "PARAGON.Tabs.Powers" },
  { id: "spells", icon: "fa-solid fa-wand-sparkles", label: "PARAGON.Tabs.Spells" },
]);

export const INVENTORY_SORTS = Object.freeze([
  { id: "equipped", label: "PARAGON.Inventory.Sort.Equipped" },
  { id: "name", label: "PARAGON.Inventory.Sort.Name" },
  { id: "spaces", label: "PARAGON.Inventory.Sort.Spaces" },
]);

export const EFFECTS_FILTERS = Object.freeze([
  { id: "all", label: "PARAGON.Effects.Filters.All" },
  { id: "active", label: "PARAGON.Effects.Filters.Active" },
  { id: "onuse", label: "PARAGON.Effects.Filters.OnUse" },
  { id: "passive", label: "PARAGON.Effects.Filters.Passive" },
  { id: "inactive", label: "PARAGON.Effects.Filters.Inactive" },
]);

export const INVENTORY_FILTERS = Object.freeze([
  { id: "all", icon: "fa-solid fa-grid-2", label: "PARAGON.Inventory.Filters.All" },
  { id: "arma", icon: "fa-solid fa-sword", label: "PARAGON.Inventory.Filters.Weapons" },
  { id: "armor", icon: "fa-solid fa-shield", label: "PARAGON.Inventory.Filters.Armor" },
  { id: "wearable", icon: "fa-solid fa-ring", label: "PARAGON.Inventory.Filters.Wearable" },
  { id: "consumivel", icon: "fa-solid fa-flask-round-potion", label: "PARAGON.Inventory.Filters.Consumables" },
  { id: "tesouro", icon: "fa-solid fa-gem", label: "PARAGON.Inventory.Filters.Treasure" },
]);

export const ABILITY_KEYS = Object.freeze(["for", "des", "con", "int", "sab", "car"]);

export const ABILITY_LABELS = Object.freeze({
  for: { abbr: "FOR", full: "PARAGON.Abilities.for" },
  des: { abbr: "DES", full: "PARAGON.Abilities.des" },
  con: { abbr: "CON", full: "PARAGON.Abilities.con" },
  int: { abbr: "INT", full: "PARAGON.Abilities.int" },
  sab: { abbr: "SAB", full: "PARAGON.Abilities.sab" },
  car: { abbr: "CAR", full: "PARAGON.Abilities.car" },
});

export const COMBAT_SKILL_KEYS = Object.freeze(["inic", "perc", "fort", "refl", "vont"]);
export const SAVE_SKILL_KEYS = Object.freeze(["fort", "refl", "vont"]);
export const INVENTORY_ITEM_TYPES = Object.freeze(["arma", "equipamento", "consumivel", "tesouro"]);
export const MIN_GRID_CELLS = 36;
export const QUICK_BELT_SLOTS = 5;
export const DEFAULT_WORN_LIMIT = 4;
