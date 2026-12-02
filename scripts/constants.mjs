export const MODULE_ID = "paragon";

export const SETTINGS = Object.freeze({
  DISPLAY_MODE: "displayMode",
});

export const DISPLAY_MODES = Object.freeze({
  WINDOWED: "windowed",
  FULLSCREEN: "fullscreen",
});

export const TABS = Object.freeze([
  { id: "inventory", icon: "fa-solid fa-backpack", label: "PARAGON.Tabs.Inventory" },
  { id: "combat", icon: "fa-solid fa-swords", label: "PARAGON.Tabs.Combat" },
  { id: "skills", icon: "fa-solid fa-compass-drafting", label: "PARAGON.Tabs.Skills" },
  { id: "powers", icon: "fa-solid fa-burst", label: "PARAGON.Tabs.Powers" },
  { id: "spells", icon: "fa-solid fa-wand-sparkles", label: "PARAGON.Tabs.Spells" },
  { id: "biography", icon: "fa-solid fa-feather-pointed", label: "PARAGON.Tabs.Biography" },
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
  for: { abbr: "FOR", full: "Força" },
  des: { abbr: "DES", full: "Destreza" },
  con: { abbr: "CON", full: "Constituição" },
  int: { abbr: "INT", full: "Inteligência" },
  sab: { abbr: "SAB", full: "Sabedoria" },
  car: { abbr: "CAR", full: "Carisma" },
});

export const COMBAT_SKILL_KEYS = Object.freeze(["inic", "perc", "fort", "ref", "von"]);
export const SAVE_SKILL_KEYS = Object.freeze(["fort", "ref", "von"]);
export const INVENTORY_ITEM_TYPES = Object.freeze(["arma", "equipamento", "consumivel", "tesouro"]);
export const MIN_GRID_CELLS = 36;
export const QUICK_BELT_SLOTS = 5;
export const WORN_LIMIT = 4;
