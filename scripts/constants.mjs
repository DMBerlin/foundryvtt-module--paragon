export const MODULE_ID = "paragon";

export const SETTINGS = Object.freeze({
  DISPLAY_MODE: "displayMode",
});

export const DISPLAY_MODES = Object.freeze({
  WINDOWED: "windowed",
  FULLSCREEN: "fullscreen",
});

export const TABS = Object.freeze([
  { id: "combat", icon: "fa-solid fa-swords", label: "PARAGON.Tabs.Combat" },
  { id: "inventory", icon: "fa-solid fa-backpack", label: "PARAGON.Tabs.Inventory" },
  { id: "skills", icon: "fa-solid fa-compass-drafting", label: "PARAGON.Tabs.Skills" },
  { id: "powers", icon: "fa-solid fa-burst", label: "PARAGON.Tabs.Powers" },
  { id: "spells", icon: "fa-solid fa-wand-sparkles", label: "PARAGON.Tabs.Spells" },
  { id: "biography", icon: "fa-solid fa-feather-pointed", label: "PARAGON.Tabs.Biography" },
]);

export const ABILITY_KEYS = Object.freeze(["for", "des", "con", "int", "sab", "car"]);

export const ABILITY_LABELS = Object.freeze({
  for: "FOR",
  des: "DES",
  con: "CON",
  int: "INT",
  sab: "SAB",
  car: "CAR",
});

export const COMBAT_SKILL_KEYS = Object.freeze(["inic", "perc", "fort", "ref", "von"]);
