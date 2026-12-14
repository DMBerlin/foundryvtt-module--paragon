import {
  ABILITY_KEYS,
  ABILITY_LABELS,
  CHARACTER_SUBTABS,
  DEFAULT_WORN_LIMIT,
  DISPLAY_MODES,
  EFFECTS_FILTERS,
  INVENTORY_FILTERS,
  INVENTORY_ITEM_TYPES,
  INVENTORY_SORTS,
  MIN_GRID_CELLS,
  MODULE_ID,
  QUICK_BELT_SLOTS,
  SAVE_SKILL_KEYS,
  SETTINGS,
  TABS,
} from "../constants.mjs";
import {
  buildEffectsModel,
  buildEffectTooltipHTML,
  buildStageGlanceEntries,
  isSceneEndActorEffect,
  openActiveEffectWizard,
} from "../effects.mjs";
import {
  buildItemTooltipHTML,
  buildStatBreakdownTooltipHTML,
  formatPinKeybindingLabel,
  isNativeControlActivationEvent,
  matchesPinKeybinding,
} from "../tooltip.mjs";
import {
  createLiveItemPinController,
  SUPPORTED_BREAKDOWN_ITEM_TYPES,
} from "../item-breakdown.mjs";
import {
  buildAbilityBreakdown,
  buildDefenseBreakdown,
  buildSkillBreakdown,
  buildSpellDCBreakdown,
  resolveStatBreakdown,
} from "../stat-breakdown.mjs";
import { getT20CPSetting, isT20CPFeatureActive, isT20CPSkillPickerPower } from "../t20cp.mjs";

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

function getT20Setting(key, fallback) {
  try {
    return game.settings.get("tormenta20", key);
  } catch {
    return fallback;
  }
}

const T20_XP_FALLBACK_TABLE = Object.freeze([
  0, 1000, 3000, 6000, 10000, 15000, 21000, 28000, 36000, 45000,
  55000, 66000, 78000, 91000, 105000, 120000, 136000, 153000, 171000, 190000,
]);

function formatXpNumber(value) {
  const num = Number(value);
  if (!Number.isFinite(num)) return "0";
  return Math.trunc(num).toLocaleString("pt-BR");
}

function getExperienceBounds(actor) {
  const level = Math.max(0, Math.trunc(Number(actor?.system?.attributes?.nivel?.value) || 0));
  const table =
    Array.isArray(CONFIG.T20?.xpPorNivel) && CONFIG.T20.xpPorNivel.length > 0
      ? CONFIG.T20.xpPorNivel
      : T20_XP_FALLBACK_TABLE;
  const maxLevel = table.length;

  if (level <= 0) {
    return { level: 0, maxLevel, min: 0, max: null };
  }
  if (level >= maxLevel) {
    const min = Number(table[maxLevel - 1]) || 0;
    return { level, maxLevel, min, max: min };
  }

  const min = Number(table[level - 1]) || 0;
  const tableNext = Number(table[level]);
  const max = Number.isFinite(tableNext)
    ? tableNext
    : Number(actor?.system?.attributes?.nivel?.xp?.proximo) || 0;
  return { level, maxLevel, min, max };
}

function buildExperienceModel(actor) {
  const xpRaw = actor.system?.attributes?.nivel?.xp;
  const isMilestone = Boolean(getT20Setting("disableExperience", false)) || !xpRaw;
  const { level, maxLevel, min, max } = getExperienceBounds(actor);
  const rawValue = Number(xpRaw?.value);
  const value = Number.isFinite(rawValue) ? Math.trunc(rawValue) : 0;
  const valueFormatted = formatXpNumber(value);
  const minFormatted = formatXpNumber(min);

  if (level <= 0) {
    return {
      isMilestone,
      canEditXp: !isMilestone,
      hasProgressBar: false,
      state: "classless",
      min: 0,
      max: 0,
      ariaNow: 0,
      value,
      valueFormatted,
      next: null,
      nextFormatted: "",
      pct: 0,
      isMaxLevel: false,
      isClassless: true,
      isReady: false,
      tooltip: game.i18n.localize("PARAGON.Header.ExperienceNoClassHint"),
    };
  }

  if (isMilestone) {
    const isMaxLevel = level >= maxLevel;
    return {
      isMilestone: true,
      canEditXp: false,
      hasProgressBar: false,
      state: isMaxLevel ? "max" : "milestone",
      min,
      max: max ?? min,
      ariaNow: max ?? min,
      value,
      valueFormatted,
      next: null,
      nextFormatted: "",
      pct: 100,
      isMaxLevel,
      isClassless: false,
      isReady: false,
      tooltip: isMaxLevel
        ? game.i18n.localize("PARAGON.Header.ExperienceMilestoneMaxHint")
        : game.i18n.format("PARAGON.Header.ExperienceMilestoneHint", { level: level + 1 }),
    };
  }

  if (level >= maxLevel) {
    return {
      isMilestone: false,
      canEditXp: true,
      hasProgressBar: true,
      state: "max",
      min,
      max: min,
      ariaNow: Math.max(min, value),
      value,
      valueFormatted,
      next: null,
      nextFormatted: "",
      pct: 100,
      isMaxLevel: true,
      isClassless: false,
      isReady: false,
      tooltip: game.i18n.format("PARAGON.Header.ExperienceMaxHint", { xp: valueFormatted }),
    };
  }

  const nextThreshold = max ?? 0;
  const span = nextThreshold - min;
  const isReady = nextThreshold > 0 && value >= nextThreshold;
  const pct = isReady
    ? 100
    : span > 0
      ? Math.max(0, Math.min(99, Math.floor(((value - min) * 100) / span)))
      : 0;
  const remaining = Math.max(0, nextThreshold - Math.max(min, value));
  const nextFormatted = formatXpNumber(nextThreshold);
  const ariaNow = Math.max(min, Math.min(nextThreshold, value));

  const tooltip = isReady
    ? game.i18n.format("PARAGON.Header.ExperienceReadyHint", {
        xp: valueFormatted,
        next: nextFormatted,
        level: level + 1,
      })
    : value < min
      ? game.i18n.format("PARAGON.Header.ExperienceBelowMinHint", {
          xp: valueFormatted,
          min: minFormatted,
          next: nextFormatted,
          level,
        })
      : game.i18n.format("PARAGON.Header.ExperienceProgressHint", {
          pct,
          remaining: formatXpNumber(remaining),
          level: level + 1,
        });

  return {
    isMilestone: false,
    canEditXp: true,
    hasProgressBar: true,
    state: isReady ? "ready" : "progress",
    min,
    max: nextThreshold,
    ariaNow,
    value,
    valueFormatted,
    next: nextThreshold,
    nextFormatted,
    pct,
    isMaxLevel: false,
    isClassless: false,
    isReady,
    tooltip,
  };
}

function usesEquipmentSlots() {
  return Boolean(getT20Setting("equipmentSlots", false));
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

function isHandItem(item) {
  if (item.type === "arma") return true;
  if (item.type === "equipamento") {
    const slotType = item.system?.equipado2?.type;
    if (slotType === "hand") return true;
    return isShieldItem(item) || item.system?.tipo === "esoterico";
  }
  return false;
}

function isTwoHandedWeapon(item) {
  return item.type === "arma" && item.system?.empunhadura === "duas";
}

function isAdaptableWeapon(item) {
  return item.type === "arma" && Boolean(item.system?.propriedades?.ada);
}

function isWieldedTwoHanded(item) {
  if (item.type !== "arma") return false;
  if (usesEquipmentSlots()) return item.system?.equipado2?.slot === 12.1;
  return Number(item.system?.equipado) === 2;
}

function roundSpaces(value) {
  const num = Number(value) || 0;
  return Number(num.toFixed(2));
}

function computeStackSpaces(item) {
  const unit = Number(item.system?.espacos) || 0;
  const qty = Number(item.system?.qtd) || 0;
  return roundSpaces(unit * qty);
}

function extractWeaponStats(item) {
  const sys = item.system ?? {};
  const labels = item.labels ?? {};

  const attackBonus = labels.toHit ?? "—";
  const dmgRoll = sys.rolls?.find((r) => r.type === "dano");
  const baseParts = dmgRoll?.parts?.map((p) => p[0]).filter(Boolean).join(" + ") || "—";
  const adaptedDie = isAdaptableWeapon(item) && isWieldedTwoHanded(item) && dmgRoll?.adaptavel
    ? dmgRoll.adaptavel
    : null;
  const damage = adaptedDie || labels.dano || baseParts;

  const critMargin = sys.criticoM ?? 20;
  const critMult = sys.criticoX ?? 2;
  const critical = labels.critico || `${critMargin}/${critMult}x`;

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

function resolveTraitTags(traitObj, configMap = {}) {
  const tags = [];
  const values = Array.isArray(traitObj?.value)
    ? traitObj.value
    : traitObj?.value instanceof Set
      ? [...traitObj.value]
      : [];
  for (const key of values) {
    const raw = configMap?.[key];
    const label = typeof raw === "string" ? game.i18n.localize(raw) : raw?.label ? game.i18n.localize(raw.label) : key;
    if (label) tags.push(label);
  }
  if (typeof traitObj?.custom === "string" && traitObj.custom.trim()) {
    for (const part of traitObj.custom.split(/[;,]/)) {
      const trimmed = part.trim();
      if (trimmed) tags.push(trimmed);
    }
  }
  return tags;
}

function buildTraitsContext(system) {
  const t20 = CONFIG.T20 ?? {};
  const sizeKey = system.tracos?.tamanho || "med";
  const sizeOptions = Object.entries(t20.actorSizes ?? { min: "Minúsculo", peq: "Pequeno", med: "Médio", gra: "Grande", eno: "Enorme", col: "Colossal" })
    .map(([value, label]) => ({ value, label: game.i18n.localize(label) }));

  const movementObj = system.attributes?.movement ?? {};
  const unit = movementObj.unit || "m";
  const moveLabels = {
    walk: "Terrestre",
    swim: "Natação",
    fly: "Voo",
    climb: "Escalada",
    burrow: "Escavação",
  };
  const movements = [];
  for (const [k, fallbackLabel] of Object.entries(moveLabels)) {
    const raw = movementObj[k];
    const val = typeof raw === "object" && raw !== null ? Number(raw.value) || 0 : Number(raw) || 0;
    if (val > 0 || k === "walk") {
      const cfgLabel = t20.movementTypes?.[k];
      const label = cfgLabel ? game.i18n.localize(cfgLabel) : fallbackLabel;
      movements.push(`${label} ${val}${unit}`);
    }
  }

  const damageRes = [];
  for (const [k, v] of Object.entries(system.tracos?.resistencias ?? {})) {
    if (!v) continue;
    const rawType = t20.damageTypes?.[k] || k;
    const label = game.i18n.localize(rawType);
    const val = Number(v.value) || 0;
    const exc = Number(v.excecao) || 0;
    if (v.imunidade) damageRes.push(`${label} (Imune)`);
    else if (v.vulnerabilidade) damageRes.push(`${label} (Vuln.)`);
    else if (v.danoPorDado) damageRes.push(`${label} (/dado)`);
    else if (val > 0 && exc > 0) damageRes.push(`${label} ${val} (exc. ${exc})`);
    else if (val > 0) damageRes.push(`${label} ${val}`);
    else if (exc > 0) damageRes.push(`${exc}/${label}`);
  }

  const conditionImm = resolveTraitTags(system.tracos?.ic, t20.conditionTypes);
  const senses = resolveTraitTags(system.attributes?.sentidos, t20.senses);
  const profWeapons = resolveTraitTags(system.tracos?.profArmas, t20.profArmas);
  const profArmors = resolveTraitTags(system.tracos?.profArmaduras, t20.profArmaduras);
  const languages = resolveTraitTags(system.tracos?.idiomas, t20.idiomas);

  return {
    sizeKey,
    sizeOptions,
    movements,
    damageRes,
    conditionImm,
    senses,
    profWeapons,
    profArmors,
    languages,
  };
}

const SPELL_CIRCLE_COSTS = Object.freeze({ 1: 1, 2: 3, 3: 6, 4: 10, 5: 15 });

const BIO_NOTE_KEYS = Object.freeze([
  { key: "diario1", placeholderKey: "T20.Journal1" },
  { key: "diario2", placeholderKey: "T20.Journal2" },
  { key: "diario3", placeholderKey: "T20.Journal3" },
  { key: "diario4", placeholderKey: "T20.Journal4" },
]);

async function enrichBioHTML(raw, actor) {
  const text = typeof raw === "string" ? raw : "";
  if (!text.trim()) return "";
  const TextEditorImpl = foundry.applications?.ux?.TextEditor?.implementation ?? globalThis.TextEditor;
  if (!TextEditorImpl?.enrichHTML) return "";
  try {
    return await TextEditorImpl.enrichHTML(text, {
      relativeTo: actor,
      secrets: Boolean(actor?.isOwner),
    });
  } catch {
    // Never fall back to raw HTML, which could expose unrevealed secret blocks
    return "";
  }
}

function formatActivationSummary(item) {
  const t20 = CONFIG.T20 ?? {};
  const sys = item.system ?? {};
  const labels = item.labels ?? {};
  const parts = [];
  if (labels.ativacao) {
    parts.push(labels.ativacao);
  } else if (sys.ativacao?.execucao) {
    const raw = t20.abilityActivationTypes?.[sys.ativacao.execucao];
    parts.push(typeof raw === "string" ? game.i18n.localize(raw) : sys.ativacao.execucao);
  }
  const cost = Number(sys.ativacao?.custo) || 0;
  if (cost > 0) parts.push(`${cost} PM`);
  if (labels.range) {
    parts.push(labels.range);
  } else if (sys.alcance && sys.alcance !== "none") {
    const rawRange = t20.distanceUnits?.[sys.alcance];
    parts.push(typeof rawRange === "string" ? game.i18n.localize(rawRange) : sys.alcance);
  }
  return parts.join(" · ");
}

function findManualConditionEffect(actor, statusId) {
  if (!statusId) return null;
  return actor.effects.find(
    (ef) => Boolean(ef.flags?.[MODULE_ID]?.manualCondition) && ef.statuses?.has(statusId),
  ) || null;
}

function hasExternalConditionEffect(actor, statusId) {
  if (!statusId) return false;
  for (const ef of actor.allApplicableEffects()) {
    if (ef.statuses?.has(statusId) && !ef.flags?.[MODULE_ID]?.manualCondition) return true;
  }
  return false;
}

function hashSeed(str) {
  const s = String(str ?? "");
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

function createSeededRng(seed) {
  let a = (Number(seed) || 1) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const BLOOD_STAIN_SHAPES = [
  "M-8,-4 C-5,-11 6,-10 10,-3 C13,3 9,10 1,11 C-7,11 -12,4 -8,-4 Z M13,-8 A2.5,2.5 0 1,0 13,-3 A2.5,2.5 0 1,0 13,-8 Z M-12,7 A1.8,1.8 0 1,0 -12,10.6 A1.8,1.8 0 1,0 -12,7 Z",
  "M-11,-2 C-8,-8 -1,-12 5,-7 C9,-4 14,-5 12,2 C10,8 2,11 -5,8 C-11,6 -13,2 -11,-2 Z M-15,-6 A2,2 0 1,0 -15,-2 A2,2 0 1,0 -15,-6 Z M16,6 A2.2,2.2 0 1,0 16,10.4 A2.2,2.2 0 1,0 16,6 Z",
  "M-6,-10 C0,-12 7,-6 6,2 C5,9 -1,13 -7,9 C-11,6 -11,-8 -6,-10 Z M10,-11 A1.9,1.9 0 1,0 10,-7.2 A1.9,1.9 0 1,0 10,-11 Z M11,5 A2.8,2.8 0 1,0 11,10.6 A2.8,2.8 0 1,0 11,5 Z",
  "M-12,0 C-10,-6 -4,-9 2,-8 C8,-7 13,-2 11,4 C9,9 1,10 -5,8 C-10,6 -13,4 -12,0 Z M15,-3 A1.6,1.6 0 1,0 15,0.2 A1.6,1.6 0 1,0 15,-3 Z M-16,4 A2.3,2.3 0 1,0 -16,8.6 A2.3,2.3 0 1,0 -16,4 Z M2,-13 A1.7,1.7 0 1,0 2,-9.6 A1.7,1.7 0 1,0 2,-13 Z",
  "M-5,-5 C-2,-9 5,-8 7,-2 C9,4 4,9 -2,8 C-7,7 -8,-1 -5,-5 Z M11,-5 A1.5,1.5 0 1,0 11,-2 A1.5,1.5 0 1,0 11,-5 Z M-9,8 A2,2 0 1,0 -9,12 A2,2 0 1,0 -9,8 Z M6,9 A1.4,1.4 0 1,0 6,11.8 A1.4,1.4 0 1,0 6,9 Z",
  "M-14,-4 C-10,-13 4,-15 13,-7 C18,-1 15,11 4,14 C-7,16 -17,8 -14,-4 Z M18,-9 A2.6,2.6 0 1,0 18,-3.8 A2.6,2.6 0 1,0 18,-9 Z M-18,9 A2.2,2.2 0 1,0 -18,13.4 A2.2,2.2 0 1,0 -18,9 Z",
];

const BLOOD_STAIN_PALETTE = ["#7e1116", "#6a0d12", "#8d171c", "#54090e"];

/**
 * Generate organic blood splatters over the token (and slightly past cell borders),
 * scaling count, size, and opacity proportionally to HP lost while staying stable
 * across unrelated re-renders via a session-randomized seed.
 */
function buildDynamicBloodStains(seed, damageRatio, isDead, gridSpanX = 1, gridSpanY = 1) {
  const spanX = Math.max(1, Number(gridSpanX) || 1);
  const spanY = Math.max(1, Number(gridSpanY) || 1);
  const vbW = Math.round(spanX * 140);
  const vbH = Math.round(spanY * 140);
  const viewBox = `0 0 ${vbW} ${vbH}`;
  if (!(damageRatio > 0)) return { viewBox, stains: [] };

  const rng = createSeededRng(seed);
  const maxStains = 13;
  const count = Math.max(1, Math.min(maxStains, Math.ceil(damageRatio * maxStains)));
  const cx = vbW / 2;
  const cy = vbH / 2;
  const sizeFactor = Math.min(vbW, vbH) / 140;
  const stains = [];

  for (let i = 0; i < count; i++) {
    const shapeIdx = Math.floor(rng() * BLOOD_STAIN_SHAPES.length);
    const colorIdx = Math.floor(rng() * BLOOD_STAIN_PALETTE.length);
    const angle = rng() * Math.PI * 2;
    const rot = (rng() * 360).toFixed(1);
    const scaleNum = (0.46 + rng() * 0.56 + damageRatio * 0.44) * sizeFactor;
    // Maximum radial extent across BLOOD_STAIN_SHAPES is <= 25 SVG units, so padding by 25 * scale guarantees zero edge slicing at any rotation
    const pad = Math.min(cx - 2, cy - 2, Math.ceil(25 * scaleNum));
    const maxFrac = i < 3 ? 0.3 : 0.38;
    const maxRx = Math.max(0, Math.min(maxFrac * vbW, cx - pad));
    const maxRy = Math.max(0, Math.min(maxFrac * vbH, cy - pad));
    const radialFrac = 0.08 + Math.sqrt(rng()) * 0.92;
    const x = (cx + Math.cos(angle) * radialFrac * maxRx).toFixed(1);
    const y = (cy + Math.sin(angle) * radialFrac * maxRy).toFixed(1);
    const scale = scaleNum.toFixed(2);
    const opacity = Math.min(0.84, 0.4 + damageRatio * 0.34 + rng() * 0.1).toFixed(2);
    const fill = isDead ? "#4a080c" : BLOOD_STAIN_PALETTE[colorIdx];
    stains.push({
      d: BLOOD_STAIN_SHAPES[shapeIdx],
      transform: `translate(${x} ${y}) rotate(${rot}) scale(${scale})`,
      fill,
      opacity,
    });
  }
  return { viewBox, stains };
}

/**
 * Compute 3-channel dynamic visual state for the Virtual Grid Token Stage:
 * - HP channel: dynamic blood splatters over token/border, cell border urgency, arch vignette (respecting T20 negative dying range).
 * - PM channel: progressive token saturation loss as mana drains (neutral when pm.max <= 0).
 * - Conditions & Effects channel: single dominant token filter by strict precedence + Glance rail from shared effects model.
 */
function computeTokenStageState(actor, pv, pm, enabled, effectsModel, bloodSeed = 1, gridSpanX = 1, gridSpanY = 1) {
  if (!enabled) {
    return {
      enabled: false,
      hpTier: "healthy",
      pmTier: "neutral",
      hasTempPv: false,
      tokenFilter: "none",
      bloodViewBox: "0 0 140 140",
      bloodStains: [],
      statusIcons: [],
      extraStatusCount: 0,
      extraStatusLabel: "",
      extraStatusTooltip: "",
    };
  }

  const statuses = actor.statuses ?? new Set();
  const pvVal = Number(pv?.value) || 0;
  const pvMax = Number(pv?.max) || 0;

  // `morto` is the sole authority for "dead"; T20 clamps pv.value to pv.min without auto-applying `morto`
  const isDead = Boolean(statuses.has("morto"));
  const missingHp = pvMax > 0 ? Math.max(0, pvMax - pvVal) : 0;
  const damageRatio = isDead ? 1 : pvMax > 0 ? Math.min(1, missingHp / pvMax) : 0;

  let hpTier = "healthy";
  if (isDead) {
    hpTier = "dead";
  } else if (pvMax > 0 && pvVal <= 0) {
    hpTier = "dying";
  } else if (pvMax > 0) {
    const ratio = pvVal / pvMax;
    if (ratio <= 0.25) hpTier = "critical";
    else if (ratio <= 0.5) hpTier = "bloodied";
    else if (ratio <= 0.75) hpTier = "scratched";
  }

  const pmVal = Number(pm?.value) || 0;
  const pmMax = Number(pm?.max) || 0;
  let pmTier = "neutral";
  if (pmMax > 0) {
    const ratio = Math.max(0, Math.min(1, pmVal / pmMax));
    if (ratio >= 0.75) pmTier = "full";
    else if (ratio >= 0.4) pmTier = "mid";
    else if (ratio > 0) pmTier = "low";
    else pmTier = "empty";
  }

  // Single dominant token filter by strict precedence (never stack conflicting CSS filters)
  let tokenFilter = "none";
  if (isDead) tokenFilter = "dead";
  else if (statuses.has("petrificado")) tokenFilter = "petrified";
  else if (statuses.has("inconsciente")) tokenFilter = "unconscious";
  else if (statuses.has("caido")) tokenFilter = "prone";
  else if (statuses.has("invisivel")) tokenFilter = "invisible";

  const glance = buildStageGlanceEntries(actor, effectsModel);
  const combinedSeed = (hashSeed(actor.id) ^ (Number(bloodSeed) || 1)) >>> 0;
  const { viewBox: bloodViewBox, stains: bloodStains } = buildDynamicBloodStains(
    combinedSeed,
    damageRatio,
    isDead,
    gridSpanX,
    gridSpanY,
  );

  return {
    enabled: true,
    hpTier,
    pmTier,
    hasTempPv: (Number(pv?.temp) || 0) > 0,
    tokenFilter,
    bloodViewBox,
    bloodStains,
    ...glance,
  };
}

function formatItemTooltip(item) {
  const spaces = computeStackSpaces(item);
  const qty = item.system?.qtd ?? 1;
  const price = item.system?.preco ? ` · T$ ${item.system.preco}` : "";
  const eq = isItemEquipped(item) ? ` [${game.i18n.localize("PARAGON.Combat.Equipped")}]` : "";
  const qtyLabel = game.i18n.localize("PARAGON.Inventory.TooltipQty");
  const spacesLabel = game.i18n.localize("PARAGON.Inventory.TooltipSpaces");
  return `${item.name}${eq}\n${qtyLabel}: ${qty} · ${spacesLabel}: ${spaces}${price}`;
}

function applyTrainedSkillsToPower(itemData, pericias) {
  itemData.effects = (itemData.effects || []).filter(
    (e) => !e.changes?.some((c) => c.key?.startsWith("system.pericias.") && c.key?.endsWith(".treinado")),
  );
  for (const key of pericias) {
    const labelKey = CONFIG.T20?.pericias?.[key]?.label || key;
    itemData.effects.push({
      name: game.i18n.localize(labelKey),
      img: itemData.img,
      disabled: false,
      transfer: true,
      changes: [
        {
          key: `system.pericias.${key}.treinado`,
          value: true,
          type: "override",
          priority: 20,
        },
      ],
      flags: {
        tormenta20: { autoTrainedPericia: true },
      },
    });
  }
}

async function promptSkillTrainingSelection(actor, powerName) {
  const pericias = actor.system?.pericias || {};
  const entries = Object.entries(pericias)
    .map(([key, sk]) => ({
      key,
      label: sk?.label || game.i18n.localize(CONFIG.T20?.pericias?.[key]?.label || key),
    }))
    .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));

  if (!entries.length) return null;

  const checkboxes = entries
    .map(
      (e) =>
        `<label style="display:flex;align-items:center;gap:6px;padding:2px 0;">
          <input type="checkbox" name="pericia" value="${e.key}" />
          <span>${foundry.utils.escapeHTML(e.label)}</span>
        </label>`,
    )
    .join("");

  const content = `<p>${foundry.utils.escapeHTML(powerName)}</p>
    <div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px 12px;max-height:320px;overflow:auto;">
      ${checkboxes}
    </div>`;

  const DialogV2 = foundry.applications.api.DialogV2;
  const result = await DialogV2.wait({
    window: { title: game.i18n.localize("PARAGON.Drop.SelectTrainedSkills") },
    content,
    buttons: [
      {
        action: "confirm",
        label: game.i18n.localize("PARAGON.Actions.Confirm"),
        default: true,
        callback: (event, button) => {
          const checked = [...button.form.querySelectorAll('input[name="pericia"]:checked')];
          return checked.map((el) => el.value);
        },
      },
      {
        action: "cancel",
        label: game.i18n.localize("PARAGON.Actions.Cancel"),
        callback: () => false,
      },
    ],
    rejectClose: false,
  });

  if (!Array.isArray(result)) return null;
  const valid = result.filter((k) => typeof k === "string" && Object.hasOwn(pericias, k)).slice(0, 2);
  return valid.length ? valid : null;
}

let nextPinnedTooltipZ = 10050;
const favoriteToggleQueues = new Map();

export class ParagonCharacterSheet extends HandlebarsApplicationMixin(ActorSheetV2) {
  #activeTab = "inventory";
  #activeSubtab = "summary";
  #inventoryFilter = "all";
  #inventorySort = "equipped";
  #inventoryView = "grid";
  #skillsFilter = "all";
  #skillsEditMode = false;
  #powersCategory = "all";
  #powersCollapsed = new Set();
  #spellsCircle = "all";
  #spellsPreparedOnly = false;
  #spellsFavoritesOnly = false;
  #activeBioNote = "bio";
  #effectsFilter = "all";
  #effectsCollapsed = { active: false, onuse: false, passive: true, inactive: true };
  #combatConditionsCollapsed = false;
  #focusTarget = null;
  #searchTerms = { skills: "", powers: "", spells: "", effects: "", conditions: "" };
  #windowedPosition = null;
  #resizeListener = null;
  #tooltipTimer = null;
  #tooltipLeaveTimer = null;
  #tooltipHoverCleanup = null;
  #hoverStatEl = null;
  #longPressTimer = null;
  #tooltipToken = 0;
  #tooltipTarget = null;
  #lockedTooltips = new Set();
  #itemPinController = null;
  #itemPinElements = new Map();
  #pendingItemPins = new Set();
  #nextItemPinId = 0;
  #closing = false;
  #lockedTooltipCleanups = new WeakMap();
  #pendingStatuses = new Set();
  #editorSaves = new Map();
  #pendingFieldSave = null;
  #bioDetailSavesInFlight = 0;
  #activePointers = new Set();
  #bioPointerActive = false;
  #bioReplayTimer = null;
  #bioPointerEndListener = null;
  #editorBaselines = new WeakMap();
  #closingEditors = new WeakSet();
  #flushingEditors = false;
  #deferredRender = false;
  #skippedReplace = false;
  #itemContextMenu = null;
  #resistanceDialog = null;
  #endSceneDialog = null;
  #effectRefreshTimer = null;
  #hookIds = [];
  #lastStagePv = null;
  #pendingHitFeedback = null;
  #bloodRandomSeed = Math.floor(Math.random() * 0x7fffffff) || 1;
  #wasUninjured = true;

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
      switchSubtab: ParagonCharacterSheet.#onSwitchSubtab,
      setInventoryFilter: ParagonCharacterSheet.#onSetInventoryFilter,
      toggleInventoryView: ParagonCharacterSheet.#onToggleInventoryView,
      pickPortrait: ParagonCharacterSheet.#onPickPortrait,
      pickFullBodyArt: ParagonCharacterSheet.#onPickFullBodyArt,
      resetFullBodyArt: ParagonCharacterSheet.#onResetFullBodyArt,
      rollAbility: ParagonCharacterSheet.#onRollAbility,
      inspectAbility: ParagonCharacterSheet.#onInspectAbility,
      rollSkill: ParagonCharacterSheet.#onRollSkill,
      inspectSkill: ParagonCharacterSheet.#onInspectSkill,
      rollItem: ParagonCharacterSheet.#onRollItem,
      toggleEquip: ParagonCharacterSheet.#onToggleEquip,
      unequipItem: ParagonCharacterSheet.#onUnequipItem,
      activateInventoryItem: ParagonCharacterSheet.#onActivateInventoryItem,
      editItem: ParagonCharacterSheet.#onEditItem,
      deleteItem: ParagonCharacterSheet.#onDeleteItem,
      createItem: ParagonCharacterSheet.#onCreateItem,
      openRace: ParagonCharacterSheet.#onOpenRace,
      openTraitSelector: ParagonCharacterSheet.#onOpenTraitSelector,
      openResistanceConfig: ParagonCharacterSheet.#onOpenResistanceConfig,
      openResourceConfig: ParagonCharacterSheet.#onOpenResourceConfig,
      clearHotbarSlot: ParagonCharacterSheet.#onClearHotbarSlot,
      adjustResource: ParagonCharacterSheet.#onAdjustResource,
      openRest: ParagonCharacterSheet.#onOpenRest,
      toggleEffect: ParagonCharacterSheet.#onToggleEffect,
      toggleEffectAutomatic: ParagonCharacterSheet.#onToggleEffectAutomatic,
      editEffect: ParagonCharacterSheet.#onEditEffect,
      deleteEffect: ParagonCharacterSheet.#onDeleteEffect,
      openEffectSource: ParagonCharacterSheet.#onOpenEffectSource,
      createEffect: ParagonCharacterSheet.#onCreateEffect,
      endSceneEffects: ParagonCharacterSheet.#onEndSceneEffects,
      setEffectsFilter: ParagonCharacterSheet.#onSetEffectsFilter,
      toggleEffectSection: ParagonCharacterSheet.#onToggleEffectSection,
      toggleCombatConditions: ParagonCharacterSheet.#onToggleCombatConditions,
      focusStageEntry: ParagonCharacterSheet.#onFocusStageEntry,
      openActiveEffectsTab: ParagonCharacterSheet.#onOpenActiveEffectsTab,
      toggleCondition: ParagonCharacterSheet.#onToggleCondition,
      setSkillsFilter: ParagonCharacterSheet.#onSetSkillsFilter,
      toggleSkillsEdit: ParagonCharacterSheet.#onToggleSkillsEdit,
      toggleSkillTraining: ParagonCharacterSheet.#onToggleSkillTraining,
      createOficio: ParagonCharacterSheet.#onCreateOficio,
      deleteCustomSkill: ParagonCharacterSheet.#onDeleteCustomSkill,
      setPowersCategory: ParagonCharacterSheet.#onSetPowersCategory,
      togglePowerGroup: ParagonCharacterSheet.#onTogglePowerGroup,
      createPower: ParagonCharacterSheet.#onCreatePower,
      setSpellsCircle: ParagonCharacterSheet.#onSetSpellsCircle,
      toggleSpellsPreparedFilter: ParagonCharacterSheet.#onToggleSpellsPreparedFilter,
      toggleSpellsFavoriteFilter: ParagonCharacterSheet.#onToggleSpellsFavoriteFilter,
      createSpell: ParagonCharacterSheet.#onCreateSpell,
      toggleSpellPrepared: ParagonCharacterSheet.#onToggleSpellPrepared,
      toggleSpellFavorite: ParagonCharacterSheet.#onToggleSpellFavorite,
      syncSpellDC: ParagonCharacterSheet.#onSyncSpellDC,
      selectBioNote: ParagonCharacterSheet.#onSelectBioNote,
    },
  };

  static PARTS = {
    sheet: {
      template: `modules/${MODULE_ID}/templates/paragon-sheet.hbs`,
      scrollable: [
        ".paragon-shell-grid",
        ".paragon-subtabs",
        ".paragon-col-hero",
        ".paragon-col-stage",
        ".paragon-bag-viewport",
        ".paragon-combat-layout",
        ".paragon-effects-layout",
        ".paragon-summary-layout",
        ".paragon-m3-layout",
        ".paragon-bio-layout",
        ".paragon-bio-master",
        ".paragon-bio-detail",
      ],
    },
  };

  get title() {
    return this.document?.name || "Paragon";
  }

  /** Preserve windowed bounds and prevent fullscreen from burying dialogs or covering sidebar tabs. */
  applyDisplayMode(mode) {
    if (!this.element) return;
    const prev = this.element.dataset.displayMode;
    if (mode === DISPLAY_MODES.FULLSCREEN && prev !== DISPLAY_MODES.FULLSCREEN) {
      this.#windowedPosition = { ...this.position };
    }
    this.element.dataset.displayMode = mode;
    if (mode === DISPLAY_MODES.FULLSCREEN) {
      this.element.style.zIndex = "95";
      this.updateFullscreenBounds();
    } else if (prev === DISPLAY_MODES.FULLSCREEN) {
      this.element.style.zIndex = "";
      this.element.style.removeProperty("--pg-fullscreen-right");
      if (this.#windowedPosition) {
        this.setPosition(this.#windowedPosition);
        this.#windowedPosition = null;
      }
      super.bringToFront();
    }
  }

  updateFullscreenBounds() {
    if (!this.element) return;
    const mode = this.element.dataset.displayMode;
    if (mode !== DISPLAY_MODES.FULLSCREEN) return;
    const sidebar = document.getElementById("sidebar");
    const rightOffset = sidebar ? Math.max(0, Math.round(window.innerWidth - sidebar.getBoundingClientRect().left)) : 0;
    this.element.style.setProperty("--pg-fullscreen-right", `${rightOffset}px`);
  }

  bringToFront() {
    const mode = game.settings.get(MODULE_ID, SETTINGS.DISPLAY_MODE) || DISPLAY_MODES.WINDOWED;
    if (mode === DISPLAY_MODES.FULLSCREEN) {
      if (this.element) this.element.style.zIndex = "95";
      return;
    }
    return super.bringToFront();
  }

  setPosition(position = {}) {
    const mode = game.settings.get(MODULE_ID, SETTINGS.DISPLAY_MODE) || DISPLAY_MODES.WINDOWED;
    if (mode === DISPLAY_MODES.FULLSCREEN && this.element?.dataset.displayMode === DISPLAY_MODES.FULLSCREEN) {
      return this.position;
    }
    return super.setPosition(position);
  }

  /** Pin an actively hovered Paragon tooltip via high-precedence KeyT keybinding without stealing Foundry's Target keybind. */
  static tryPinActiveTooltip() {
    const activeEl = document.activeElement;
    if (activeEl?.matches?.("input, textarea, select, [contenteditable]")) return false;
    for (const app of foundry.applications.instances.values()) {
      if (!(app instanceof ParagonCharacterSheet)) continue;
      if (app.#pinActiveTooltip({ focusClose: true })) return true;
    }
    return false;
  }

  #scheduleEffectTooltip(el, effectUuid) {
    this.#cancelItemTooltip();
    if (this.#itemContextMenu && ui.context === this.#itemContextMenu) return;
    if (document.getElementById("context-menu")) return;
    if (!effectUuid || !game.tooltip) return;

    const token = ++this.#tooltipToken;
    this.#tooltipTarget = el;
    const directions = foundry.helpers?.interaction?.TooltipManager?.TOOLTIP_DIRECTIONS ?? {
      UP: "UP",
      RIGHT: "RIGHT",
    };
    const isStageIcon = Boolean(el.closest(".paragon-stage-statuses"));
    const direction = isStageIcon ? directions.UP : directions.RIGHT;

    this.#tooltipTimer = setTimeout(async () => {
      this.#tooltipTimer = null;
      if (token !== this.#tooltipToken || !el.isConnected) return;
      const effect = await fromUuid(effectUuid);
      if (!effect || token !== this.#tooltipToken || !el.isConnected) return;
      const html = await buildEffectTooltipHTML(effect, this.document, { sheetId: this.id });
      if (token !== this.#tooltipToken || !el.isConnected) return;
      if (this.#itemContextMenu && ui.context === this.#itemContextMenu) return;
      if (document.getElementById("context-menu")) return;
      game.tooltip.activate(el, { html, direction, cssClass: "paragon-item-tooltip" });
    }, 180);
  }

  #scheduleEffectsRefresh() {
    if (this.#effectRefreshTimer) clearTimeout(this.#effectRefreshTimer);
    this.#effectRefreshTimer = setTimeout(() => {
      this.#effectRefreshTimer = null;
      if (!this.rendered) return;
      const active = document.activeElement;
      if (this.element?.contains(active) && active?.matches?.("input, textarea, select")) {
        active.addEventListener("blur", () => this.#scheduleEffectsRefresh(), { once: true });
        return;
      }
      this.render();
    }, 80);
  }

  async #resolveApplicableEffect(effectUuid) {
    if (!effectUuid) return null;
    const effect = await fromUuid(effectUuid);
    if (!effect?.parent) return null;
    const belongsToSheet = effect.parent.uuid === this.document.uuid
      || effect.parent.parent?.uuid === this.document.uuid;
    return belongsToSheet ? effect : null;
  }

  #applyFocusHighlight() {
    const focus = this.#focusTarget;
    if (!focus || !this.element) return;
    this.#focusTarget = null;

    let el = null;
    if (focus.type === "status" && focus.id) {
      el = this.element.querySelector(`.paragon-condition-pill[data-status-id="${CSS.escape(focus.id)}"]`);
    } else if (focus.type === "effect" && focus.uuid) {
      el = this.element.querySelector(`.paragon-effect-card[data-effect-uuid="${CSS.escape(focus.uuid)}"]`);
    }
    if (!el) return;
    const reducedMotion = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
    el.scrollIntoView({ block: "center", behavior: reducedMotion ? "auto" : "smooth" });
    if (!reducedMotion) {
      el.classList.remove("is-focus-pulse");
      void el.offsetWidth;
      el.classList.add("is-focus-pulse");
      el.addEventListener("animationend", () => el.classList.remove("is-focus-pulse"), { once: true });
    }
  }

  #cancelItemTooltip() {
    if (this.#tooltipTimer) {
      clearTimeout(this.#tooltipTimer);
      this.#tooltipTimer = null;
    }
    if (this.#tooltipLeaveTimer) {
      clearTimeout(this.#tooltipLeaveTimer);
      this.#tooltipLeaveTimer = null;
    }
    if (this.#tooltipHoverCleanup) {
      this.#tooltipHoverCleanup();
      this.#tooltipHoverCleanup = null;
    }
    if (this.#hoverStatEl) {
      const popId = this.#hoverStatEl.id;
      if (popId && this.#tooltipTarget?.getAttribute("aria-describedby") === popId) {
        this.#tooltipTarget.removeAttribute("aria-describedby");
      }
      this.#hoverStatEl.remove();
      this.#hoverStatEl = null;
    }
    if (this.#longPressTimer) {
      clearTimeout(this.#longPressTimer);
      this.#longPressTimer = null;
    }
    this.#tooltipToken++;
    if (this.#tooltipTarget) {
      if (game.tooltip?.element === this.#tooltipTarget) {
        const tipEl = game.tooltip.tooltip;
        game.tooltip.deactivate();
        // Hide immediately so Foundry's 500ms fade-out never flashes unstyled markup when opening a context menu
        if (tipEl && !tipEl.classList.contains("active")) {
          tipEl.style.transition = "none";
          void tipEl.offsetHeight;
          tipEl.style.removeProperty("transition");
        }
      }
      this.#tooltipTarget = null;
    }
  }

  #clampLockedTooltip(lockedEl) {
    if (!lockedEl?.isConnected) return;
    const rect = lockedEl.getBoundingClientRect();
    const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
    const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
    const nextLeft = Math.min(maxLeft, Math.max(8, rect.left));
    const nextTop = Math.min(maxTop, Math.max(8, rect.top));
    if (Math.abs(nextLeft - rect.left) > 0.5 || Math.abs(nextTop - rect.top) > 0.5) {
      lockedEl.style.left = `${Math.round(nextLeft)}px`;
      lockedEl.style.top = `${Math.round(nextTop)}px`;
      lockedEl.style.right = "auto";
      lockedEl.style.bottom = "auto";
      lockedEl.style.transform = "none";
    }
  }

  #enhanceLockedTooltip(lockedEl, { focusClose = false, priorFocus = null, priorFocusSelector = null, onDismiss = null } = {}) {
    if (!lockedEl?.isConnected || lockedEl.dataset.paragonPinned === "1") return;
    lockedEl.dataset.paragonPinned = "1";
    lockedEl.classList.add("is-paragon-pinned");

    const bringToFront = () => {
      const current = Number(window.getComputedStyle(lockedEl).zIndex) || 0;
      if (current >= nextPinnedTooltipZ) nextPinnedTooltipZ = current;
      lockedEl.style.zIndex = String(++nextPinnedTooltipZ);
    };
    bringToFront();

    let activeDragCleanup = null;
    const stopDrag = () => {
      if (typeof activeDragCleanup === "function") {
        activeDragCleanup();
        activeDragCleanup = null;
      }
    };

    lockedEl._paragonReturnFocus = { priorFocus, priorFocusSelector };

    const dismiss = () => {
      const hadFocus = lockedEl.contains(document.activeElement);
      stopDrag();
      this.#lockedTooltips.delete(lockedEl);
      onDismiss?.();
      if (lockedEl.isConnected) lockedEl.remove();
      if (hadFocus) {
        const isVisible = (el) => Boolean(el?.isConnected && el.offsetParent !== null);
        const findVisible = (selector) => (this.element
          ? [...this.element.querySelectorAll(selector)].find(isVisible) ?? null
          : null);
        const ret = lockedEl._paragonReturnFocus ?? {};
        const target = isVisible(ret.priorFocus)
          ? ret.priorFocus
          : ret.priorFocusSelector
            ? findVisible(ret.priorFocusSelector)
            : null;
        const fallback = !target && lockedEl.dataset.paragonStatPin
          ? findVisible(`[data-paragon-tooltip='stat'][data-stat-key='${CSS.escape(lockedEl.dataset.paragonStatPin)}']`)
          : !target && lockedEl.dataset.paragonItemPin
            ? findVisible(`[data-paragon-tooltip='item'][data-item-id='${CSS.escape(lockedEl.dataset.paragonItemPin)}']`)
            : null;
        const skillFallback = !target && !fallback && String(lockedEl.dataset.paragonStatPin || "").startsWith("skill:")
          ? (
            findVisible("[data-paragon-search='skills']")
            || findVisible("#paragon-oficio-input")
            || findVisible("[data-action='createOficio']")
            || findVisible(".paragon-tab.is-active")
          )
          : null;
        const focusEl = target || fallback || skillFallback;
        if (focusEl && typeof focusEl.focus === "function") {
          focusEl.focus({ preventScroll: true });
        }
      }
    };

    this.#lockedTooltipCleanups.set(lockedEl, stopDrag);

    let closeBtn = null;
    const headEl = lockedEl.querySelector(".pg-tt-head");
    if (headEl) {
      headEl.addEventListener("dragstart", (ev) => ev.preventDefault());
      closeBtn = headEl.querySelector(".pg-tt-close");
      if (!closeBtn) {
        const closeLabel = game.i18n.localize("PARAGON.Tooltip.ClosePinned");
        closeBtn = document.createElement("button");
        closeBtn.type = "button";
        closeBtn.className = "pg-tt-close";
        closeBtn.title = closeLabel;
        closeBtn.setAttribute("aria-label", closeLabel);
        closeBtn.innerHTML = '<i class="fa-solid fa-xmark" aria-hidden="true"></i>';
        closeBtn.addEventListener("pointerdown", (ev) => ev.stopPropagation());
        closeBtn.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          dismiss();
        });
        headEl.appendChild(closeBtn);
      }

      headEl.addEventListener("pointerdown", (ev) => {
        if (ev.button !== 0) return;
        if (ev.target.closest?.(".pg-tt-close, a, button, input, select")) return;
        ev.preventDefault();
        bringToFront();
        stopDrag();

        const rect = lockedEl.getBoundingClientRect();
        const offsetX = ev.clientX - rect.left;
        const offsetY = ev.clientY - rect.top;
        const dragPointerId = ev.pointerId;

        lockedEl.style.left = `${rect.left}px`;
        lockedEl.style.top = `${rect.top}px`;
        lockedEl.style.right = "auto";
        lockedEl.style.bottom = "auto";
        lockedEl.style.transform = "none";
        lockedEl.classList.add("is-dragging");

        const onMove = (moveEv) => {
          if (moveEv.pointerId !== dragPointerId) return;
          if (!lockedEl.isConnected) {
            stopDrag();
            return;
          }
          const liveRect = lockedEl.getBoundingClientRect();
          const maxLeft = Math.max(8, window.innerWidth - liveRect.width - 8);
          const maxTop = Math.max(8, window.innerHeight - liveRect.height - 8);
          const nextLeft = Math.min(maxLeft, Math.max(8, moveEv.clientX - offsetX));
          const nextTop = Math.min(maxTop, Math.max(8, moveEv.clientY - offsetY));
          lockedEl.style.left = `${Math.round(nextLeft)}px`;
          lockedEl.style.top = `${Math.round(nextTop)}px`;
        };

        const onEnd = (endEv) => {
          if (endEv.pointerId !== dragPointerId) return;
          stopDrag();
        };

        activeDragCleanup = () => {
          lockedEl.classList.remove("is-dragging");
          window.removeEventListener("pointermove", onMove, true);
          window.removeEventListener("pointerup", onEnd, true);
          window.removeEventListener("pointercancel", onEnd, true);
          window.removeEventListener("blur", stopDrag);
        };

        window.addEventListener("pointermove", onMove, true);
        window.addEventListener("pointerup", onEnd, true);
        window.addEventListener("pointercancel", onEnd, true);
        window.addEventListener("blur", stopDrag);
      });
    }

    lockedEl.addEventListener("keydown", (ev) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      dismiss();
    });
    lockedEl.addEventListener("pointerdown", () => bringToFront());
    this.#clampLockedTooltip(lockedEl);
    if (focusClose && closeBtn) {
      closeBtn.focus({ preventScroll: true });
    }
  }

  #trackLockedTooltip(lockedEl, options) {
    for (const existing of this.#lockedTooltips) {
      if (!existing.isConnected) {
        this.#lockedTooltipCleanups.get(existing)?.();
        this.#lockedTooltips.delete(existing);
      }
    }
    if (lockedEl?.isConnected) {
      this.#lockedTooltips.add(lockedEl);
      this.#enhanceLockedTooltip(lockedEl, options);
    }
  }

  #focusExistingStatPin(statKey, { focusClose = false, priorFocus = null, priorFocusSelector = null } = {}) {
    if (!statKey) return false;
    const actorUuid = this.document.uuid;
    const existingPin = [...this.#lockedTooltips].find(
      (el) => el.isConnected && el.dataset.paragonStatPin === statKey && el.dataset.actorUuid === actorUuid,
    );
    if (!existingPin) return false;
    if (priorFocus || priorFocusSelector) {
      existingPin._paragonReturnFocus = { priorFocus, priorFocusSelector };
    }
    this.#cancelItemTooltip();
    this.#refreshSingleStatPin(existingPin);
    existingPin.style.zIndex = String(++nextPinnedTooltipZ);
    if (focusClose) existingPin.querySelector(".pg-tt-close")?.focus({ preventScroll: true });
    return true;
  }

  #getItemPinController() {
    if (this.#itemPinController) return this.#itemPinController;
    this.#itemPinController = createLiveItemPinController({
      resolveDocument: (pin) => {
        // Never gate on `this.rendered` because Foundry v14 sets it false during ordinary rerenders
        if (this.#closing || !this.document) return null;
        if (pin.boundTo === "token" && this.document.token?.uuid !== pin.tokenUuid) return null;
        const item = this.document.items?.get?.(pin.itemId) ?? null;
        if (!item) return null;
        return {
          actor: this.document,
          actorUuid: this.document.uuid,
          item,
          itemUuid: item.uuid,
        };
      },
      renderPinned: async ({ actor, item }) => buildItemTooltipHTML(item, {
        equipped: isItemEquipped(item),
        stackSpaces: computeStackSpaces(item),
        weaponStats: item.type === "arma" ? extractWeaponStats(item) : null,
        sheetId: this.id,
        mode: "pinned",
        actor,
      }),
      onCommit: (pinId, html) => {
        const pinnedEl = this.#itemPinElements.get(pinId);
        if (!pinnedEl?.isConnected) return;
        const rawHtml = String(html ?? "").trim();
        const safeHtml = typeof foundry?.utils?.cleanHTML === "function"
          ? foundry.utils.cleanHTML(rawHtml)
          : rawHtml;
        const tmp = document.createElement("div");
        tmp.innerHTML = safeHtml;
        const nextCard = tmp.querySelector(".pg-tt-card");
        const curCard = pinnedEl.querySelector(".pg-tt-card");
        if (!nextCard || !curCard) return;

        const prevBody = curCard.querySelector(".pg-tt-item-body");
        const prevScrollTop = prevBody?.scrollTop ?? 0;
        const focusWasInBody = Boolean(prevBody && prevBody.contains(document.activeElement));
        const prevHead = curCard.querySelector(".pg-tt-head");
        const closeBtn = prevHead?.querySelector(".pg-tt-close") ?? null;

        const nextTitles = nextCard.querySelector(".pg-tt-titles");
        const curTitles = prevHead?.querySelector(".pg-tt-titles");
        if (nextTitles && curTitles) curTitles.replaceWith(nextTitles);

        const nextIcon = nextCard.querySelector(".pg-tt-icon");
        const curIcon = prevHead?.querySelector(".pg-tt-icon");
        if (nextIcon && curIcon && curIcon.getAttribute("src") !== nextIcon.getAttribute("src")) {
          curIcon.setAttribute("src", nextIcon.getAttribute("src") ?? "");
        }

        // Update scroller children in-place so the focusable container stays mounted and never drops keyboard focus
        const nextBody = nextCard.querySelector(".pg-tt-item-body");
        if (nextBody && prevBody) {
          prevBody.setAttribute("tabindex", "0");
          prevBody.replaceChildren(...nextBody.childNodes);
          prevBody.scrollTop = prevScrollTop;
          if (focusWasInBody && !prevBody.contains(document.activeElement)) {
            prevBody.focus({ preventScroll: true });
          }
        }

        // Remove hover-only overflow hint if present when promoted to pinned mode
        curCard.querySelector(".pg-tt-eff-overflow")?.remove();

        const nextFacts = nextCard.querySelector(".pg-tt-facts");
        const curFacts = curCard.querySelector(".pg-tt-facts");
        if (nextFacts && curFacts) curFacts.replaceWith(nextFacts);
        else if (nextFacts && !curFacts) curCard.appendChild(nextFacts);

        curCard.classList.add("is-pinned-mode");
        const titleText = nextCard.querySelector(".pg-tt-name")?.textContent?.trim();
        if (titleText) pinnedEl.setAttribute("aria-label", titleText);
        if (closeBtn && prevHead && !prevHead.contains(closeBtn)) {
          prevHead.appendChild(closeBtn);
        }
        this.#clampLockedTooltip(pinnedEl);
      },
      onClose: (pinId) => {
        const pinnedEl = this.#itemPinElements.get(pinId);
        this.#itemPinElements.delete(pinId);
        if (!pinnedEl) return;
        this.#lockedTooltipCleanups.get(pinnedEl)?.();
        this.#lockedTooltips.delete(pinnedEl);
        if (pinnedEl.isConnected) pinnedEl.remove();
      },
    });
    return this.#itemPinController;
  }

  #focusExistingItemPin(itemId, { focusClose = false, priorFocus = null, priorFocusSelector = null } = {}) {
    if (!itemId) return false;
    const actorUuid = this.document.uuid;
    const existingPin = [...this.#lockedTooltips].find(
      (el) => el.isConnected && el.dataset.paragonItemPin === itemId && el.dataset.actorUuid === actorUuid,
    );
    if (!existingPin) return false;
    const prev = existingPin._paragonReturnFocus ?? {};
    const safePriorFocus = priorFocus && !existingPin.contains(priorFocus) ? priorFocus : (prev.priorFocus ?? null);
    const safeSelector = priorFocusSelector || prev.priorFocusSelector || `[data-paragon-tooltip='item'][data-item-id='${CSS.escape(itemId)}']`;
    existingPin._paragonReturnFocus = { priorFocus: safePriorFocus, priorFocusSelector: safeSelector };
    this.#cancelItemTooltip();
    const pinId = existingPin.dataset.paragonItemPinId;
    if (pinId) this.#itemPinController?.refresh(pinId);
    existingPin.style.zIndex = String(++nextPinnedTooltipZ);
    if (focusClose) existingPin.querySelector(".pg-tt-close")?.focus({ preventScroll: true });
    return true;
  }

  async #openOrPinItemBreakdown(el, itemId, { focusClose = true } = {}) {
    if (!itemId || this.#closing) return false;
    const item = this.document.items?.get?.(itemId) ?? null;
    if (!item || !SUPPORTED_BREAKDOWN_ITEM_TYPES.includes(item.type)) return false;

    const priorFocus = el instanceof HTMLElement ? el : null;
    const priorFocusSelector = `[data-paragon-tooltip='item'][data-item-id='${CSS.escape(itemId)}']`;
    if (this.#focusExistingItemPin(itemId, { focusClose, priorFocus, priorFocusSelector })) return true;
    if (this.#pendingItemPins.has(itemId)) return true;

    this.#pendingItemPins.add(itemId);
    try {
      const rawHtml = await buildItemTooltipHTML(item, {
        equipped: isItemEquipped(item),
        stackSpaces: computeStackSpaces(item),
        weaponStats: item.type === "arma" ? extractWeaponStats(item) : null,
        sheetId: this.id,
        mode: "pinned",
        actor: this.document,
      });
      if (this.#closing || !this.document.items?.get?.(itemId)) return false;
      const shouldFocusClose = focusClose && (!el || document.activeElement === el);
      if (this.#focusExistingItemPin(itemId, {
        focusClose: shouldFocusClose,
        priorFocus: shouldFocusClose ? priorFocus : null,
        priorFocusSelector,
      })) return true;

      const safeHtml = typeof foundry?.utils?.cleanHTML === "function"
        ? foundry.utils.cleanHTML(String(rawHtml ?? "").trim())
        : String(rawHtml ?? "").trim();
      const tmp = document.createElement("div");
      tmp.innerHTML = safeHtml;
      const cardEl = tmp.querySelector(".pg-tt-card");
      if (!cardEl) return false;

      const livePinId = `item-pin-${this.id}-${++this.#nextItemPinId}`;
      const pinnedEl = document.createElement("aside");
      pinnedEl.className = "paragon-pinned-tooltip paragon-item-tooltip is-paragon-pinned";
      pinnedEl.setAttribute("role", "dialog");
      pinnedEl.dataset.paragonItemPin = itemId;
      pinnedEl.dataset.paragonItemPinId = livePinId;
      pinnedEl.dataset.actorUuid = this.document.uuid;
      const titleText = cardEl.querySelector(".pg-tt-name")?.textContent?.trim();
      if (titleText) pinnedEl.setAttribute("aria-label", titleText);

      const anchorRect = el?.getBoundingClientRect?.() ?? { left: 24, right: 24, top: 24 };
      const pinWidth = 392;
      const openLeft = anchorRect.right + pinWidth + 16 > window.innerWidth;
      const left = openLeft ? Math.max(8, anchorRect.left - pinWidth - 10) : Math.min(window.innerWidth - pinWidth - 8, anchorRect.right + 10);
      const top = Math.max(8, Math.min(window.innerHeight - 360, anchorRect.top));
      pinnedEl.style.setProperty("--pg-pinned-width", `${pinWidth}px`);
      pinnedEl.style.left = `${Math.round(left)}px`;
      pinnedEl.style.top = `${Math.round(top)}px`;
      cardEl.querySelector(".pg-tt-item-body")?.setAttribute("tabindex", "0");
      pinnedEl.appendChild(cardEl);
      document.body.appendChild(pinnedEl);

      const controller = this.#getItemPinController();
      const isToken = Boolean(this.document.isToken && this.document.token?.uuid);
      const baseActorUuid = isToken ? (game.actors?.get?.(this.document.id)?.uuid ?? null) : null;
      controller.register({
        pinId: livePinId,
        boundTo: isToken ? "token" : "actor",
        tokenUuid: isToken ? this.document.token.uuid : null,
        actorUuid: this.document.uuid,
        baseActorUuid,
        itemId: item.id,
        itemUuid: item.uuid,
      });
      this.#itemPinElements.set(livePinId, pinnedEl);

      this.#cancelItemTooltip();
      this.#trackLockedTooltip(pinnedEl, {
        focusClose: shouldFocusClose,
        priorFocus: shouldFocusClose ? priorFocus : null,
        priorFocusSelector,
        onDismiss: () => {
          this.#itemPinElements.delete(livePinId);
          controller.dismiss(livePinId, "user_dismissed");
        },
      });
      // Immediately reconcile against current actor/item state in case a mutation occurred during enrichment
      controller.refresh(livePinId);
      return true;
    } finally {
      this.#pendingItemPins.delete(itemId);
    }
  }

  #pinActiveTooltip({ focusClose = false } = {}) {
    if (!this.rendered || !this.#tooltipTarget) return false;
    let tipEl = null;
    if (this.#hoverStatEl?.isConnected) {
      tipEl = this.#hoverStatEl;
    } else if (game.tooltip?.element === this.#tooltipTarget) {
      const coreTip = game.tooltip?.tooltip;
      if (coreTip?.classList.contains("paragon-item-tooltip") && coreTip.classList.contains("active")) {
        tipEl = coreTip;
      }
    }
    if (!tipEl) return false;
    const cardSource = tipEl.querySelector(".pg-tt-card");
    if (!cardSource) return false;

    const statKey = cardSource.dataset.statKey || "";
    const actorUuid = cardSource.dataset.actorUuid || "";
    const itemId = cardSource.dataset.itemId || "";
    const liveItem = itemId ? this.document.items?.get?.(itemId) ?? null : null;
    const isLiveBreakdownItem = Boolean(liveItem && SUPPORTED_BREAKDOWN_ITEM_TYPES.includes(liveItem.type));

    const priorFocus = statKey && this.#tooltipTarget instanceof HTMLElement
      ? this.#tooltipTarget
      : document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const statOrigin = this.#tooltipTarget?.dataset?.statOrigin || "";
    const priorFocusSelector = statKey
      ? `[data-paragon-tooltip='stat'][data-stat-key='${CSS.escape(statKey)}']${statOrigin ? `[data-stat-origin='${CSS.escape(statOrigin)}']` : ""}`
      : isLiveBreakdownItem
        ? `[data-paragon-tooltip='item'][data-item-id='${CSS.escape(itemId)}']`
        : null;

    if (statKey && this.#focusExistingStatPin(statKey, { focusClose, priorFocus, priorFocusSelector })) return true;
    if (isLiveBreakdownItem && this.#focusExistingItemPin(itemId, { focusClose, priorFocus, priorFocusSelector })) return true;

    const rect = tipEl.getBoundingClientRect();
    const pinnedEl = document.createElement("aside");
    pinnedEl.className = "paragon-pinned-tooltip paragon-item-tooltip is-paragon-pinned";
    pinnedEl.setAttribute("role", "dialog");
    if (statKey && actorUuid) {
      pinnedEl.dataset.paragonStatPin = statKey;
      pinnedEl.dataset.actorUuid = actorUuid;
    }

    let onDismiss = null;
    let livePinId = null;
    if (isLiveBreakdownItem) {
      livePinId = `item-pin-${this.id}-${++this.#nextItemPinId}`;
      pinnedEl.dataset.paragonItemPin = itemId;
      pinnedEl.dataset.paragonItemPinId = livePinId;
      pinnedEl.dataset.actorUuid = this.document.uuid;
      const controller = this.#getItemPinController();
      const isToken = Boolean(this.document.isToken && this.document.token?.uuid);
      const baseActorUuid = isToken ? (game.actors?.get?.(this.document.id)?.uuid ?? null) : null;
      controller.register({
        pinId: livePinId,
        boundTo: isToken ? "token" : "actor",
        tokenUuid: isToken ? this.document.token.uuid : null,
        actorUuid: this.document.uuid,
        baseActorUuid,
        itemId: liveItem.id,
        itemUuid: liveItem.uuid,
      });
      this.#itemPinElements.set(livePinId, pinnedEl);
      onDismiss = () => {
        this.#itemPinElements.delete(livePinId);
        controller.dismiss(livePinId, "user_dismissed");
      };
    }

    const titleText = cardSource.querySelector(".pg-tt-name")?.textContent?.trim();
    if (titleText) pinnedEl.setAttribute("aria-label", titleText);
    pinnedEl.style.setProperty("--pg-pinned-width", `${Math.round(rect.width)}px`);
    pinnedEl.style.left = `${Math.round(rect.left)}px`;
    pinnedEl.style.top = `${Math.round(rect.top)}px`;
    const clonedCard = cardSource.cloneNode(true);
    clonedCard.querySelector(".pg-tt-bd-body")?.setAttribute("tabindex", "0");
    clonedCard.querySelector(".pg-tt-item-body")?.setAttribute("tabindex", "0");
    pinnedEl.appendChild(clonedCard);
    document.body.appendChild(pinnedEl);

    this.#cancelItemTooltip();
    this.#trackLockedTooltip(pinnedEl, { focusClose, priorFocus, priorFocusSelector, onDismiss });
    if (livePinId) {
      // Immediately render full mode="pinned" HTML (never staying on the 6-row hover slice)
      this.#itemPinController?.refresh(livePinId);
    }
    return true;
  }

  #scheduleStatTooltip(el, statKey, { immediate = false } = {}) {
    this.#cancelItemTooltip();
    if (this.#itemContextMenu && ui.context === this.#itemContextMenu) return;
    if (document.getElementById("context-menu")) return;
    if (!statKey) return;

    const token = ++this.#tooltipToken;
    this.#tooltipTarget = el;

    const activateNow = () => {
      this.#tooltipTimer = null;
      if (token !== this.#tooltipToken || !el.isConnected) return;
      const breakdown = resolveStatBreakdown(statKey, this.document);
      if (!breakdown) return;
      const html = buildStatBreakdownTooltipHTML(breakdown, {
        sheetId: this.id,
        actorUuid: this.document.uuid,
      });
      if (token !== this.#tooltipToken || !el.isConnected) return;
      const tmp = document.createElement("div");
      tmp.innerHTML = html.trim();
      const cardEl = tmp.querySelector(".pg-tt-card");
      if (!cardEl) return;

      // Render in Paragon's own hover popover (independent of Foundry TooltipManager's 500ms deactivation timer)
      // so WCAG 1.4.13 hoverable/scrollable/Escape-dismissible behavior works reliably at runtime.
      // ARIA role="tooltip" must not enter sequential Tab order (including Chrome 132+ scrollable focus);
      // set tabindex="-1" on the hover copy and restore tabindex="0" only on promoted pinned dialogs.
      cardEl.querySelectorAll("[tabindex]").forEach((node) => node.setAttribute("tabindex", "-1"));
      const popEl = document.createElement("aside");
      popEl.id = `paragon-stat-hover-${this.id}-${token}`;
      popEl.className = "paragon-stat-hover-popover paragon-item-tooltip is-paragon-hover";
      popEl.setAttribute("role", "tooltip");
      popEl.dataset.paragonStatHover = statKey;
      popEl.style.setProperty("--pg-pinned-width", "310px");
      // Always stack hover popovers above any pinned breakdown cards and Foundry's core tooltip layer
      popEl.style.zIndex = String(++nextPinnedTooltipZ);
      popEl.appendChild(cardEl);
      document.body.appendChild(popEl);
      el.setAttribute("aria-describedby", popEl.id);

      const anchorRect = el.getBoundingClientRect();
      const popRect = popEl.getBoundingClientRect();
      const popWidth = Math.max(260, popRect.width || 310);
      const popHeight = popRect.height || 260;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const pad = 8;
      let left;
      let top;
      if (anchorRect.right + 10 + popWidth <= vw - pad) {
        // Prefer right of trigger
        left = anchorRect.right + 10;
        top = Math.max(pad, Math.min(vh - popHeight - pad, anchorRect.top));
      } else if (anchorRect.left - pad - popWidth >= pad) {
        // Fallback left of trigger
        left = anchorRect.left - popWidth - pad;
        top = Math.max(pad, Math.min(vh - popHeight - pad, anchorRect.top));
      } else if (anchorRect.bottom + pad + popHeight <= vh - pad) {
        // Narrow viewport fallback: below trigger (never overlapping the roll button)
        left = Math.max(pad, Math.min(vw - popWidth - pad, anchorRect.left));
        top = anchorRect.bottom + pad;
      } else if (anchorRect.top - pad - popHeight >= pad) {
        // Narrow viewport fallback: above trigger
        left = Math.max(pad, Math.min(vw - popWidth - pad, anchorRect.left));
        top = anchorRect.top - popHeight - pad;
      } else {
        // Constrained viewport: pick vertical side with more available space and cap height strictly to available room
        // so the hover popover never overlaps the clickable trigger.
        left = Math.max(pad, Math.min(vw - popWidth - pad, anchorRect.left));
        const spaceBelow = Math.floor(vh - anchorRect.bottom - pad * 2);
        const spaceAbove = Math.floor(anchorRect.top - pad * 2);
        const bestSpace = Math.max(spaceBelow, spaceAbove);
        if (bestSpace < 48) {
          popEl.remove();
          el.removeAttribute("aria-describedby");
          return;
        }
        if (spaceBelow >= spaceAbove) {
          top = anchorRect.bottom + pad;
          popEl.style.maxHeight = `${spaceBelow}px`;
        } else {
          popEl.style.maxHeight = `${spaceAbove}px`;
          top = Math.max(pad, anchorRect.top - Math.min(popHeight, spaceAbove) - pad);
        }
      }
      popEl.style.left = `${Math.round(left)}px`;
      popEl.style.top = `${Math.round(top)}px`;
      this.#hoverStatEl = popEl;

      const onPopEnter = () => {
        if (this.#tooltipLeaveTimer) {
          clearTimeout(this.#tooltipLeaveTimer);
          this.#tooltipLeaveTimer = null;
        }
      };
      const onPopLeave = () => this.#scheduleStatTooltipDismiss(el);
      const onGlobalKeydown = (ev) => {
        if (this.#hoverStatEl !== popEl) return;
        const activeEl = document.activeElement;
        const isTyping = activeEl && (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA" || activeEl.tagName === "SELECT" || activeEl.isContentEditable);
        const isInPinnedDialog = Boolean(activeEl?.closest?.(".paragon-pinned-tooltip"));
        if (ev.key === "Escape") {
          this.#cancelItemTooltip();
          if (!isTyping && !isInPinnedDialog) {
            ev.preventDefault();
            ev.stopPropagation();
          }
          return;
        }
        const isNativeControlActivation = isNativeControlActivationEvent(ev)
          && Boolean(activeEl?.matches?.('button, a[href], summary, [role="button"], [tabindex="0"]'));
        const isFocusedStatTrigger = Boolean(activeEl?.closest?.('[data-paragon-tooltip="stat"]'));
        // Allow mouse-hover users (without focus on a stat trigger) to press the configured pin shortcut to pin the visible hover card
        if (!isTyping && !isNativeControlActivation && !isFocusedStatTrigger && activeEl !== el && this.#matchesPinKeybinding(ev)) {
          ev.preventDefault();
          ev.stopPropagation();
          this.#pinActiveTooltip({ focusClose: true });
        }
      };
      popEl.addEventListener("pointerenter", onPopEnter);
      popEl.addEventListener("pointerleave", onPopLeave);
      window.addEventListener("keydown", onGlobalKeydown, true);
      this.#tooltipHoverCleanup = () => {
        popEl.removeEventListener("pointerenter", onPopEnter);
        popEl.removeEventListener("pointerleave", onPopLeave);
        window.removeEventListener("keydown", onGlobalKeydown, true);
      };
    };

    if (immediate) {
      activateNow();
    } else {
      this.#tooltipTimer = setTimeout(activateNow, 140);
    }
  }

  #scheduleStatTooltipDismiss(el) {
    if (this.#tooltipLeaveTimer) clearTimeout(this.#tooltipLeaveTimer);
    this.#tooltipLeaveTimer = setTimeout(() => {
      this.#tooltipLeaveTimer = null;
      if (this.#tooltipTarget !== el) return;
      // Keep the popover open while either pointer or keyboard focus remains on the trigger or popover
      if (document.activeElement === el || el.matches(":hover") || this.#hoverStatEl?.matches(":hover")) return;
      this.#cancelItemTooltip();
    }, 180);
  }

  #openOrPinStatBreakdown(el, statKey, { focusClose = true, returnFocusEl = null, returnFocusSelector = "" } = {}) {
    if (!statKey) return;
    const priorFocus = returnFocusEl instanceof HTMLElement ? returnFocusEl : (el instanceof HTMLElement ? el : null);
    const statOrigin = el?.dataset?.statOrigin || "";
    const priorFocusSelector = returnFocusSelector
      || `[data-paragon-tooltip='stat'][data-stat-key='${CSS.escape(statKey)}']${statOrigin ? `[data-stat-origin='${CSS.escape(statOrigin)}']` : ""}`;
    if (this.#focusExistingStatPin(statKey, { focusClose, priorFocus, priorFocusSelector })) return;

    const actorUuid = this.document.uuid;
    const breakdown = resolveStatBreakdown(statKey, this.document);
    if (!breakdown) return;
    const html = buildStatBreakdownTooltipHTML(breakdown, { sheetId: this.id, actorUuid });
    const tmp = document.createElement("div");
    tmp.innerHTML = html.trim();
    const cardEl = tmp.querySelector(".pg-tt-card");
    if (!cardEl) return;

    const anchorRect = el.getBoundingClientRect();
    const pinnedEl = document.createElement("aside");
    pinnedEl.className = "paragon-pinned-tooltip paragon-item-tooltip is-paragon-pinned";
    pinnedEl.setAttribute("role", "dialog");
    pinnedEl.dataset.paragonStatPin = statKey;
    pinnedEl.dataset.actorUuid = actorUuid;
    pinnedEl.setAttribute("aria-label", breakdown.title);
    pinnedEl.style.setProperty("--pg-pinned-width", "310px");
    const openLeft = anchorRect.right + 324 > window.innerWidth;
    const left = openLeft ? Math.max(8, anchorRect.left - 318) : Math.min(window.innerWidth - 318, anchorRect.right + 10);
    const top = Math.max(8, Math.min(window.innerHeight - 260, anchorRect.top));
    pinnedEl.style.left = `${Math.round(left)}px`;
    pinnedEl.style.top = `${Math.round(top)}px`;
    pinnedEl.appendChild(cardEl);
    document.body.appendChild(pinnedEl);

    this.#cancelItemTooltip();
    this.#trackLockedTooltip(pinnedEl, { focusClose, priorFocus, priorFocusSelector });
  }

  #refreshSingleStatPin(pinnedEl, sharedOpts = undefined) {
    if (!pinnedEl?.isConnected) return;
    const statKey = pinnedEl.dataset.paragonStatPin;
    const actorUuid = pinnedEl.dataset.actorUuid;
    if (!statKey || actorUuid !== this.document.uuid) return;
    const breakdown = resolveStatBreakdown(statKey, this.document, sharedOpts);
    if (!breakdown) {
      const hadFocus = document.activeElement instanceof HTMLElement && pinnedEl.contains(document.activeElement);
      const closeBtn = pinnedEl.querySelector(".pg-tt-close");
      if (closeBtn) {
        closeBtn.click();
      } else {
        this.#lockedTooltipCleanups.get(pinnedEl)?.();
        this.#lockedTooltips.delete(pinnedEl);
        pinnedEl.remove();
      }
      if (hadFocus && this.element?.isConnected && String(statKey).startsWith("skill:")) {
        const candidates = [
          "[data-paragon-search='skills']",
          "#paragon-oficio-input",
          "[data-action='createOficio']",
          ".paragon-tab.is-active",
        ];
        for (const sel of candidates) {
          const el = this.element.querySelector(sel);
          if (el instanceof HTMLElement && el.offsetParent !== null) {
            el.focus({ preventScroll: true });
            if (document.activeElement === el) break;
          }
        }
      }
      return;
    }

    const html = buildStatBreakdownTooltipHTML(breakdown, { sheetId: this.id, actorUuid });
    const tmp = document.createElement("div");
    tmp.innerHTML = html.trim();
    const nextCard = tmp.querySelector(".pg-tt-card");
    const curCard = pinnedEl.querySelector(".pg-tt-card");
    if (!nextCard || !curCard) return;

    const prevBodyScroll = curCard.querySelector(".pg-tt-bd-body")?.scrollTop ?? 0;
    const prevHead = curCard.querySelector(".pg-tt-head");
    const closeBtn = prevHead?.querySelector(".pg-tt-close") ?? null;

    // Replace inner sections while preserving the draggable header & close button listeners
    const nextTotal = nextCard.querySelector(".pg-tt-bd-total");
    const curTotal = prevHead?.querySelector(".pg-tt-bd-total");
    if (nextTotal && curTotal) curTotal.replaceWith(nextTotal);

    const nextTitles = nextCard.querySelector(".pg-tt-titles");
    const curTitles = prevHead?.querySelector(".pg-tt-titles");
    if (nextTitles && curTitles) curTitles.replaceWith(nextTitles);

    const nextBody = nextCard.querySelector(".pg-tt-bd-body");
    const curBody = curCard.querySelector(".pg-tt-bd-body");
    if (nextBody && curBody) {
      // Update children in place so keyboard focus & scrollTop on `.pg-tt-bd-body` survive live refreshes
      curBody.replaceChildren(...nextBody.childNodes);
      curBody.scrollTop = prevBodyScroll;
    }

    if (closeBtn && prevHead && !prevHead.contains(closeBtn)) {
      prevHead.appendChild(closeBtn);
    }
    this.#clampLockedTooltip(pinnedEl);
  }

  #refreshLiveStatPins() {
    const actorPins = [];
    for (const pinnedEl of this.#lockedTooltips) {
      if (!pinnedEl.isConnected) continue;
      if (pinnedEl.dataset.paragonStatPin && pinnedEl.dataset.actorUuid === this.document.uuid) {
        actorPins.push(pinnedEl);
      }
    }
    if (!actorPins.length) return;
    let sharedRollData;
    try {
      sharedRollData = typeof this.document.getRollData === "function" ? this.document.getRollData() : undefined;
    } catch {
      sharedRollData = {};
    }
    const sharedOpts = {
      rollData: sharedRollData,
      effects: [...(this.document.appliedEffects ?? [])],
      _renderCache: {},
    };
    for (const pinnedEl of actorPins) {
      this.#refreshSingleStatPin(pinnedEl, sharedOpts);
    }
  }

  #matchesPinKeybinding(ev) {
    const KeyboardManager = foundry?.helpers?.interaction?.KeyboardManager;
    if (typeof KeyboardManager?._getMatchingActions === "function") {
      return matchesPinKeybinding(ev, { actionId: `${MODULE_ID}.pinTooltip`, KeyboardManager });
    }
    const bindings = game.keybindings?.get?.(MODULE_ID, "pinTooltip");
    return matchesPinKeybinding(ev, { bindings, KeyboardManager });
  }

  #scheduleItemTooltip(el, itemId) {
    this.#cancelItemTooltip();
    if (this.#itemContextMenu && ui.context === this.#itemContextMenu) return;
    if (document.getElementById("context-menu")) return;
    const item = this.document.items.get(itemId);
    if (!item || !game.tooltip) return;

    const token = ++this.#tooltipToken;
    this.#tooltipTarget = el;
    const isRightSide = Boolean(el.closest(".paragon-col-bag"))
      || el.getBoundingClientRect().right > window.innerWidth * 0.62;
    const directions = foundry.helpers?.interaction?.TooltipManager?.TOOLTIP_DIRECTIONS ?? {
      LEFT: "LEFT",
      RIGHT: "RIGHT",
    };
    const direction = isRightSide ? directions.LEFT : directions.RIGHT;

    this.#tooltipTimer = setTimeout(async () => {
      this.#tooltipTimer = null;
      if (token !== this.#tooltipToken || !el.isConnected) return;
      const html = await buildItemTooltipHTML(item, {
        equipped: isItemEquipped(item),
        stackSpaces: computeStackSpaces(item),
        weaponStats: item.type === "arma" ? extractWeaponStats(item) : null,
        action: el.dataset.tooltipAction || el.dataset.action || "",
        sheetId: this.id,
        mode: "hover",
        actor: this.document,
      });
      if (token !== this.#tooltipToken || !el.isConnected) return;
      game.tooltip.activate(el, {
        html,
        cssClass: "paragon-item-tooltip",
        direction,
      });
      // Apply overlay fade & pin hint when description, upgrades strip, or bounded item body genuinely overflows
      const tipEl = game.tooltip.tooltip;
      const bodyEl = tipEl?.querySelector(".pg-tt-item-body");
      const overflowEl = tipEl?.querySelector(".pg-tt-eff-overflow");
      const descEl = tipEl?.querySelector(".pg-tt-desc");
      const upgradesEl = tipEl?.querySelector(".pg-tt-upgrades");
      const cardEl = tipEl?.querySelector(".pg-tt-card");
      if (bodyEl && overflowEl && bodyEl.scrollHeight > bodyEl.clientHeight + 2) {
        overflowEl.hidden = false;
      }
      if (upgradesEl && upgradesEl.scrollHeight > upgradesEl.clientHeight + 2) {
        upgradesEl.classList.add("is-overflowing");
      }
      if (descEl && cardEl && descEl.scrollHeight > descEl.clientHeight + 2) {
        descEl.classList.add("is-overflowing");
        cardEl.classList.add("is-overflowing");
      }
    }, 140);
  }

  #hasOpenEditor() {
    if (!this.element) return false;
    if (this.#bioDetailSavesInFlight > 0) return true;
    for (const pm of this.element.querySelectorAll("prose-mirror[name]")) {
      if (pm.open || pm.hasAttribute("open") || pm.classList.contains("active")) return true;
    }
    for (const field of this.element.querySelectorAll(".paragon-bio-detail input[name], .paragon-bio-detail textarea[name]")) {
      if (field.disabled || field.dataset.paragonBaseline === undefined) continue;
      if (field.value !== field.dataset.paragonBaseline) return true;
    }
    return false;
  }

  #replayDeferredRenderIfReady() {
    if (!this.rendered || !this.#deferredRender || this.#flushingEditors || this.#bioPointerActive || this.#hasOpenEditor()) return;
    this.#deferredRender = false;
    this.render();
  }

  #scheduleDeferredRenderReplay(releasePointer = false) {
    if (this.#bioReplayTimer) clearTimeout(this.#bioReplayTimer);
    this.#bioReplayTimer = setTimeout(() => {
      this.#bioReplayTimer = null;
      if (releasePointer) this.#bioPointerActive = false;
      this.#replayDeferredRenderIfReady();
    }, 0);
  }

  _canRender(options) {
    if (this.#hasOpenEditor()) {
      this.#deferredRender = true;
      return false;
    }
    return super._canRender(options);
  }

  async #closeContextMenu() {
    if (this.#itemContextMenu && ui.context === this.#itemContextMenu) {
      await this.#itemContextMenu.close({ animate: false });
    }
  }

  _replaceHTML(result, content, options) {
    if (this.#hasOpenEditor()) {
      this.#deferredRender = true;
      this.#skippedReplace = true;
      return;
    }
    this.#skippedReplace = false;
    this.#cancelItemTooltip();
    void this.#closeContextMenu();
    return super._replaceHTML(result, content, options);
  }

  async close(options = {}) {
    if (options?.force) return super.close(options);
    return this.#runWithEditorFlush(async () => super.close(options), this);
  }

  async _onClose(options) {
    this.#cancelItemTooltip();
    await this.#closeContextMenu();
    this.#itemContextMenu = null;
    if (this.#resistanceDialog?.rendered) {
      await this.#resistanceDialog.close();
    }
    this.#resistanceDialog = null;
    if (this.#endSceneDialog?.rendered) {
      await this.#endSceneDialog.close();
    }
    this.#endSceneDialog = null;
    if (this.#effectRefreshTimer) {
      clearTimeout(this.#effectRefreshTimer);
      this.#effectRefreshTimer = null;
    }
    if (this.#bioReplayTimer) {
      clearTimeout(this.#bioReplayTimer);
      this.#bioReplayTimer = null;
    }
    this.#activePointers.clear();
    this.#bioPointerActive = false;
    if (this.#bioPointerEndListener) {
      window.removeEventListener("pointerup", this.#bioPointerEndListener, true);
      window.removeEventListener("pointercancel", this.#bioPointerEndListener, true);
      this.#bioPointerEndListener = null;
    }
    for (const [hookName, hookId] of this.#hookIds) {
      Hooks.off(hookName, hookId);
    }
    this.#hookIds = [];
    this.#closing = true;
    this.#lastStagePv = null;
    this.#pendingHitFeedback = null;
    this.#itemPinController?.closeAll("sheet_closed");
    this.#itemPinController = null;
    this.#itemPinElements.clear();
    this.#pendingItemPins.clear();
    for (const lockedEl of this.#lockedTooltips) {
      this.#lockedTooltipCleanups.get(lockedEl)?.();
      if (lockedEl.isConnected) lockedEl.remove();
    }
    this.#lockedTooltips.clear();
    if (this.#resizeListener) {
      window.removeEventListener("resize", this.#resizeListener);
      this.#resizeListener = null;
    }
    return super._onClose(options);
  }

  /** Save only the changed field, rejecting invalid numeric edits instead of coercing to 0. */
  async _onChangeForm(formConfig, event) {
    const SecretBlock = foundry.applications?.elements?.HTMLSecretBlockElement;
    if (SecretBlock && event?.target instanceof SecretBlock) {
      return this._onRevealSecret(event);
    }
    const target = event?.target;
    if (!target || !target.name || target.disabled) return;
    if (target.tagName === "PROSE-MIRROR") return;
    if (!this.isEditable) return;

    const isXpField = target.name === "system.attributes.nivel.xp.value";
    if (target.validity?.badInput) {
      target.reportValidity?.();
      if (isXpField) target.value = String(this.document.system?.attributes?.nivel?.xp?.value ?? 0);
      return;
    }

    let value;
    if (target.type === "checkbox") {
      value = target.checked;
    } else if (target.type === "number") {
      if (target.value.trim() === "") {
        if (isXpField) {
          target.reportValidity?.();
          target.value = String(this.document.system?.attributes?.nivel?.xp?.value ?? 0);
          return;
        }
        value = 0;
      } else {
        value = Number(target.value);
        if (!Number.isFinite(value) || (isXpField && !Number.isInteger(value))) {
          target.reportValidity?.();
          if (isXpField) target.value = String(this.document.system?.attributes?.nivel?.xp?.value ?? 0);
          return;
        }
        if (isXpField) {
          const { min } = getExperienceBounds(this.document);
          if (value < min) {
            value = min;
            target.value = String(min);
          }
        }
      }
    } else {
      value = target.value;
    }

    const isBioDetailField = Boolean(target.closest?.(".paragon-bio-detail"));
    const submittedText = String(value ?? "");
    if (isBioDetailField) this.#bioDetailSavesInFlight += 1;
    const runSave = (async () => {
      try {
        await this.document.update({ [target.name]: value });
        if (isBioDetailField) target.dataset.paragonBaseline = submittedText;
        return true;
      } catch (err) {
        ui.notifications?.error(err?.message || String(err));
        if (!this.#flushingEditors && !isBioDetailField) this.render();
        return false;
      } finally {
        if (isBioDetailField) this.#bioDetailSavesInFlight = Math.max(0, this.#bioDetailSavesInFlight - 1);
      }
    })();
    this.#pendingFieldSave = runSave;
    try {
      await runSave;
    } finally {
      if (this.#pendingFieldSave === runSave) this.#pendingFieldSave = null;
    }
    if (isBioDetailField) this.#replayDeferredRenderIfReady();
  }

  /** Guard full-form submissions BEFORE Foundry cleans null/decimal XP into 0/rounded integers. */
  _prepareSubmitData(event, form, formData, updateData) {
    const xpKey = "system.attributes.nivel.xp.value";
    const { min } = getExperienceBounds(this.document);
    const isInt = (v) => typeof v === "number" && Number.isFinite(v) && Number.isInteger(v);

    if (formData?.object && Object.hasOwn(formData.object, xpKey)) {
      const v = formData.object[xpKey];
      if (!isInt(v)) delete formData.object[xpKey];
      else if (v < min) formData.object[xpKey] = min;
    }
    if (updateData) {
      if (Object.hasOwn(updateData, xpKey)) {
        const v = updateData[xpKey];
        if (!isInt(v)) delete updateData[xpKey];
        else if (v < min) updateData[xpKey] = min;
      }
      const nestedXp = updateData.system?.attributes?.nivel?.xp;
      if (nestedXp && Object.hasOwn(nestedXp, "value")) {
        const v = nestedXp.value;
        if (!isInt(v)) delete nestedXp.value;
        else if (v < min) nestedXp.value = min;
      }
    }
    return super._prepareSubmitData(event, form, formData, updateData);
  }

  /** Shared T20 1.6.7 import routine for both single-item and folder drops. */
  async #importDroppedItems(items) {
    const actor = this.document;
    const unsupported = new Set(["base"]);
    const toCreate = [];

    for (const rawItem of items) {
      if (!rawItem) continue;
      const item = typeof rawItem.toObject === "function"
        ? rawItem
        : rawItem.uuid && typeof fromUuid === "function"
          ? await fromUuid(rawItem.uuid)
          : null;
      if (!item || typeof item.toObject !== "function" || unsupported.has(item.type)) continue;

      const itemData = item.pack && game.items?.fromCompendium
        ? game.items.fromCompendium(item, { clearFolder: true })
        : item.toObject();

      if (itemData.type === "classe") {
        if (!actor.getFlag("tormenta20", "lvlconfig")) {
          await actor.setFlag("tormenta20", "lvlconfig", { manual: false });
        }
        const existing = actor.itemTypes.classe?.find((c) => c.name === itemData.name);
        if (existing) {
          const priorLevel = Number(existing.system?.niveis) || 0;
          const totalLevel = Number(actor.system?.attributes?.nivel?.value) || 0;
          const nextLevel = Math.min(priorLevel + 1, 20 + priorLevel - totalLevel);
          await existing.update({ "system.niveis": nextLevel });
          continue;
        }
        if (!actor.itemTypes.classe?.length && !toCreate.some((i) => i.type === "classe")) {
          itemData.system = itemData.system ?? {};
          itemData.system.inicial = true;
        }
        toCreate.push(itemData);
      } else if (itemData.type === "race") {
        const existingRace = actor.itemTypes.race?.[0];
        if (existingRace) await existingRace.delete();
        toCreate.push(itemData);
      } else if (itemData.type === "consumivel") {
        const existing = actor.itemTypes.consumivel?.find((c) => c.name === itemData.name);
        if (existing) {
          const addQty = Number(itemData.system?.qtd) || 1;
          await existing.update({ "system.qtd": (Number(existing.system?.qtd) || 0) + addQty });
          continue;
        }
        toCreate.push(itemData);
      } else if (itemData.type === "magia") {
        const castAttr = actor.system?.attributes?.conjuracao;
        if (castAttr) {
          foundry.utils.setProperty(itemData, "system.resistencia.atributo", castAttr);
        }
        toCreate.push(itemData);
      } else if (itemData.type === "poder") {
        const tags = itemData.system?.automationtags ?? [];
        const t20cpHandlesSkillPicker = isT20CPFeatureActive("skill-picker")
          && getT20CPSetting("skill-picker", "skillPickerRule") === "on"
          && isT20CPSkillPickerPower(itemData);
        if (tags.includes("pericia") && !t20cpHandlesSkillPicker) {
          const selected = await promptSkillTrainingSelection(actor, itemData.name);
          if (!Array.isArray(selected) || !selected.length) continue;
          applyTrainedSkillsToPower(itemData, selected);
        }
        toCreate.push(itemData);
      } else {
        toCreate.push(itemData);
      }
    }

    if (!toCreate.length) return [];
    return actor.createEmbeddedDocuments("Item", toCreate);
  }

  async _onDropItem(event, item) {
    if (!this.isEditable || !item) return null;
    // Backpack is sorted by equipped/alphabetical; ignore same-actor sort drops
    if (item.parent?.uuid === this.document.uuid) return null;
    return this.#importDroppedItems([item]);
  }

  async _onDropFolder(event, folder) {
    if (!this.isEditable || !folder || folder.type !== "Item") return null;
    let items = folder.contents ?? [];
    if (folder.pack) {
      const pack = game.packs?.get(folder.pack);
      if (pack) items = await pack.getDocuments({ folder: folder.id });
    }
    return this.#importDroppedItems(items);
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const actor = this.document;
    const system = actor.system ?? {};
    const displayMode = game.settings.get(MODULE_ID, SETTINGS.DISPLAY_MODE) || DISPLAY_MODES.WINDOWED;
    const customArt = actor.getFlag(MODULE_ID, "fullBodyArt") || "";
    const slotMode = usesEquipmentSlots();

    const manualResources = Boolean(actor.getFlag("tormenta20", "lvlconfig")?.manual);
    const pv = system.attributes?.pv ?? { value: 0, max: 0, temp: 0 };
    const pm = system.attributes?.pm ?? { value: 0, max: 0, temp: 0 };
    const defesa = system.attributes?.defesa ?? { value: 10, atributo: "des", outros: 0 };

    const walkRaw = system.attributes?.movement?.walk;
    const movementWalk = typeof walkRaw === "object" && walkRaw !== null ? walkRaw.value ?? 9 : walkRaw ?? 9;
    const movementUnit = system.attributes?.movement?.unit || "m";

    const hasSpells = (actor.itemTypes.magia?.length ?? 0) > 0;
    const castAttrKey = system.attributes?.conjuracao;

    let safeRollData;
    try {
      safeRollData = typeof actor.getRollData === "function" ? actor.getRollData() : undefined;
    } catch {
      safeRollData = {};
    }
    const breakdownOpts = {
      rollData: safeRollData,
      effects: [...(actor.appliedEffects ?? [])],
      _renderCache: {},
    };
    const defenseBd = buildDefenseBreakdown(actor, breakdownOpts);
    const spellDCBd = buildSpellDCBreakdown(actor, breakdownOpts);
    const spellDC = hasSpells ? spellDCBd.total : null;

    const outrosDelta = defenseBd.meta.outrosDerived - defenseBd.meta.outrosSource;
    const outrosTitle = defenseBd.meta.outrosHasEffectDelta
      ? game.i18n.format("PARAGON.Breakdown.ManualOtherHasEffect", {
        source: defenseBd.meta.outrosSource,
        delta: formatSigned(outrosDelta),
      })
      : game.i18n.localize("PARAGON.Header.Other");

    const defenseSummary = {
      total: defenseBd.total,
      state: defenseBd.state,
      stateLabel: defenseBd.stateLabel,
      outrosSource: defenseBd.meta.outrosSource,
      outrosHasEffectDelta: defenseBd.meta.outrosHasEffectDelta,
      outrosTitle,
      atributoSource: defenseBd.meta.atributoSource,
      ariaLabel: `${game.i18n.localize("PARAGON.Header.Defense")}: ${defenseBd.total}${defenseBd.state !== "neutral" ? ` (${defenseBd.stateLabel})` : ""} — ${game.i18n.format("PARAGON.Breakdown.InspectHint", { stat: game.i18n.localize("PARAGON.Header.Defense") })}`,
    };

    const spellDCSummary = {
      total: spellDCBd.total,
      state: spellDCBd.state,
      stateLabel: spellDCBd.stateLabel,
      ariaLabel: `${game.i18n.localize("PARAGON.Header.SpellDC")}: ${spellDCBd.total}${spellDCBd.state !== "neutral" ? ` (${spellDCBd.stateLabel})` : ""} — ${game.i18n.format("PARAGON.Breakdown.InspectHint", { stat: game.i18n.localize("PARAGON.Header.SpellDC") })}`,
    };

    const carryWeightEnabled = Boolean(getT20Setting("carryWeight", true));
    const cargaRaw = system.attributes?.carga ?? { value: 0, limit: 0, max: 0, pct: 0, encumbered: false };
    const carga = {
      enabled: carryWeightEnabled && Number(cargaRaw.max) > 0,
      value: roundSpaces(cargaRaw.value),
      limit: roundSpaces(cargaRaw.limit),
      max: roundSpaces(cargaRaw.max),
      pct: Math.max(0, Math.min(100, Number(cargaRaw.pct) || clampPct(cargaRaw.value, cargaRaw.max))),
      encumbered: Boolean(cargaRaw.encumbered),
    };

    const dinheiro = {
      tl: Number(system.dinheiro?.tl) || 0,
      to: Number(system.dinheiro?.to) || 0,
      tp: Number(system.dinheiro?.tp) || 0,
      tc: Number(system.dinheiro?.tc) || 0,
    };
    const showPlatinum = Boolean(actor.getFlag("tormenta20", "sheet.mostrarPlatina")) || dinheiro.tl > 0;

    const abilities = ABILITY_KEYS.map((key) => {
      const atr = system.atributos?.[key] ?? { value: 0, base: 0 };
      const bd = buildAbilityBreakdown(actor, key, breakdownOpts);
      const full = game.i18n.localize(ABILITY_LABELS[key].full);
      const value = bd?.total ?? (atr.value ?? 0);
      const signed = bd?.totalText ?? formatSigned(value);
      const state = bd?.state ?? "neutral";
      const stateLabel = bd?.stateLabel ?? "";
      return {
        key,
        abbr: ABILITY_LABELS[key].abbr,
        full,
        value,
        signed,
        base: atr.base ?? 0,
        baseSource: bd?.meta?.baseSource ?? (atr.base ?? 0),
        state,
        stateLabel,
        inspectLabel: game.i18n.format("PARAGON.Breakdown.InspectHint", { stat: full }),
        ariaLabel: (() => {
          const pinKey = formatPinKeybindingLabel({
            bindings: game.keybindings?.get?.(MODULE_ID, "pinTooltip"),
            excludeNativeActivation: true,
          });
          const hint = pinKey
            ? game.i18n.format("PARAGON.Breakdown.AbilityInspectHint", { stat: full, key: pinKey })
            : game.i18n.format("PARAGON.Breakdown.AbilityInspectHintUnbound", { stat: full });
          return `${full}: ${signed}${state !== "neutral" ? ` (${stateLabel})` : ""} — ${hint}`;
        })(),
      };
    });

    const pinKeyForRoll = formatPinKeybindingLabel({
      bindings: game.keybindings?.get?.(MODULE_ID, "pinTooltip"),
      excludeNativeActivation: true,
    });

    const buildRollInspectAriaLabel = (statName, signedVal, state, stateLabel) => {
      const hint = pinKeyForRoll
        ? game.i18n.format("PARAGON.Breakdown.AbilityInspectHint", { stat: statName, key: pinKeyForRoll })
        : game.i18n.format("PARAGON.Breakdown.AbilityInspectHintUnbound", { stat: statName });
      return `${statName}: ${signedVal}${state !== "neutral" ? ` (${stateLabel})` : ""} — ${hint}`;
    };

    const mapSkill = (key) => {
      const sk = system.pericias?.[key];
      if (!sk) return null;
      const label = sk.label || key.toUpperCase();
      const signed = formatSigned(sk.value ?? 0);
      const bd = buildSkillBreakdown(actor, key, breakdownOpts);
      const state = bd?.state ?? "neutral";
      const stateLabel = bd?.stateLabel ?? "";
      return {
        key,
        label,
        value: sk.value ?? 0,
        signed,
        trained: Boolean(sk.treinado),
        state,
        stateLabel,
        ariaLabel: buildRollInspectAriaLabel(label, signed, state, stateLabel),
        inspectLabel: game.i18n.format("PARAGON.Breakdown.InspectHint", { stat: label }),
      };
    };

    const saveSkills = SAVE_SKILL_KEYS.map(mapSkill).filter(Boolean);

    const weapons = (actor.itemTypes.arma ?? [])
      .filter((item) => isItemEquipped(item))
      .map((item) => {
        const stats = extractWeaponStats(item);
        return {
          id: item.id,
          name: item.name,
          img: item.img,
          equipped: true,
          qty: item.system?.qtd ?? 1,
          ...stats,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));

    // Paper Doll decoding (respects limiteEmpunhado & limiteVestido, normalized to whole slots)
    const rawHandLimit = Math.floor(Number(system.equipamentos?.limiteEmpunhado));
    const handLimit = Number.isFinite(rawHandLimit) && rawHandLimit >= 1 ? rawHandLimit : 2;
    const rawWornLimit = Math.floor(Number(system.equipamentos?.limiteVestido));
    const wornLimit = Number.isFinite(rawWornLimit) && rawWornLimit >= 1 ? rawWornLimit : DEFAULT_WORN_LIMIT;
    let handItems = Array(handLimit).fill(null);
    let twoHandedOccupied = false;
    let equippedArmor = null;
    let wornGear = [];

    let armorBodyIndex = null;

    if (slotMode) {
      const allEquippable = actor.items.filter((i) => ["arma", "equipamento"].includes(i.type));
      const twoHandItem = handLimit >= 2
        ? allEquippable.find((i) => i.system?.equipado2?.slot === 12.1) || null
        : null;
      if (twoHandItem) {
        handItems[0] = twoHandItem;
        handItems[1] = twoHandItem;
        twoHandedOccupied = true;
        for (let h = 3; h <= handLimit; h++) {
          handItems[h - 1] = allEquippable.find((i) => i.system?.equipado2?.slot === h + 0.1) || null;
        }
      } else {
        for (let h = 1; h <= handLimit; h++) {
          handItems[h - 1] = allEquippable.find((i) => i.system?.equipado2?.slot === h + 0.1) || null;
        }
      }
      const bodyItems = allEquippable
        .filter((i) => {
          const s = Number(i.system?.equipado2?.slot) || 0;
          return s > 0 && Math.round((s % 1) * 10) === 2;
        })
        .sort((a, b) => (a.system.equipado2.slot ?? 0) - (b.system.equipado2.slot ?? 0));
      equippedArmor = bodyItems.find((i) => isArmorItem(i)) || null;
      armorBodyIndex = equippedArmor ? Math.floor(Number(equippedArmor.system?.equipado2?.slot) || 0) : null;
      wornGear = bodyItems.filter((i) => i.id !== equippedArmor?.id);
    } else {
      const equippedWeapons = (actor.itemTypes.arma ?? []).filter((i) => isItemEquipped(i));
      const equippedShield = (actor.itemTypes.equipamento ?? []).find((i) => isShieldItem(i) && isItemEquipped(i)) || null;
      equippedArmor = (actor.itemTypes.equipamento ?? []).find((i) => isArmorItem(i) && isItemEquipped(i)) || null;
      wornGear = (actor.itemTypes.equipamento ?? []).filter(
        (i) => !isArmorItem(i) && !isShieldItem(i) && isItemEquipped(i),
      );
      handItems[0] = equippedWeapons[0] || null;
      if (handLimit >= 2) {
        if (handItems[0] && Number(handItems[0].system?.equipado) === 2) {
          handItems[1] = handItems[0];
          twoHandedOccupied = true;
        } else {
          handItems[1] = equippedShield || equippedWeapons[1] || null;
        }
      }
    }

    const mainHandItem = handItems[0] || null;
    const offHandItem = handLimit >= 2 ? handItems[1] || null : null;
    const featuredWeapon = mainHandItem && mainHandItem.type === "arma"
      ? { id: mainHandItem.id, name: mainHandItem.name, img: mainHandItem.img, ...extractWeaponStats(mainHandItem) }
      : null;

    const toSlot = (slotKey, labelKey, icon, item, extra = {}) => ({
      slotKey,
      label: game.i18n.localize(labelKey),
      icon,
      ...extra,
      item: item
        ? {
            id: item.id,
            name: item.name,
            img: item.img,
            type: item.type,
            qty: item.system?.qtd ?? 1,
            showQty: (Number(item.system?.qtd) || 1) > 1,
            tooltip: formatItemTooltip(item),
          }
        : null,
    });

    const leftSlots = [
      toSlot("mainHand", twoHandedOccupied ? "PARAGON.PaperDoll.TwoHands" : "PARAGON.PaperDoll.MainHand", "fa-solid fa-sword", mainHandItem),
      ...(handLimit >= 2
        ? [toSlot("offHand", "PARAGON.PaperDoll.OffHand", "fa-solid fa-shield", offHandItem, { mirrored: twoHandedOccupied })]
        : []),
      ...handItems.slice(2).map((extraItem, idx) =>
        toSlot(`hand-${idx + 3}`, "PARAGON.PaperDoll.ExtraHand", "fa-solid fa-hand", extraItem),
      ),
      toSlot("armor", "PARAGON.PaperDoll.Armor", "fa-solid fa-shirt", equippedArmor),
    ];

    // Map worn slots by their real non-armor body indices so drops never collide with armor
    let rightSlots;
    if (slotMode) {
      const nonArmorIndices = [];
      for (let idx = 1; idx <= wornLimit; idx++) {
        if (idx !== armorBodyIndex) nonArmorIndices.push(idx);
      }
      for (const wg of wornGear) {
        const wgIdx = Math.floor(Number(wg.system?.equipado2?.slot) || 0);
        if (wgIdx > 0 && wgIdx !== armorBodyIndex && !nonArmorIndices.includes(wgIdx)) {
          nonArmorIndices.push(wgIdx);
        }
      }
      rightSlots = nonArmorIndices.map((bodyIdx) => {
        const match = wornGear.find((i) => Math.floor(Number(i.system?.equipado2?.slot) || 0) === bodyIdx) || null;
        return toSlot(`worn-${bodyIdx}`, "PARAGON.PaperDoll.Worn", "fa-solid fa-ring", match);
      });
    } else {
      const rightSlotCount = Math.max(wornLimit, wornGear.length);
      rightSlots = Array.from({ length: rightSlotCount }, (_, idx) =>
        toSlot(`worn-${idx + 1}`, "PARAGON.PaperDoll.Worn", "fa-solid fa-ring", wornGear[idx] || null),
      );
    }

    const wornCount = (equippedArmor ? 1 : 0) + wornGear.length;

    // 10 Hotbar slots mapped directly to the user's active Foundry hotbar page (keys 1-9, 0)
    const hotbarPage = ui.hotbar?.page || 1;
    const rawHotbar = typeof game.user?.getHotbarMacros === "function"
      ? game.user.getHotbarMacros(hotbarPage)
      : [];
    const hotbarSlots = Array.from({ length: 10 }, (_, idx) => {
      const entry = rawHotbar[idx];
      const slotNumber = entry?.slot ?? (hotbarPage - 1) * 10 + idx + 1;
      const keyLabel = idx === 9 ? "0" : String(idx + 1);
      const macro = entry?.macro || null;
      return {
        slot: slotNumber,
        keyLabel,
        macro: macro
          ? {
              id: macro.id,
              name: macro.name,
              img: macro.img || "icons/svg/dice-target.svg",
            }
          : null,
      };
    });

    // Cosmetic client setting: hide only items actually rendered in a Paper Doll slot (never changes load or tab count)
    const hideEquippedInBackpack = Boolean(game.settings.get(MODULE_ID, SETTINGS.HIDE_EQUIPPED_IN_BACKPACK));
    const effectiveInventorySort = hideEquippedInBackpack && this.#inventorySort === "equipped"
      ? "name"
      : this.#inventorySort;
    const compareInventory = (a, b) => {
      if (effectiveInventorySort === "name") {
        return a.name.localeCompare(b.name, "pt-BR");
      }
      if (effectiveInventorySort === "spaces") {
        return computeStackSpaces(b) - computeStackSpaces(a) || a.name.localeCompare(b.name, "pt-BR");
      }
      return Number(isItemEquipped(b)) - Number(isItemEquipped(a)) || a.name.localeCompare(b.name, "pt-BR");
    };
    const allInventory = actor.items
      .filter((i) => INVENTORY_ITEM_TYPES.includes(i.type))
      .sort(compareInventory);
    const inventorySorts = INVENTORY_SORTS
      .filter((s) => !hideEquippedInBackpack || s.id !== "equipped")
      .map((s) => ({
        ...s,
        selected: s.id === effectiveInventorySort,
      }));
    const dollItemIds = new Set(
      [...leftSlots, ...rightSlots].map((s) => s.item?.id).filter(Boolean),
    );
    const matchingCategory = allInventory.filter((i) => matchesInventoryFilter(i, this.#inventoryFilter));
    const hiddenEquippedCount = hideEquippedInBackpack
      ? matchingCategory.filter((i) => dollItemIds.has(i.id)).length
      : 0;

    const filteredInventory = (hideEquippedInBackpack
      ? matchingCategory.filter((i) => !dollItemIds.has(i.id))
      : matchingCategory)
      .map((item) => ({
        id: item.id,
        name: item.name,
        img: item.img,
        type: item.type,
        qty: item.system?.qtd ?? 1,
        showQty: (item.system?.qtd ?? 1) > 1 || item.type === "consumivel",
        spaces: computeStackSpaces(item),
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

    // Unified single read model for Token Stage (Glance), Combat (Act), and Effects Tab (Manage)
    const effectsModel = buildEffectsModel(actor, { editable: this.isEditable });
    const effectsFilters = EFFECTS_FILTERS.map((f) => ({
      ...f,
      active: f.id === this.#effectsFilter,
      count: f.id === "all" ? effectsModel.counts.total : effectsModel.counts[f.id] ?? 0,
    }));
    const effectSectionDefs = [
      {
        key: "active",
        createType: "temporary",
        title: game.i18n.localize("PARAGON.Effects.Sections.Active"),
        emptyLabel: game.i18n.localize("PARAGON.Effects.EmptyActive"),
      },
      {
        key: "onuse",
        createType: "onuse",
        title: game.i18n.localize("PARAGON.Effects.Sections.OnUse"),
        emptyLabel: game.i18n.localize("PARAGON.Effects.EmptyOnUse"),
      },
      {
        key: "passive",
        createType: "passive",
        title: game.i18n.localize("PARAGON.Effects.Sections.Passive"),
        emptyLabel: game.i18n.localize("PARAGON.Effects.EmptyPassive"),
      },
      {
        key: "inactive",
        createType: "inactive",
        title: game.i18n.localize("PARAGON.Effects.Sections.Inactive"),
        emptyLabel: game.i18n.localize("PARAGON.Effects.EmptyInactive"),
      },
    ];
    const effectsSections = effectSectionDefs
      .filter((def) => this.#effectsFilter === "all" || this.#effectsFilter === def.key)
      .map((def) => {
        const items = effectsModel.sections[def.key] ?? [];
        const canCollapse = this.#effectsFilter === "all";
        const collapsed = canCollapse ? Boolean(this.#effectsCollapsed[def.key]) : false;
        return {
          ...def,
          items,
          count: items.length,
          canCollapse,
          collapsed,
          showEmpty: def.key === "active" || this.#effectsFilter === def.key,
        };
      });

    // Combat Conditions (from CONFIG.statusEffects; exclude auto-managed sobrecarregado)
    const rawStatusList = Array.isArray(CONFIG.statusEffects)
      ? CONFIG.statusEffects
      : Object.values(CONFIG.statusEffects ?? {});
    const conditions = rawStatusList
      .filter((st) => st?.id && st.id !== "sobrecarregado")
      .map((st) => {
        const manualEffect = findManualConditionEffect(actor, st.id);
        const active = Boolean(actor.statuses?.has(st.id));
        const externalOnly = !manualEffect && (active || hasExternalConditionEffect(actor, st.id));
        const suppressed = Boolean(manualEffect?.isSuppressed);
        const label = game.i18n.localize(st.name || st.label || st.id);
        return {
          id: st.id,
          label,
          img: st.img || st.icon || "icons/svg/aura.svg",
          active,
          hasManual: Boolean(manualEffect),
          externalOnly,
          suppressed,
        };
      })
      .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));

    const raceItem = actor.itemTypes.race?.[0] || null;
    const classesSummary = (actor.itemTypes.classe ?? [])
      .map((cls) => ({
        id: cls.id,
        name: cls.name,
        level: cls.system?.niveis ?? 1,
        initial: Boolean(cls.system?.inicial),
      }))
      .sort((a, b) => Number(b.initial) - Number(a.initial) || b.level - a.level);
    const isMulticlass = classesSummary.length > 1;

    const counts = {
      inventory: allInventory.length,
      effects: effectsModel.counts.active,
      skills: Object.keys(system.pericias ?? {}).length,
      powers: actor.itemTypes.poder?.length ?? 0,
      spells: actor.itemTypes.magia?.length ?? 0,
    };

    const tabs = TABS.map((t) => ({
      ...t,
      active: t.id === this.#activeTab,
      count: counts[t.id] ?? null,
    }));

    const characterSubtabs = CHARACTER_SUBTABS.map((st) => ({
      ...st,
      active: st.id === this.#activeSubtab,
      count: st.id === "effects" || st.id === "powers" || st.id === "spells" ? (counts[st.id] ?? null) : null,
    }));

    const defenseAbilityOptions = ABILITY_KEYS.map((k) => ({
      value: k,
      label: ABILITY_LABELS[k].abbr,
    }));

    const castAbilityOptions = [
      { value: "", label: "—" },
      ...defenseAbilityOptions,
    ];

    // M3: Skills (all standard + custom Ofícios; live search applied in DOM via #applySearchFilter)
    // Only compute full skill breakdowns for all 35+ skills when the Skills grid (character/summary) is active;
    // hover/tooltip still resolves any skill on demand via resolveStatBreakdown().
    const computeAllSkillsBreakdown = this.#activeTab === "character" && this.#activeSubtab === "summary";
    const allSkills = Object.entries(system.pericias ?? {})
      .filter(([key, sk]) => sk && key !== "ofic")
      .map(([key, sk]) => {
        const cfgLabel = CONFIG.T20?.pericias?.[key]?.label;
        const label = sk.label || (cfgLabel ? game.i18n.localize(cfgLabel) : key.toUpperCase());
        const atrKey = sk.atributo || "for";
        const signed = formatSigned(sk.value ?? 0);
        const bd = computeAllSkillsBreakdown ? buildSkillBreakdown(actor, key, breakdownOpts) : null;
        const state = bd?.state ?? "neutral";
        const stateLabel = bd?.stateLabel ?? "";
        return {
          key,
          label,
          atributo: atrKey,
          atributoAbbr: ABILITY_LABELS[atrKey]?.abbr || atrKey.toUpperCase(),
          outros: Number(sk.outros) || 0,
          value: Number(sk.value) || 0,
          signed,
          treinado: Boolean(sk.treinado),
          st: Boolean(sk.st),
          pda: Boolean(sk.pda),
          custom: Boolean(sk.custom || /^ofi[1-9]$|^_pc[1-9]$/.test(key)),
          state,
          stateLabel,
          ariaLabel: buildRollInspectAriaLabel(label, signed, state, stateLabel),
          inspectLabel: game.i18n.format("PARAGON.Breakdown.InspectHint", { stat: label }),
        };
      })
      .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));

    const filteredSkills = allSkills.filter((sk) => {
      if (this.#skillsFilter === "trained" && !sk.treinado) return false;
      return true;
    });

    // M3: Powers grouped by type (live search applied in DOM via #applySearchFilter)
    const allPowers = (actor.itemTypes.poder ?? []).map((item) => {
      const tipoKey = item.system?.tipo || "geral";
      const tipoLabel = item.labels?.tipo
        || (CONFIG.T20?.powerType?.[tipoKey] ? game.i18n.localize(CONFIG.T20.powerType[tipoKey]) : null)
        || game.i18n.localize("PARAGON.Powers.OtherCategory");
      return {
        id: item.id,
        name: item.name,
        img: item.img || "icons/svg/aura.svg",
        tipoKey,
        tipoLabel,
        subtipo: item.labels?.subtipo || item.system?.subtipo || "",
        activation: formatActivationSummary(item),
      };
    });

    const powerCategoryMap = new Map();
    for (const p of allPowers) {
      if (!powerCategoryMap.has(p.tipoKey)) powerCategoryMap.set(p.tipoKey, p.tipoLabel);
    }
    if (this.#powersCategory !== "all" && !powerCategoryMap.has(this.#powersCategory)) {
      this.#powersCategory = "all";
    }
    const powerCategories = [
      { key: "all", label: game.i18n.localize("PARAGON.Powers.All"), active: this.#powersCategory === "all" },
      ...[...powerCategoryMap.entries()]
        .sort((a, b) => a[1].localeCompare(b[1], "pt-BR"))
        .map(([key, label]) => ({ key, label, active: this.#powersCategory === key })),
    ];

    const groupedPowersMap = new Map();
    for (const p of allPowers) {
      if (this.#powersCategory !== "all" && p.tipoKey !== this.#powersCategory) continue;
      if (!groupedPowersMap.has(p.tipoKey)) {
        groupedPowersMap.set(p.tipoKey, { key: p.tipoKey, label: p.tipoLabel, items: [] });
      }
      groupedPowersMap.get(p.tipoKey).items.push(p);
    }
    const powerGroups = [...groupedPowersMap.values()]
      .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"))
      .map((g) => {
        const canCollapse = this.#powersCategory === "all";
        return {
          ...g,
          canCollapse,
          collapsed: canCollapse && this.#powersCollapsed.has(g.key),
          items: g.items.sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
        };
      });

    // M3: Grimoire grouped by circle (1..5; live search applied in DOM via #applySearchFilter)
    const rawSpells = actor.itemTypes.magia ?? [];
    const isPreparationCaster = Boolean(actor.getFlag("tormenta20", "mago"))
      || rawSpells.some((item) => item.system?.tipo !== "eng" && Boolean(item.system?.preparada));
    if (!isPreparationCaster) this.#spellsPreparedOnly = false;
    else this.#spellsFavoritesOnly = false;
    const rawFavFlag = actor.getFlag(MODULE_ID, "favoriteSpells");
    const favoriteSpellIds = new Set(Array.isArray(rawFavFlag) ? rawFavFlag.map(String) : []);

    const allSpells = rawSpells.map((item) => {
      const circle = Math.max(1, Math.min(5, Number(item.system?.circulo) || 1));
      const schoolKey = item.system?.escola;
      const school = item.labels?.escola
        || (schoolKey && CONFIG.T20?.spellSchools?.[schoolKey] ? game.i18n.localize(CONFIG.T20.spellSchools[schoolKey]) : schoolKey || "");
      const saveCD = Number(item.system?.resistencia?.cd) || null;
      const canPrepare = isPreparationCaster && item.system?.tipo !== "eng";
      const canFavorite = !isPreparationCaster;
      return {
        id: item.id,
        name: item.name,
        img: item.img || "icons/svg/daze.svg",
        circle,
        school,
        activation: formatActivationSummary(item),
        prepared: canPrepare && Boolean(item.system?.preparada),
        canPrepare,
        favorite: canFavorite && favoriteSpellIds.has(item.id),
        canFavorite,
        saveCD,
      };
    });

    const preparedSpells = isPreparationCaster
      ? allSpells
          .filter((s) => s.canPrepare && s.prepared)
          .sort((a, b) => a.circle - b.circle || a.name.localeCompare(b.name, "pt-BR"))
      : [];

    const favoriteSpells = !isPreparationCaster
      ? allSpells
          .filter((s) => s.favorite)
          .sort((a, b) => a.circle - b.circle || a.name.localeCompare(b.name, "pt-BR"))
      : [];

    const spellCircleFilters = [
      {
        key: "all",
        label: game.i18n.localize("PARAGON.Spells.AllCircles"),
        shortLabel: "",
        isAll: true,
        active: this.#spellsCircle === "all",
        hasSpells: allSpells.length > 0,
        count: allSpells.length,
      },
      ...[1, 2, 3, 4, 5].map((c) => {
        const count = allSpells.filter((s) => s.circle === c).length;
        return {
          key: String(c),
          label: `${c}º ${game.i18n.localize("PARAGON.Spells.Circle")}`,
          shortLabel: String(c),
          isAll: false,
          active: this.#spellsCircle === String(c),
          hasSpells: count > 0,
          count,
        };
      }),
    ];

    const spellGroups = [1, 2, 3, 4, 5]
      .filter((c) => this.#spellsCircle === "all" || this.#spellsCircle === String(c))
      .map((c) => {
        const items = allSpells
          .filter((s) => s.circle === c
            && (!this.#spellsPreparedOnly || s.prepared)
            && (!this.#spellsFavoritesOnly || s.favorite))
          .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
        return {
          circle: c,
          cost: SPELL_CIRCLE_COSTS[c] ?? 1,
          items,
        };
      })
      .filter((g) => g.items.length > 0 || this.#spellsCircle === String(g.circle));

    const totalSpellDC = spellDCBd.total;
    const traits = buildTraitsContext(system);

    // M4 / Phase 3: Full-Body Portrait + Master-Detail Biography & Journal (only enrich when Biography tab is active)
    const disableJournal = Boolean(getT20Setting("disableJournal", false));
    let biography = null;
    if (this.#activeTab === "biography") {
      const detalhes = system.detalhes ?? {};
      const bioRaw = detalhes.biography?.value ?? "";
      const diarioRaw = detalhes.diario?.value ?? "";
      const infoRaw = typeof detalhes.info === "string" ? detalhes.info : "";
      const allowedBioKeys = disableJournal
        ? ["bio", "quickNotes"]
        : ["bio", "diario", ...BIO_NOTE_KEYS.map((n) => n.key), "quickNotes"];
      if (!allowedBioKeys.includes(this.#activeBioNote)) {
        this.#activeBioNote = "bio";
      }

      const [bioEnriched, diarioEnriched, ...noteEnrichedList] = await Promise.all([
        enrichBioHTML(bioRaw, actor),
        disableJournal ? Promise.resolve("") : enrichBioHTML(diarioRaw, actor),
        ...BIO_NOTE_KEYS.map(({ key }) =>
          disableJournal ? Promise.resolve("") : enrichBioHTML(detalhes[key]?.value ?? "", actor),
        ),
      ]);

      const hasVisibleContent = (html) => {
        const s = html || "";
        return s.replace(/<[^>]*>/g, "").trim().length > 0 || /<(img|video|iframe|svg)\b/i.test(s);
      };
      const exposeRaw = Boolean(this.isEditable && actor.isOwner);
      const entries = [
        {
          key: "bio",
          icon: "fa-solid fa-feather-pointed",
          label: game.i18n.localize("PARAGON.Biography.Title"),
          hasContent: hasVisibleContent(bioEnriched),
          active: this.#activeBioNote === "bio",
          isRichText: true,
          isQuickNotes: false,
          hasCustomTitle: false,
          fieldName: "system.detalhes.biography.value",
          raw: exposeRaw ? bioRaw : "",
          enriched: bioEnriched,
        },
      ];

      if (!disableJournal) {
        entries.push({
          key: "diario",
          icon: "fa-solid fa-book-open",
          label: game.i18n.localize("PARAGON.Biography.JournalEntry"),
          hasContent: hasVisibleContent(diarioEnriched),
          active: this.#activeBioNote === "diario",
          isRichText: true,
          isQuickNotes: false,
          hasCustomTitle: false,
          fieldName: "system.detalhes.diario.value",
          raw: exposeRaw ? diarioRaw : "",
          enriched: diarioEnriched,
        });

        BIO_NOTE_KEYS.forEach(({ key, placeholderKey }, idx) => {
          const entry = detalhes[key] ?? {};
          const placeholder = game.i18n.localize(placeholderKey);
          const customName = typeof entry.name === "string" ? entry.name.trim() : "";
          entries.push({
            key,
            icon: "fa-solid fa-scroll",
            label: customName || placeholder,
            hasContent: hasVisibleContent(noteEnrichedList[idx]),
            active: this.#activeBioNote === key,
            isRichText: true,
            isQuickNotes: false,
            hasCustomTitle: true,
            titleFieldName: `system.detalhes.${key}.name`,
            titleValue: entry.name ?? "",
            titlePlaceholder: placeholder,
            fieldName: `system.detalhes.${key}.value`,
            raw: exposeRaw ? (entry.value ?? "") : "",
            enriched: noteEnrichedList[idx] ?? "",
          });
        });
      }

      entries.push({
        key: "quickNotes",
        icon: "fa-solid fa-note-sticky",
        label: game.i18n.localize("PARAGON.Biography.QuickNotes"),
        hasContent: infoRaw.trim().length > 0,
        active: this.#activeBioNote === "quickNotes",
        isRichText: false,
        isQuickNotes: true,
        hasCustomTitle: false,
        fieldName: "system.detalhes.info",
        raw: infoRaw,
        enriched: "",
      });

      const activeEntry = entries.find((e) => e.active) ?? entries[0];
      const customFullBody = actor.getFlag(MODULE_ID, "fullBodyArt");
      const fallbackPortrait = actor.img || "icons/svg/mystery-man.svg";

      biography = {
        disableJournal,
        entries,
        activeEntry,
        portraitSrc: customFullBody || fallbackPortrait,
        fallbackPortrait,
        hasCustomFullBody: Boolean(customFullBody),
      };
    }

    const tokenDoc = actor.token || actor.prototypeToken;
    const rawTokenSrc = tokenDoc?.texture?.src || "";
    const isWildcardOrVideo = !rawTokenSrc
      || rawTokenSrc.includes("*")
      || /\.(webm|mp4|m4v|ogv)$/i.test(rawTokenSrc)
      || Boolean(foundry.helpers?.media?.VideoHelper?.hasVideoExtension?.(rawTokenSrc));
    const tokenSrc = isWildcardOrVideo ? actor.img : rawTokenSrc;
    const rawScale = Number(tokenDoc?.texture?.scaleX);
    const tokenScale = Number.isFinite(rawScale) && rawScale > 0 ? Math.max(0.7, Math.min(1.6, rawScale)) : 1;
    const gridSpanX = Math.max(1, Math.min(3, Math.round(Number(tokenDoc?.width) || 1)));
    const gridSpanY = Math.max(1, Math.min(3, Math.round(Number(tokenDoc?.height) || 1)));
    const tokenPreview = {
      src: tokenSrc,
      scale: tokenScale,
      gridSpanX,
      gridSpanY,
      maxSpan: Math.max(gridSpanX, gridSpanY),
    };

    const tokenStageEffects = Boolean(game.settings.get(MODULE_ID, SETTINGS.TOKEN_STAGE_EFFECTS));
    const isCurrentlyUninjured = (Number(pv?.max) || 0) > 0
      && (Number(pv?.value) || 0) >= (Number(pv?.max) || 0)
      && !actor.statuses?.has("morto");
    if (isCurrentlyUninjured) {
      this.#wasUninjured = true;
    } else if (this.#wasUninjured) {
      this.#bloodRandomSeed = Math.floor(Math.random() * 0x7fffffff) || 1;
      this.#wasUninjured = false;
    }
    const tokenStage = computeTokenStageState(
      actor,
      pv,
      pm,
      tokenStageEffects,
      effectsModel,
      this.#bloodRandomSeed,
      gridSpanX,
      gridSpanY,
    );

    return {
      ...context,
      actor,
      system,
      editable: this.isEditable,
      isGM: Boolean(game.user?.isGM),
      manualResources,
      displayMode,
      isFullscreen: displayMode === DISPLAY_MODES.FULLSCREEN,
      tokenPreview,
      tokenStage,
      race: raceItem ? { id: raceItem.id, name: raceItem.name } : null,
      classesSummary,
      isMulticlass,
      level: system.attributes?.nivel?.value ?? 1,
      experience: buildExperienceModel(actor),
      pv: { ...pv, pct: clampPct(pv.value, pv.max) },
      pm: { ...pm, pct: clampPct(pm.value, pm.max) },
      defesa,
      defenseSummary,
      spellDCSummary,
      defenseAbilityOptions,
      castAbilityOptions,
      movementWalk,
      movementUnit,
      spellDC,
      traits,
      carga,
      dinheiro,
      showPlatinum,
      abilities,
      saveSkills,
      weapons,
      featuredWeapon,
      offHandPreview: offHandItem && !twoHandedOccupied
        ? { id: offHandItem.id, name: offHandItem.name, img: offHandItem.img }
        : null,
      leftSlots,
      rightSlots,
      wornCount,
      wornLimit,
      wornOverLimit: wornCount > wornLimit,
      hotbarSlots,
      inventoryFilters,
      inventorySorts,
      inventorySort: this.#inventorySort,
      inventoryView: this.#inventoryView,
      isGridView: this.#inventoryView === "grid",
      inventoryItems: filteredInventory,
      hiddenEquippedCount,
      emptyCells,
      effectsModel,
      effectsFilters,
      effectsSections,
      effectsSearch: this.#searchTerms.effects,
      combatActiveEffects: effectsModel.sections.active,
      sustainedEffects: effectsModel.sustainedEffects,
      combatConditionsCollapsed: this.#combatConditionsCollapsed,
      conditionsSearch: this.#searchTerms.conditions,
      activeConditionCount: conditions.filter((c) => c.active).length,
      conditions,
      skillsList: filteredSkills,
      skillsFilter: this.#skillsFilter,
      skillsEditMode: this.#skillsEditMode,
      skillsSearch: this.#searchTerms.skills,
      powerCategories,
      powerGroups,
      powersSearch: this.#searchTerms.powers,
      spellCircleFilters,
      spellGroups,
      preparedSpells,
      favoriteSpells,
      spellsSearch: this.#searchTerms.spells,
      isPreparationCaster,
      spellsPreparedOnly: this.#spellsPreparedOnly,
      spellsFavoritesOnly: this.#spellsFavoritesOnly,
      biography,
      castAbilityKey: castAttrKey || "",
      totalSpellDC,
      tabs,
      characterSubtabs,
      activeTab: this.#activeTab,
      activeSubtab: this.#activeSubtab,
    };
  }

  /** Return Paper Doll slot keys eligible for a given item during drag-and-drop. */
  #getEligibleSlotKeys(item) {
    if (!item || !["arma", "equipamento"].includes(item.type)) return [];
    const rawHandLimit = Math.floor(Number(this.document.system?.equipamentos?.limiteEmpunhado));
    const handLimit = Number.isFinite(rawHandLimit) && rawHandLimit >= 1 ? rawHandLimit : 2;
    const rawWornLimit = Math.floor(Number(this.document.system?.equipamentos?.limiteVestido));
    const wornLimit = Number.isFinite(rawWornLimit) && rawWornLimit >= 1 ? rawWornLimit : DEFAULT_WORN_LIMIT;

    const handKeys = ["mainHand"];
    if (handLimit >= 2) handKeys.push("offHand");
    for (let h = 3; h <= handLimit; h++) handKeys.push(`hand-${h}`);

    let armorBodyIndex = null;
    if (usesEquipmentSlots()) {
      const eqArmor = (this.document.itemTypes.equipamento ?? []).find(
        (i) => isArmorItem(i) && Number(i.system?.equipado2?.slot) > 0,
      );
      armorBodyIndex = eqArmor ? Math.floor(Number(eqArmor.system?.equipado2?.slot) || 0) : null;
    }
    const wornKeys = [];
    for (let idx = 1; idx <= wornLimit; idx++) {
      if (idx !== armorBodyIndex) wornKeys.push(`worn-${idx}`);
    }

    if (item.type === "arma") {
      if (isTwoHandedWeapon(item)) return handLimit >= 2 ? ["mainHand"] : [];
      return handKeys;
    }
    if (isArmorItem(item)) return ["armor"];
    if (isShieldItem(item)) return handLimit >= 2 ? ["offHand", "mainHand", ...handKeys.slice(2)] : handKeys;
    const slotType = item.system?.equipado2?.type;
    if (slotType === "hand") return handKeys;
    if (slotType === "both") return [...handKeys, ...wornKeys];
    return wornKeys;
  }

  /** Equip an owned item directly into a specific Paper Doll slot key. */
  async #equipItemIntoSlot(item, slotKey) {
    if (!this.isEditable || !item || !this.#getEligibleSlotKeys(item).includes(slotKey)) return;
    const actor = this.document;
    const updates = [];

    if (usesEquipmentSlots()) {
      const allEquippable = actor.items.filter((i) => ["arma", "equipamento"].includes(i.type));
      if (slotKey === "mainHand" || slotKey === "offHand" || slotKey.startsWith("hand-")) {
        const twoHanded = isTwoHandedWeapon(item);
        const targetSlot = twoHanded
          ? 12.1
          : slotKey === "mainHand"
            ? 1.1
            : slotKey === "offHand"
              ? 2.1
              : Number(slotKey.replace("hand-", "")) + 0.1;
        // 12.1 only occupies hands 1 and 2; extra hands (3+) do not conflict with 12.1
        const conflicts = twoHanded
          ? [1.1, 2.1, 12.1]
          : targetSlot === 1.1 || targetSlot === 2.1
            ? [targetSlot, 12.1]
            : [targetSlot];
        for (const other of allEquippable) {
          if (other.id !== item.id && conflicts.includes(other.system?.equipado2?.slot)) {
            updates.push({
              _id: other.id,
              "system.equipado2.slot": 0,
              "system.equipado": other.type === "arma" ? 0 : false,
            });
          }
        }
        updates.push({
          _id: item.id,
          "system.equipado2.slot": targetSlot,
          "system.equipado": item.type === "arma" ? (twoHanded ? 2 : 1) : true,
        });
      } else if (slotKey === "armor") {
        const allEquip = actor.itemTypes.equipamento ?? [];
        for (const other of allEquip) {
          if (other.id !== item.id && isArmorItem(other) && Number(other.system?.equipado2?.slot) > 0) {
            updates.push({ _id: other.id, "system.equipado2.slot": 0, "system.equipado": false });
          }
        }
        const rawWornLimit = Math.floor(Number(actor.system?.equipamentos?.limiteVestido));
        const wornLimit = Number.isFinite(rawWornLimit) && rawWornLimit >= 1 ? rawWornLimit : DEFAULT_WORN_LIMIT;
        const usedBody = new Set(
          allEquip
            .filter((i) => !updates.some((u) => u._id === i.id) && Number(i.system?.equipado2?.slot) > 0)
            .filter((i) => Math.round(((Number(i.system.equipado2.slot) || 0) % 1) * 10) === 2)
            .map((i) => Math.floor(i.system.equipado2.slot)),
        );
        let freeIdx = null;
        for (let i = 1; i <= wornLimit; i++) {
          if (!usedBody.has(i)) {
            freeIdx = i;
            break;
          }
        }
        if (freeIdx === null) {
          ui.notifications?.warn(game.i18n.format("PARAGON.Notifications.WornLimitReached", { limit: wornLimit }));
          return;
        }
        updates.push({ _id: item.id, "system.equipado2.slot": freeIdx + 0.2, "system.equipado": true });
      } else if (slotKey.startsWith("worn-")) {
        const idx = Number(slotKey.replace("worn-", "")) || 1;
        const targetSlot = idx + 0.2;
        for (const other of allEquippable) {
          if (other.id !== item.id && !isArmorItem(other) && other.system?.equipado2?.slot === targetSlot) {
            updates.push({ _id: other.id, "system.equipado2.slot": 0, "system.equipado": false });
          }
        }
        updates.push({ _id: item.id, "system.equipado2.slot": targetSlot, "system.equipado": true });
      }
    } else if (item.type === "arma") {
      const twoHanded = isTwoHandedWeapon(item);
      for (const other of actor.itemTypes.arma ?? []) {
        if (other.id === item.id) continue;
        const step = Number(other.system?.equipado) || 0;
        if (twoHanded && step > 0) {
          updates.push({ _id: other.id, "system.equipado": 0 });
        } else if (!twoHanded && step === 2) {
          updates.push({ _id: other.id, "system.equipado": 0 });
        }
      }
      if (twoHanded) {
        for (const shield of actor.itemTypes.equipamento ?? []) {
          if (isShieldItem(shield) && shield.system?.equipado) {
            updates.push({ _id: shield.id, "system.equipado": false });
          }
        }
      }
      updates.push({ _id: item.id, "system.equipado": twoHanded ? 2 : 1 });
    } else {
      updates.push({ _id: item.id, "system.equipado": true });
      const exclusive = ["leve", "pesada", "escudo"];
      if (isShieldItem(item)) {
        for (const weapon of actor.itemTypes.arma ?? []) {
          if (Number(weapon.system?.equipado) === 2) {
            updates.push({ _id: weapon.id, "system.equipado": 0 });
          }
        }
      }
      if (exclusive.includes(item.system?.tipo)) {
        for (const other of actor.itemTypes.equipamento ?? []) {
          if (other.id === item.id || !other.system?.equipado) continue;
          const sameKind = other.system?.tipo === item.system?.tipo;
          const bothArmor = isArmorItem(other) && isArmorItem(item);
          if (sameKind || bothArmor) updates.push({ _id: other.id, "system.equipado": false });
        }
      }
    }

    if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
  }

  /** Assign a dropped Item or Macro to one of the 10 Foundry hotbar slots. */
  async #assignDropToHotbarSlot(ev, slotNumber) {
    if (ui.hotbar?.locked) return;

    let data = null;
    try {
      const raw = ev.dataTransfer?.getData("text/plain");
      if (raw) data = JSON.parse(raw);
    } catch {
      data = null;
    }

    if (data?.type === "Macro" && data.uuid) {
      let macro = await fromUuid(data.uuid);
      if (!macro) return;
      if (macro.pack && game.macros?.fromCompendium) {
        const existing = game.macros.find(
          (m) => m._stats?.compendiumSource === macro.uuid && m.canExecute,
        );
        macro = existing || await Macro.create(game.macros.fromCompendium(macro, { clearFolder: true }));
      }
      if (macro) await game.user.assignHotbarMacro(macro, slotNumber);
      return;
    }

    // Resolve drag payload UUID first so unlinked token drops never bind the wrong actor's item
    let item = null;
    if (data?.type === "Item" && data.uuid) {
      item = await fromUuid(data.uuid);
    }
    if (!item) {
      const draggedId = ev.dataTransfer?.getData("application/x-paragon-item-id");
      if (draggedId) item = this.document.items.get(draggedId);
    }
    if (!item) return;

    const command = item.type === "equipamento"
      ? `const item = await fromUuid(${JSON.stringify(item.uuid)});\nif (!item) return;\nreturn item.sheet?.render(true);`
      : `const item = await fromUuid(${JSON.stringify(item.uuid)});\nif (!item) return;\nreturn item.roll({ event: new MouseEvent("click") });`;

    let macro = game.macros.find((m) => m.name === item.name && m.command === command && m.isAuthor && m.canExecute);
    if (!macro) {
      macro = await Macro.create({
        name: item.name,
        type: "script",
        img: item.img,
        command,
        flags: { "paragon.itemMacro": true },
      });
    }
    if (macro) await game.user.assignHotbarMacro(macro, slotNumber);
  }

  #clearSlotHighlights() {
    this.element?.querySelectorAll(".paragon-doll-slot.is-drop-eligible, .paragon-doll-slot.is-drop-hover").forEach((el) => {
      el.classList.remove("is-drop-eligible", "is-drop-hover");
    });
  }

  #applySearchFilter(scope) {
    if (!this.element || !scope) return;
    const fold = (s) => String(s ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
    const needle = fold((this.#searchTerms[scope] || "").trim());
    const rows = [...this.element.querySelectorAll(`[data-search-scope="${scope}"]`)];
    let totalVisible = 0;
    for (const row of rows) {
      const hay = fold(row.dataset.searchText || "");
      const match = !needle || hay.includes(needle);
      row.hidden = !match;
      if (match) totalVisible++;
    }
    this.element.querySelectorAll(`[data-search-group="${scope}"]`).forEach((groupEl) => {
      const groupRows = [...groupEl.querySelectorAll(`[data-search-scope="${scope}"]`)];
      const listEl = groupEl.querySelector("[data-collapsible-list]");
      if (listEl) {
        const effectiveCollapsed = needle ? false : listEl.dataset.collapsed === "true";
        listEl.hidden = effectiveCollapsed;
        const toggleBtn = groupEl.querySelector(".paragon-collapse-heading");
        if (toggleBtn) {
          toggleBtn.disabled = Boolean(needle);
          toggleBtn.setAttribute("aria-expanded", String(!effectiveCollapsed));
          const chev = toggleBtn.querySelector("i");
          if (chev) {
            chev.classList.toggle("fa-chevron-right", effectiveCollapsed);
            chev.classList.toggle("fa-chevron-down", !effectiveCollapsed);
          }
        }
      }
      if (!groupRows.length) {
        groupEl.hidden = Boolean(needle && rows.length > 0);
        return;
      }
      const visible = groupRows.filter((r) => !r.hidden).length;
      groupEl.hidden = Boolean(needle && visible === 0);
      const badge = groupEl.querySelector("[data-group-count]");
      if (badge) badge.textContent = String(visible);
    });
    const emptyEl = this.element.querySelector(`[data-search-empty="${scope}"]`);
    if (emptyEl) {
      emptyEl.hidden = !(needle && rows.length > 0 && totalVisible === 0);
    }
  }

  #getItemFromTarget(target) {
    const el = target?.closest?.("[data-item-id]") ?? target;
    const itemId = el?.dataset?.itemId;
    return itemId ? this.document.items.get(itemId) ?? null : null;
  }

  async #unequipItem(item) {
    if (!this.isEditable || !item || !["arma", "equipamento"].includes(item.type)) return;
    const update = {
      _id: item.id,
      "system.equipado": item.type === "arma" ? 0 : false,
    };
    if (usesEquipmentSlots()) update["system.equipado2.slot"] = 0;
    await this.document.updateEmbeddedDocuments("Item", [update]);
  }

  async #sendItemToChat(item) {
    if (!item || !this.document.isOwner || typeof item.getChatData !== "function") return;
    const actor = this.document;
    const token = actor.token ?? actor.getActiveTokens?.()[0]?.document ?? null;
    const chatSystem = await item.getChatData({ secrets: false });
    const filteredDesc = typeof chatSystem?.description?.value === "string"
      ? chatSystem.description.value
      : "";
    const normalizedDesc = typeof filteredDesc.stripDiacritics === "function"
      ? filteredDesc.stripDiacritics()
      : filteredDesc.normalize("NFD").replace(/[\u0300-\u036f]/g, "");

    const statusList = Array.isArray(CONFIG.statusEffects)
      ? CONFIG.statusEffects
      : Object.values(CONFIG.statusEffects ?? {});
    const statuses = [];
    for (const status of statusList) {
      if (!status?.id || ["invisivel", "morto", "sustentando"].includes(status.id)) continue;
      const pattern = new RegExp([status.id, status.id.replace(/o$/, "a")].join("|"), "ig");
      if (pattern.test(normalizedDesc)) statuses.push(status.id);
    }

    const templateData = {
      actor,
      tokenId: token?.uuid || null,
      itemId: item.id,
      item,
      custo: null,
      system: chatSystem,
      labels: item.labels ?? {},
      truque: false,
      onUseEffects: [],
      effects: [],
      placeTemplate: false,
      rolls: [],
      statuses,
    };

    const html = await foundry.applications.handlebars.renderTemplate(
      "systems/tormenta20/templates/chat/chat-card.hbs",
      templateData,
    );

    const chatData = {
      user: game.user.id,
      content: html,
      flavor: item.system?.chatFlavor || "",
      speaker: ChatMessage.getSpeaker({ actor }),
      flags: {
        "core.canPopout": true,
        "tormenta20.onUseEffects": [],
        "tormenta20.effects": [],
        "tormenta20.template": false,
      },
    };
    ChatMessage.applyMode(chatData, game.settings.get("core", "rollMode"));
    return ChatMessage.create(chatData);
  }

  #getItemContextMenuOptions() {
    return [
      {
        label: "PARAGON.ContextMenu.Equip",
        icon: '<i class="fa-solid fa-hand-fist"></i>',
        visible: (target) => {
          const item = this.#getItemFromTarget(target);
          return Boolean(this.isEditable && item && ["arma", "equipamento"].includes(item.type) && !isItemEquipped(item));
        },
        onClick: (event, target) => ParagonCharacterSheet.#onToggleEquip.call(this, event, target),
      },
      {
        label: "PARAGON.ContextMenu.Unequip",
        icon: '<i class="fa-solid fa-hand"></i>',
        visible: (target) => {
          const item = this.#getItemFromTarget(target);
          return Boolean(this.isEditable && item && ["arma", "equipamento"].includes(item.type) && isItemEquipped(item));
        },
        onClick: async (event, target) => {
          await this.#unequipItem(this.#getItemFromTarget(target));
        },
      },
      {
        label: "PARAGON.ContextMenu.Use",
        icon: '<i class="fa-solid fa-dice-d20"></i>',
        visible: (target) => {
          const item = this.#getItemFromTarget(target);
          return Boolean(
            this.document.isOwner
            && item
            && ["arma", "consumivel", "poder", "magia"].includes(item.type)
            && typeof item.roll === "function",
          );
        },
        onClick: async (event, target) => {
          const item = this.#getItemFromTarget(target);
          if (item && typeof item.roll === "function") await item.roll({ event });
        },
      },
      {
        label: "PARAGON.ContextMenu.SendToChat",
        icon: '<i class="fa-solid fa-comment-dots"></i>',
        visible: (target) => {
          const item = this.#getItemFromTarget(target);
          return Boolean(this.document.isOwner && item && typeof item.getChatData === "function");
        },
        onClick: async (event, target) => {
          const item = this.#getItemFromTarget(target);
          if (!item) return;
          try {
            await this.#sendItemToChat(item);
          } catch (err) {
            ui.notifications?.error(err?.message || String(err));
          }
        },
      },
      {
        label: "PARAGON.ContextMenu.Edit",
        icon: '<i class="fa-solid fa-pen"></i>',
        visible: (target) => Boolean(this.#getItemFromTarget(target)),
        onClick: (event, target) => {
          this.#getItemFromTarget(target)?.sheet?.render(true);
        },
      },
      {
        label: "PARAGON.ContextMenu.Duplicate",
        icon: '<i class="fa-solid fa-copy"></i>',
        visible: (target) => {
          const item = this.#getItemFromTarget(target);
          return Boolean(this.isEditable && item && !["race", "classe"].includes(item.type));
        },
        onClick: async (event, target) => {
          const item = this.#getItemFromTarget(target);
          if (!item) return;
          const copyData = item.toObject();
          delete copyData._id;
          copyData.name = `${item.name} (${game.i18n.localize("PARAGON.ContextMenu.CopySuffix")})`;
          if (["arma", "equipamento"].includes(copyData.type)) {
            foundry.utils.setProperty(copyData, "system.equipado", copyData.type === "arma" ? 0 : false);
            foundry.utils.setProperty(copyData, "system.equipado2.slot", 0);
          }
          await this.document.createEmbeddedDocuments("Item", [copyData]);
        },
      },
      {
        label: "PARAGON.ContextMenu.DeleteStack",
        icon: '<i class="fa-solid fa-trash"></i>',
        classes: "paragon-ctx-danger",
        visible: (target) => {
          const item = this.#getItemFromTarget(target);
          return Boolean(this.isEditable && item && (Number(item.system?.qtd) || 1) > 1);
        },
        onClick: async (event, target) => {
          const item = this.#getItemFromTarget(target);
          if (!item) return;
          if (typeof item.deleteDialog === "function") await item.deleteDialog();
          else await item.delete();
        },
      },
      {
        label: "PARAGON.ContextMenu.Delete",
        icon: '<i class="fa-solid fa-trash"></i>',
        classes: "paragon-ctx-danger",
        visible: (target) => {
          const item = this.#getItemFromTarget(target);
          return Boolean(this.isEditable && item && (Number(item.system?.qtd) || 1) <= 1);
        },
        onClick: async (event, target) => {
          const item = this.#getItemFromTarget(target);
          if (!item) return;
          if (typeof item.deleteDialog === "function") await item.deleteDialog();
          else await item.delete();
        },
      },
    ];
  }

  #readCurrentPvTotal() {
    const curPv = this.document.system?.attributes?.pv ?? {};
    return (Number(curPv.value) || 0) + Math.max(0, Number(curPv.temp) || 0);
  }

  #triggerTokenStageFeedback() {
    const FLOAT_DURATION_MS = 760;
    const SHAKE_DURATION_MS = 320;
    const hit = this.#pendingHitFeedback;
    if (!hit) return;
    const elapsed = Date.now() - hit.ts;
    if (
      elapsed >= FLOAT_DURATION_MS
      || this.minimized
      || this.#activeTab !== "inventory"
      || !Boolean(game.settings.get(MODULE_ID, SETTINGS.TOKEN_STAGE_EFFECTS))
    ) {
      this.#pendingHitFeedback = null;
      return;
    }

    const stageEl = this.element?.querySelector(".paragon-token-stage");
    if (!stageEl) {
      this.#pendingHitFeedback = null;
      return;
    }

    const reducedMotion = Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
    const shakeEl = stageEl.querySelector(".paragon-token-shake-wrap");
    if (hit.delta < 0 && shakeEl && !reducedMotion && elapsed < SHAKE_DURATION_MS) {
      shakeEl.classList.remove("is-hit-shake");
      shakeEl.style.animationDelay = elapsed > 0 ? `-${elapsed}ms` : "";
      void shakeEl.offsetWidth;
      shakeEl.classList.add("is-hit-shake");
      shakeEl.addEventListener(
        "animationend",
        () => {
          shakeEl.classList.remove("is-hit-shake");
          shakeEl.style.animationDelay = "";
        },
        { once: true },
      );
    }

    const floatEl = stageEl.querySelector(".paragon-hit-float");
    if (floatEl) {
      const sign = hit.delta > 0 ? "+" : "−";
      floatEl.textContent = `${sign}${Math.abs(hit.delta)}`;
      floatEl.classList.remove("is-damage", "is-heal", "is-playing");
      floatEl.style.animationDelay = elapsed > 0 ? `-${elapsed}ms` : "";
      void floatEl.offsetWidth;
      floatEl.classList.add(hit.delta > 0 ? "is-heal" : "is-damage", "is-playing");
      floatEl.addEventListener(
        "animationend",
        () => {
          floatEl.classList.remove("is-playing", "is-damage", "is-heal");
          floatEl.style.animationDelay = "";
          floatEl.textContent = "";
          if (this.#pendingHitFeedback === hit) {
            this.#pendingHitFeedback = null;
          }
        },
        { once: true },
      );
    } else {
      this.#pendingHitFeedback = null;
    }
  }

  async _onFirstRender(context, options) {
    await super._onFirstRender(context, options);
    this.#closing = false;
    this.#lastStagePv = {
      uuid: this.document.uuid,
      total: this.#readCurrentPvTotal(),
    };

    const updId = Hooks.on("updateActor", (actor, changes) => {
      this.#itemPinController?.handleHook("updateActor", actor, changes);
      // Unlinked synthetic token actors inherit base-actor PV updates without firing updateActor for their own UUID
      if (this.document.isToken && !actor.isToken && actor.id === this.document.id) {
        this.#lastStagePv = { uuid: this.document.uuid, total: this.#readCurrentPvTotal() };
        this.#refreshLiveStatPins();
        return;
      }
      if (actor.uuid !== this.document.uuid) return;
      this.#refreshLiveStatPins();
      const nextTotal = this.#readCurrentPvTotal();
      const pvChanged = foundry.utils.hasProperty(changes, "system.attributes.pv.value")
        || foundry.utils.hasProperty(changes, "system.attributes.pv.temp");
      if (pvChanged) {
        const prevTotal = this.#lastStagePv?.uuid === actor.uuid ? this.#lastStagePv.total : null;
        const delta = prevTotal !== null ? nextTotal - prevTotal : 0;
        if (
          delta !== 0
          && !this.minimized
          && this.#activeTab === "inventory"
          && Boolean(game.settings.get(MODULE_ID, SETTINGS.TOKEN_STAGE_EFFECTS))
        ) {
          this.#pendingHitFeedback = { delta, ts: Date.now() };
        }
      }
      this.#lastStagePv = { uuid: actor.uuid, total: nextTotal };
    });
    this.#hookIds.push(["updateActor", updId]);

    const delActorId = Hooks.on("deleteActor", (actor) => {
      this.#itemPinController?.handleHook("deleteActor", actor);
    });
    const updTokenId = Hooks.on("updateToken", (token, changes) => {
      this.#itemPinController?.handleHook("updateToken", token, changes);
    });
    const delTokenId = Hooks.on("deleteToken", (token) => {
      this.#itemPinController?.handleHook("deleteToken", token);
    });
    const canvasTearDownId = Hooks.on("canvasTearDown", () => {
      this.#itemPinController?.handleHook("canvasTearDown");
    });
    this.#hookIds.push(
      ["deleteActor", delActorId],
      ["updateToken", updTokenId],
      ["deleteToken", delTokenId],
      ["canvasTearDown", canvasTearDownId],
    );

    // Foundry already re-renders the actor sheet for direct actor.effects; only watch item-owned transferred effects
    const isItemEffectOfActor = (ef) => (
      ef?.parent?.documentName === "Item" && ef.parent.parent?.uuid === this.document.uuid
    );
    const isAnyEffectOfActor = (ef) => (
      ef?.parent?.uuid === this.document.uuid || isItemEffectOfActor(ef)
    );
    for (const hookName of ["createActiveEffect", "updateActiveEffect", "deleteActiveEffect"]) {
      const id = Hooks.on(hookName, (ef) => {
        this.#itemPinController?.handleHook(hookName, ef);
        if (isItemEffectOfActor(ef)) this.#scheduleEffectsRefresh();
        if (isAnyEffectOfActor(ef)) this.#refreshLiveStatPins();
      });
      this.#hookIds.push([hookName, id]);
    }
    for (const hookName of ["createItem", "updateItem", "deleteItem"]) {
      const id = Hooks.on(hookName, (item) => {
        this.#itemPinController?.handleHook(hookName, item);
        if (item?.parent?.uuid === this.document.uuid) this.#refreshLiveStatPins();
      });
      this.#hookIds.push([hookName, id]);
    }
    const combatHookId = Hooks.on("updateCombat", (combat) => {
      const hasActor = combat?.combatants?.some((c) => c.actor?.uuid === this.document.uuid);
      if (!hasActor) return;
      if (buildEffectsModel(this.document, { editable: this.isEditable }).hasTimedEffects) {
        this.#scheduleEffectsRefresh();
      }
    });
    const worldTimeHookId = Hooks.on("updateWorldTime", () => {
      if (buildEffectsModel(this.document, { editable: this.isEditable }).hasTimedEffects) {
        this.#scheduleEffectsRefresh();
      }
    });
    this.#hookIds.push(["updateCombat", combatHookId], ["updateWorldTime", worldTimeHookId]);

    const ContextMenuCls = foundry.applications?.ux?.ContextMenu?.implementation
      ?? foundry.applications?.ux?.ContextMenu;
    if (ContextMenuCls && this.element) {
      this.#itemContextMenu = new ContextMenuCls(
        this.element,
        "[data-item-id]",
        this.#getItemContextMenuOptions(),
        {
          jQuery: false,
          fixed: true,
          classes: ["paragon-context-menu"],
          onOpen: () => this.#cancelItemTooltip(),
        },
      );
    }
    this.element.addEventListener("pointerdown", (ev) => {
      this.#activePointers.add(ev.pointerId);
      this.#bioPointerActive = true;
      if (this.#bioReplayTimer) {
        clearTimeout(this.#bioReplayTimer);
        this.#bioReplayTimer = null;
      }
      if (this.#bioPointerEndListener) return;
      const onEnd = (endEv) => {
        if (!this.#activePointers.delete(endEv.pointerId)) return;
        if (this.#activePointers.size > 0) return;
        window.removeEventListener("pointerup", onEnd, true);
        window.removeEventListener("pointercancel", onEnd, true);
        this.#bioPointerEndListener = null;
        this.#scheduleDeferredRenderReplay(true);
      };
      this.#bioPointerEndListener = onEnd;
      window.addEventListener("pointerup", onEnd, true);
      window.addEventListener("pointercancel", onEnd, true);
    }, true);
  }

  async _onRender(context, options) {
    await super._onRender(context, options);
    if (this.#skippedReplace) {
      this.#skippedReplace = false;
      return;
    }
    const displayMode = game.settings.get(MODULE_ID, SETTINGS.DISPLAY_MODE) || DISPLAY_MODES.WINDOWED;
    this.element.dataset.theme = "clay-ember";
    this.applyDisplayMode(displayMode);
    if (this.#tooltipTarget && !this.#tooltipTarget.isConnected) {
      this.#cancelItemTooltip();
    }
    this.#refreshLiveStatPins();
    this.#triggerTokenStageFeedback();
    this.#lastStagePv = { uuid: this.document.uuid, total: this.#readCurrentPvTotal() };

    if (!this.#resizeListener) {
      this.#resizeListener = () => {
        this.updateFullscreenBounds();
        if (this.#hoverStatEl) this.#cancelItemTooltip();
        for (const lockedEl of this.#lockedTooltips) {
          if (lockedEl.isConnected) this.#clampLockedTooltip(lockedEl);
        }
      };
      window.addEventListener("resize", this.#resizeListener);
    }

    // Live search filters for Skills, Powers, Spells, and Effects (updates DOM in-place without losing focus)
    this.element.querySelectorAll("input[data-paragon-search]").forEach((input) => {
      const scope = input.dataset.paragonSearch;
      if (scope) this.#applySearchFilter(scope);
      input.addEventListener("input", () => {
        if (!scope) return;
        this.#searchTerms[scope] = input.value;
        this.#applySearchFilter(scope);
      });
    });

    this.#applyFocusHighlight();

    // ProseMirror editors cancel synchronous close until persistence succeeds, keeping drafts open on failure
    this.element.querySelectorAll("prose-mirror[name]").forEach((pm) => {
      const initialRaw = pm.value ?? "";
      this.#editorBaselines.set(pm, { raw: initialRaw, serialized: initialRaw });
      pm.addEventListener("open", () => {
        const prev = this.#editorBaselines.get(pm);
        this.#editorBaselines.set(pm, {
          raw: prev?.raw ?? (foundry.utils.getProperty(this.document, pm.name) ?? ""),
          serialized: pm.value ?? "",
        });
      });
      pm.addEventListener("click", (ev) => {
        if (!this.#flushingEditors) return;
        ev.preventDefault();
        ev.stopImmediatePropagation();
      }, true);
      pm.addEventListener("save", (ev) => {
        if (this.#closingEditors.has(pm)) return;
        ev.preventDefault();
        void this.#persistAndCloseEditor(pm);
      });
      pm.addEventListener("close", async () => {
        if (this.#flushingEditors) return;
        if (this.#editorSaves.size) {
          await Promise.allSettled([...this.#editorSaves.values()]);
        }
        if (this.#deferredRender && !this.#hasOpenEditor()) {
          this.#deferredRender = false;
          this.render();
        }
      });
    });

    const fullBodyImg = this.element.querySelector("img.paragon-bio-fullbody-img");
    if (fullBodyImg) {
      const DEFAULT_AVATAR = "icons/svg/mystery-man.svg";
      const fallback = fullBodyImg.dataset.fallback || DEFAULT_AVATAR;
      const chain = [fallback, DEFAULT_AVATAR].filter((src, idx, arr) => src && arr.indexOf(src) === idx);
      let step = 0;
      const applyFallback = () => {
        const current = fullBodyImg.getAttribute("src") || "";
        while (step < chain.length && chain[step] === current) step++;
        if (step >= chain.length) {
          fullBodyImg.removeEventListener("error", applyFallback);
          return;
        }
        fullBodyImg.classList.add("is-fallback");
        fullBodyImg.setAttribute("src", chain[step++]);
      };
      fullBodyImg.addEventListener("error", applyFallback);
      if (fullBodyImg.complete && fullBodyImg.naturalWidth === 0) {
        applyFallback();
      }
    }

    this.element.querySelectorAll(".paragon-bio-detail input[name], .paragon-bio-detail textarea[name]").forEach((field) => {
      field.dataset.paragonBaseline = String(field.value ?? "");
      field.addEventListener("blur", () => {
        if (this.#bioPointerActive) return;
        this.#scheduleDeferredRenderReplay();
      });
    });

    const invSortSelect = this.element.querySelector("select[data-paragon-inventory-sort]");
    if (invSortSelect) {
      invSortSelect.addEventListener("change", () => {
        const nextSort = invSortSelect.value;
        if (!nextSort || nextSort === this.#inventorySort) return;
        this.#inventorySort = nextSort;
        this.render();
      });
    }

    const oficioInput = this.element.querySelector("#paragon-oficio-input");
    if (oficioInput) {
      oficioInput.addEventListener("keydown", (ev) => {
        if (ev.key !== "Enter") return;
        ev.preventDefault();
        ParagonCharacterSheet.#onCreateOficio.call(this);
      });
    }

    // Rich CRPG hover tooltip for items & effects (T or middle-click pins as an independent draggable card)
    this.element.querySelectorAll("[data-paragon-tooltip='item'][data-item-id]").forEach((el) => {
      const itemId = el.dataset.itemId;
      el.addEventListener("pointerenter", (ev) => {
        if (ev.buttons !== 0) return;
        this.#scheduleItemTooltip(el, itemId);
      });
      el.addEventListener("pointerleave", () => this.#cancelItemTooltip());
      el.addEventListener("focus", () => {
        if (el.matches(":focus-visible")) this.#scheduleItemTooltip(el, itemId);
      });
      el.addEventListener("blur", () => {
        if (this.#tooltipTarget === el) this.#cancelItemTooltip();
      });
      el.addEventListener("keydown", (ev) => {
        if (isNativeControlActivationEvent(ev)) return;
        if (!matchesPinKeybinding(ev)) return;
        const item = this.document.items?.get?.(itemId) ?? null;
        if (!item) return;
        ev.preventDefault();
        ev.stopPropagation();
        if (SUPPORTED_BREAKDOWN_ITEM_TYPES.includes(item.type)) {
          this.#openOrPinItemBreakdown(el, itemId, { focusClose: true });
        } else {
          this.#pinActiveTooltip({ focusClose: true });
        }
      });
      el.addEventListener("mousedown", (ev) => {
        if (ev.button === 1) ev.preventDefault();
      });
      el.addEventListener("pointerdown", (ev) => {
        if (ev.button === 1) {
          ev.preventDefault();
          ev.stopPropagation();
          if (!this.#pinActiveTooltip()) this.#cancelItemTooltip();
          return;
        }
        this.#cancelItemTooltip();
      });
      el.addEventListener("dragstart", () => this.#cancelItemTooltip());
    });

    this.element.querySelectorAll("[data-paragon-tooltip='effect'][data-effect-uuid]").forEach((el) => {
      el.addEventListener("pointerenter", (ev) => {
        if (ev.buttons !== 0) return;
        this.#scheduleEffectTooltip(el, el.dataset.effectUuid);
      });
      el.addEventListener("pointerleave", () => this.#cancelItemTooltip());
      el.addEventListener("mousedown", (ev) => {
        if (ev.button === 1) ev.preventDefault();
      });
      el.addEventListener("pointerdown", (ev) => {
        if (ev.button === 1) {
          ev.preventDefault();
          ev.stopPropagation();
          if (!this.#pinActiveTooltip()) this.#cancelItemTooltip();
          return;
        }
        this.#cancelItemTooltip();
      });
    });

    this.element.querySelectorAll("[data-paragon-tooltip='stat'][data-stat-key]").forEach((el) => {
      const statKey = el.dataset.statKey;
      el.addEventListener("pointerenter", (ev) => {
        if (ev.buttons !== 0) return;
        if (this.#tooltipLeaveTimer) {
          clearTimeout(this.#tooltipLeaveTimer);
          this.#tooltipLeaveTimer = null;
        }
        if (this.#tooltipTarget === el && this.#hoverStatEl?.isConnected) return;
        this.#scheduleStatTooltip(el, statKey);
      });
      el.addEventListener("pointerleave", () => {
        this.#scheduleStatTooltipDismiss(el);
      });
      el.addEventListener("focus", () => {
        if (el.matches(":focus-visible")) this.#scheduleStatTooltip(el, statKey, { immediate: true });
      });
      el.addEventListener("blur", () => {
        if (this.#tooltipTarget !== el) return;
        if (el.matches(":hover") || this.#hoverStatEl?.matches(":hover")) return;
        this.#cancelItemTooltip();
      });
      el.addEventListener("keydown", (ev) => {
        if (ev.key === "Escape" && this.#tooltipTarget === el) {
          ev.preventDefault();
          ev.stopPropagation();
          this.#cancelItemTooltip();
          return;
        }
        // Foundry v14 suppresses global keybindings while a form button is focused; match the configured `pinTooltip` binding locally.
        // Preserve native Enter/Space button activation on roll buttons even if the user bound Enter/Space to pinTooltip.
        const isNativeRollActivation = el.dataset.statClick === "pass" && isNativeControlActivationEvent(ev);
        if (!isNativeRollActivation && this.#matchesPinKeybinding(ev)) {
          ev.preventDefault();
          ev.stopPropagation();
          if (this.#tooltipTarget === el && this.#pinActiveTooltip({ focusClose: true })) return;
          this.#openOrPinStatBreakdown(el, statKey, { focusClose: true });
        }
      });
      el.addEventListener("mousedown", (ev) => {
        if (ev.button === 1) ev.preventDefault();
      });
      el.addEventListener("pointerdown", (ev) => {
        if (ev.button === 1) {
          ev.preventDefault();
          ev.stopPropagation();
          if (this.#tooltipTarget === el && this.#pinActiveTooltip({ focusClose: true })) return;
          this.#openOrPinStatBreakdown(el, statKey, { focusClose: true });
        }
      });
      if (el.dataset.statClick === "pass") {
        let longPressed = false;
        let pressX = 0;
        let pressY = 0;
        const clearLongPress = () => {
          if (this.#longPressTimer) {
            clearTimeout(this.#longPressTimer);
            this.#longPressTimer = null;
          }
        };
        el.addEventListener("pointerdown", (ev) => {
          longPressed = false;
          clearLongPress();
          if (ev.pointerType !== "touch" && ev.pointerType !== "pen") return;
          pressX = ev.clientX;
          pressY = ev.clientY;
          this.#longPressTimer = setTimeout(() => {
            this.#longPressTimer = null;
            if (!el.isConnected) return;
            longPressed = true;
            this.#openOrPinStatBreakdown(el, statKey, { focusClose: true });
          }, 380);
        });
        el.addEventListener("pointermove", (ev) => {
          if (!this.#longPressTimer) return;
          if (Math.hypot(ev.clientX - pressX, ev.clientY - pressY) > 10) clearLongPress();
        });
        el.addEventListener("pointerup", clearLongPress);
        el.addEventListener("pointercancel", () => {
          clearLongPress();
          longPressed = false;
        });
        el.addEventListener("contextmenu", (ev) => {
          if (this.#longPressTimer || longPressed) {
            ev.preventDefault();
            clearLongPress();
          }
        });
        el.addEventListener("click", (ev) => {
          clearLongPress();
          if (longPressed && ev.detail !== 0) {
            longPressed = false;
            ev.preventDefault();
            ev.stopPropagation();
            return;
          }
          longPressed = false;
          this.#cancelItemTooltip();
        });
      } else {
        el.addEventListener("click", (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          this.#openOrPinStatBreakdown(el, statKey, { focusClose: true });
        });
      }
    });

    // Right-click on "+ Novo Efeito" opens the direct native ActiveEffect sheet instead of the wizard
    this.element.querySelectorAll("[data-action='createEffect']").forEach((btn) => {
      btn.addEventListener("contextmenu", async (ev) => {
        if (!this.isEditable) return;
        ev.preventDefault();
        ev.stopPropagation();
        await openActiveEffectWizard(this.document, btn.dataset.effectType || "temporary", { directSheet: true });
      });
    });

    // Drag start/end on draggable items sets native Foundry Item UUID payload and highlights eligible Paper Doll slots
    this.element.querySelectorAll(".draggable[data-item-id]").forEach((el) => {
      el.addEventListener("dragstart", (ev) => {
        const itemId = el.dataset.itemId;
        const item = this.document.items.get(itemId);
        if (!item) return;
        if (typeof item.toDragData === "function") {
          ev.dataTransfer?.setData("text/plain", JSON.stringify(item.toDragData()));
        } else if (item.uuid) {
          ev.dataTransfer?.setData("text/plain", JSON.stringify({ type: "Item", uuid: item.uuid }));
        }
        ev.dataTransfer?.setData("application/x-paragon-item-id", itemId);
        const eligible = new Set(this.#getEligibleSlotKeys(item));
        this.element.querySelectorAll(".paragon-doll-slot[data-slot-key]").forEach((slotEl) => {
          slotEl.classList.toggle("is-drop-eligible", eligible.has(slotEl.dataset.slotKey));
        });
      });
      el.addEventListener("dragend", () => this.#clearSlotHighlights());
    });

    // Paper Doll slots accept item drops to equip directly into that slot
    this.element.querySelectorAll(".paragon-doll-slot[data-slot-key]").forEach((slotEl) => {
      slotEl.addEventListener("dragover", (ev) => {
        if (!slotEl.classList.contains("is-drop-eligible")) return;
        ev.preventDefault();
        slotEl.classList.add("is-drop-hover");
      });
      slotEl.addEventListener("dragleave", () => {
        slotEl.classList.remove("is-drop-hover");
      });
      slotEl.addEventListener("drop", async (ev) => {
        if (!slotEl.classList.contains("is-drop-eligible")) return;
        ev.preventDefault();
        ev.stopPropagation();
        const itemId = ev.dataTransfer?.getData("application/x-paragon-item-id");
        const item = itemId ? this.document.items.get(itemId) : null;
        this.#clearSlotHighlights();
        if (item) await this.#equipItemIntoSlot(item, slotEl.dataset.slotKey);
      });
    });

    // 10 Hotbar slots: right-click clears, drop assigns Item/Macro to Foundry hotbar
    this.element.querySelectorAll(".paragon-hotbar-slot[data-hotbar-slot]").forEach((slotEl) => {
      const slotNum = Number(slotEl.dataset.hotbarSlot);
      slotEl.addEventListener("contextmenu", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (slotNum) await game.user.assignHotbarMacro(null, slotNum);
      });
      slotEl.addEventListener("dragover", (ev) => {
        ev.preventDefault();
        slotEl.classList.add("is-drop-hover");
      });
      slotEl.addEventListener("dragleave", () => slotEl.classList.remove("is-drop-hover"));
      slotEl.addEventListener("drop", async (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        slotEl.classList.remove("is-drop-hover");
        if (slotNum) await this.#assignDropToHotbarSlot(ev, slotNum);
      });
    });
  }

  static async #onToggleDisplayMode() {
    const current = game.settings.get(MODULE_ID, SETTINGS.DISPLAY_MODE) || DISPLAY_MODES.WINDOWED;
    const next = current === DISPLAY_MODES.FULLSCREEN ? DISPLAY_MODES.WINDOWED : DISPLAY_MODES.FULLSCREEN;
    await game.settings.set(MODULE_ID, SETTINGS.DISPLAY_MODE, next);
  }

  static async #onOpenClassicSheet() {
    if (this.document.sheet && !(this.document.sheet instanceof ParagonCharacterSheet)) {
      this.document.sheet.render(true);
      return;
    }
    const sheetClasses = CONFIG.Actor?.sheetClasses?.character ?? {};
    const fallback = Object.values(sheetClasses).find((s) => !s.id?.startsWith(`${MODULE_ID}.`));
    if (!fallback?.cls) return;
    new fallback.cls(this.document).render(true);
  }

  #persistAndCloseEditor(pm) {
    if (!pm || !pm.name) return Promise.resolve(true);
    if (this.#editorSaves.has(pm)) return this.#editorSaves.get(pm);

    const snapshot = pm.value ?? "";
    let run;
    run = Promise.resolve()
      .then(async () => {
        if (!this.isEditable || pm.disabled) return true;
        const editableEl = pm.querySelector("[contenteditable]");
        if (editableEl) editableEl.setAttribute("contenteditable", "false");
        try {
          const currentVal = foundry.utils.getProperty(this.document, pm.name) ?? "";
          const base = this.#editorBaselines.get(pm) ?? { raw: currentVal, serialized: currentVal };
          const userEdited = snapshot !== base.serialized && snapshot !== base.raw;
          const externalChanged = currentVal !== base.raw && currentVal !== snapshot;

          if (userEdited) {
            if (externalChanged) {
              const DialogV2 = foundry.applications?.api?.DialogV2;
              let choice = "keep";
              if (DialogV2?.wait) {
                choice = await DialogV2.wait({
                  window: { title: game.i18n.localize("PARAGON.Biography.SaveConflictTitle") },
                  content: `<p>${foundry.utils.escapeHTML(game.i18n.localize("PARAGON.Biography.SaveConflict"))}</p>`,
                  buttons: [
                    {
                      action: "keep",
                      label: game.i18n.localize("PARAGON.Biography.KeepEditing"),
                      default: true,
                    },
                    {
                      action: "discard",
                      label: game.i18n.localize("PARAGON.Biography.DiscardAndReload"),
                    },
                  ],
                  rejectClose: false,
                });
              } else {
                ui.notifications?.warn(game.i18n.localize("PARAGON.Biography.SaveConflict"));
              }
              if (choice !== "discard") {
                if (editableEl && pm.open) editableEl.setAttribute("contenteditable", "true");
                return false;
              }
              // Discard draft: enrich latest stored text first, then close editor and reset local value/preview synchronously
              const latestVal = foundry.utils.getProperty(this.document, pm.name) ?? "";
              const enriched = await enrichBioHTML(latestVal, this.document);
              this.#deferredRender = true;
              if (pm.isConnected && pm.open && typeof pm.save === "function") {
                this.#closingEditors.add(pm);
                try {
                  pm.save();
                } finally {
                  this.#closingEditors.delete(pm);
                }
              }
              if (pm.isConnected && !pm.open && !pm.classList.contains("active")) {
                pm.value = latestVal;
                this.#editorBaselines.set(pm, { raw: latestVal, serialized: latestVal });
                const previewEl = pm.querySelector(".editor-content");
                if (previewEl) {
                  previewEl.innerHTML = enriched
                    || `<p class="paragon-bio-placeholder">${foundry.utils.escapeHTML(game.i18n.localize("PARAGON.Biography.EmptyEditor"))}</p>`;
                }
              }
              return true;
            }
            if (snapshot !== currentVal) {
              await this.document.update({ [pm.name]: snapshot });
            }
            this.#editorBaselines.set(pm, { raw: snapshot, serialized: snapshot });
          }

          // Only close if the editor's draft still matches the persisted snapshot
          if ((pm.value ?? "") !== snapshot) {
            if (editableEl && pm.open) editableEl.setAttribute("contenteditable", "true");
            return false;
          }
          if (pm.isConnected && pm.open && typeof pm.save === "function") {
            this.#closingEditors.add(pm);
            try {
              pm.save();
            } finally {
              this.#closingEditors.delete(pm);
            }
          }
          return true;
        } catch (err) {
          ui.notifications?.error(err?.message || String(err));
          if (editableEl && pm.open) editableEl.setAttribute("contenteditable", "true");
          return false;
        }
      })
      .finally(() => {
        if (this.#editorSaves.get(pm) === run) this.#editorSaves.delete(pm);
      });

    this.#editorSaves.set(pm, run);
    return run;
  }

  async #flushOpenEditors() {
    if (!this.element || !this.isEditable) return true;
    if (this.#pendingFieldSave) {
      const fieldOk = await this.#pendingFieldSave;
      if (!fieldOk) return false;
    }
    const detailFields = this.element.querySelectorAll(".paragon-bio-detail input[name], .paragon-bio-detail textarea[name]");
    for (const field of detailFields) {
      if (field.disabled || !field.name) continue;
      const baseline = field.dataset.paragonBaseline ?? String(foundry.utils.getProperty(this.document, field.name) ?? "");
      if (field.value === baseline) continue;
      const submitted = field.value;
      this.#bioDetailSavesInFlight += 1;
      try {
        await this.document.update({ [field.name]: submitted });
        field.dataset.paragonBaseline = String(submitted ?? "");
      } catch (err) {
        ui.notifications?.error(err?.message || String(err));
        return false;
      } finally {
        this.#bioDetailSavesInFlight = Math.max(0, this.#bioDetailSavesInFlight - 1);
      }
    }
    while (true) {
      const openEditors = [...this.element.querySelectorAll("prose-mirror[name]")].filter(
        (pm) => pm.open || pm.hasAttribute("open") || pm.classList.contains("active"),
      );
      if (!openEditors.length) break;
      for (const pm of openEditors) {
        if (!pm.classList.contains("active")) return false;
        const saved = await this.#persistAndCloseEditor(pm);
        if (!saved) return false;
      }
    }
    if (this.#hasOpenEditor()) return false;
    this.#deferredRender = false;
    return true;
  }

  async #runWithEditorFlush(action, fallbackResult = undefined) {
    if (this.#flushingEditors) return fallbackResult;
    this.#flushingEditors = true;
    try {
      if (!(await this.#flushOpenEditors())) return fallbackResult;
      return await action();
    } finally {
      this.#flushingEditors = false;
    }
  }

  static async #onSwitchTab(event, target) {
    const tabId = target.dataset.tab;
    if (!tabId || tabId === this.#activeTab) return;
    await this.#runWithEditorFlush(async () => {
      this.#activeTab = tabId;
      await this.render({ force: true });
    });
  }

  static async #onSwitchSubtab(event, target) {
    const subtabId = target.dataset.subtab;
    if (!subtabId || (this.#activeTab === "character" && subtabId === this.#activeSubtab)) return;
    await this.#runWithEditorFlush(async () => {
      this.#activeTab = "character";
      this.#activeSubtab = subtabId;
      await this.render({ force: true });
    });
  }

  static async #onSelectBioNote(event, target) {
    const noteKey = target.dataset.note;
    if (!noteKey || noteKey === this.#activeBioNote) return;
    const disableJournal = Boolean(getT20Setting("disableJournal", false));
    const allowed = disableJournal
      ? ["bio", "quickNotes"]
      : ["bio", "diario", ...BIO_NOTE_KEYS.map((n) => n.key), "quickNotes"];
    if (!allowed.includes(noteKey)) return;
    await this.#runWithEditorFlush(async () => {
      this.#activeBioNote = noteKey;
      await this.render({ force: true });
    });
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

  static #onInspectAbility(_event, target) {
    const key = target.dataset.ability;
    if (!key) return;
    const anchor = target.closest(".paragon-vability-row")?.querySelector(".paragon-vability-mod") ?? target;
    this.#openOrPinStatBreakdown(anchor, `ability:${key}`, {
      focusClose: true,
      returnFocusEl: target,
      returnFocusSelector: `button[data-action='inspectAbility'][data-ability='${CSS.escape(key)}']`,
    });
  }

  static async #onRollSkill(event, target) {
    const key = target.dataset.skill;
    if (!key || typeof this.document.rollPericia !== "function") return;
    await this.document.rollPericia(key, { event });
  }

  static #onInspectSkill(_event, target) {
    const key = target.dataset.skill;
    if (!key) return;
    const origin = target.dataset.statOrigin;
    const anchor = (target.previousElementSibling?.matches("[data-stat-key]") ? target.previousElementSibling : null)
      ?? target.closest(".paragon-skill-row")?.querySelector(".paragon-skill-total")
      ?? target;
    const originSel = origin ? `[data-stat-origin='${CSS.escape(origin)}']` : "";
    this.#openOrPinStatBreakdown(anchor, `skill:${key}`, {
      focusClose: true,
      returnFocusEl: target,
      returnFocusSelector: `button[data-action='inspectSkill'][data-skill='${CSS.escape(key)}']${originSel}`,
    });
  }

  static async #onRollItem(event, target) {
    const itemId = target.closest("[data-item-id]")?.dataset.itemId;
    const item = this.document.items.get(itemId);
    if (!item || typeof item.roll !== "function") return;
    await item.roll({ event });
  }

  /** Directly unequip an equipped weapon/item without cycling Adaptável hands. */
  static async #onUnequipItem(event, target) {
    if (!this.isEditable) return;
    const item = this.#getItemFromTarget(target);
    if (!item) return;
    await this.#unequipItem(item);
  }

  /** Native-faithful T20 1.6.7 equip toggle respecting slot limits & Adaptável cycling. */
  static async #onToggleEquip(event, target) {
    if (!this.isEditable) return;
    const itemId = target.closest("[data-item-id]")?.dataset.itemId;
    const item = this.document.items.get(itemId);
    if (!item || !["arma", "equipamento"].includes(item.type)) return;

    const actor = this.document;
    const currentlyEquipped = isItemEquipped(item);
    const updates = [];

    if (usesEquipmentSlots()) {
      const rawHandLimit = Math.floor(Number(actor.system?.equipamentos?.limiteEmpunhado));
      const handLimit = Number.isFinite(rawHandLimit) && rawHandLimit >= 1 ? rawHandLimit : 2;
      const rawWornLimit = Math.floor(Number(actor.system?.equipamentos?.limiteVestido));
      const wornLimit = Number.isFinite(rawWornLimit) && rawWornLimit >= 1 ? rawWornLimit : DEFAULT_WORN_LIMIT;
      const allEquippable = actor.items.filter((i) => ["arma", "equipamento"].includes(i.type));

      // Adaptável weapon cycles: unequipped -> 1 hand (1.1) -> 2 hands (12.1, only if handLimit >= 2) -> unequipped
      if (currentlyEquipped && isAdaptableWeapon(item) && handLimit >= 2 && item.system?.equipado2?.slot !== 12.1) {
        for (const other of allEquippable) {
          if (other.id !== item.id && [1.1, 2.1, 12.1].includes(other.system?.equipado2?.slot)) {
            updates.push({
              _id: other.id,
              "system.equipado2.slot": 0,
              "system.equipado": other.type === "arma" ? 0 : false,
            });
          }
        }
        updates.push({ _id: item.id, "system.equipado2.slot": 12.1, "system.equipado": 2 });
      } else if (currentlyEquipped) {
        updates.push({
          _id: item.id,
          "system.equipado2.slot": 0,
          "system.equipado": item.type === "arma" ? 0 : false,
        });
      } else if (isHandItem(item)) {
        const twoHanded = isTwoHandedWeapon(item);
        if (twoHanded && handLimit < 2) {
          ui.notifications?.warn(game.i18n.localize("PARAGON.Notifications.NotEnoughHands"));
          return;
        }
        let targetSlot;
        let conflictingSlots = [];

        if (twoHanded) {
          targetSlot = 12.1;
          conflictingSlots = [1.1, 2.1, 12.1];
        } else {
          const occupied = new Set(allEquippable.map((i) => i.system?.equipado2?.slot));
          const allHandSlots = Array.from({ length: handLimit }, (_, idx) => idx + 1.1);
          const preferredOrder = isShieldItem(item) && handLimit >= 2
            ? [2.1, 1.1, ...allHandSlots.slice(2)]
            : allHandSlots;
          const freeSlot = preferredOrder.find((s) => !occupied.has(s));
          targetSlot = freeSlot ?? preferredOrder[0];
          conflictingSlots = [targetSlot, 12.1];
        }

        for (const other of allEquippable) {
          if (other.id !== item.id && conflictingSlots.includes(other.system?.equipado2?.slot)) {
            updates.push({
              _id: other.id,
              "system.equipado2.slot": 0,
              "system.equipado": other.type === "arma" ? 0 : false,
            });
          }
        }
        updates.push({
          _id: item.id,
          "system.equipado2.slot": targetSlot,
          "system.equipado": item.type === "arma" ? (twoHanded ? 2 : 1) : true,
        });
      } else {
        // Body / Worn slot (n.2), strictly bounded by limiteVestido
        const allEquip = actor.itemTypes.equipamento ?? [];
        if (isArmorItem(item)) {
          for (const other of allEquip) {
            if (other.id !== item.id && isArmorItem(other) && Number(other.system?.equipado2?.slot) > 0) {
              updates.push({ _id: other.id, "system.equipado2.slot": 0, "system.equipado": false });
            }
          }
        }
        const usedBodyIndices = new Set(
          allEquip
            .filter((i) => !updates.some((u) => u._id === i.id) && Number(i.system?.equipado2?.slot) > 0)
            .filter((i) => Math.round(((Number(i.system.equipado2.slot) || 0) % 1) * 10) === 2)
            .map((i) => Math.floor(i.system.equipado2.slot)),
        );
        let nextIndex = null;
        for (let idx = 1; idx <= wornLimit; idx++) {
          if (!usedBodyIndices.has(idx)) {
            nextIndex = idx;
            break;
          }
        }
        if (nextIndex === null) {
          ui.notifications?.warn(
            game.i18n.format("PARAGON.Notifications.WornLimitReached", { limit: wornLimit }),
          );
          return;
        }
        updates.push({
          _id: item.id,
          "system.equipado2.slot": nextIndex + 0.2,
          "system.equipado": true,
        });
      }
    } else if (item.type === "arma") {
      // Legacy weapon cycle: Adaptável cycles 0 -> 1 -> 2 -> 0; others toggle 0 <-> 1 (or 2 for duas mãos)
      const currentStep = Number(item.system?.equipado) || 0;
      let nextStep;
      if (isAdaptableWeapon(item)) {
        nextStep = currentStep === 0 ? 1 : currentStep === 1 ? 2 : 0;
      } else {
        nextStep = currentlyEquipped ? 0 : isTwoHandedWeapon(item) ? 2 : 1;
      }
      updates.push({ _id: item.id, "system.equipado": nextStep });
    } else {
      const nextEquipped = !currentlyEquipped;
      updates.push({ _id: item.id, "system.equipado": nextEquipped });
      const exclusive = ["leve", "pesada", "escudo"];
      if (nextEquipped && exclusive.includes(item.system?.tipo)) {
        for (const other of actor.itemTypes.equipamento ?? []) {
          if (other.id === item.id || !other.system?.equipado) continue;
          const sameKind = other.system?.tipo === item.system?.tipo;
          const bothArmor = isArmorItem(other) && isArmorItem(item);
          if (sameKind || bothArmor) {
            updates.push({ _id: other.id, "system.equipado": false });
          }
        }
      }
    }

    if (updates.length) await actor.updateEmbeddedDocuments("Item", updates);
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
    if (typeof item.deleteDialog === "function") {
      await item.deleteDialog();
    } else {
      await item.delete();
    }
  }

  static async #onCreateItem() {
    if (!this.isEditable) return;
    const filterConfigs = {
      arma: { type: "arma" },
      armor: { type: "equipamento", system: { tipo: "leve" } },
      wearable: { type: "equipamento", system: { tipo: "acessorio" } },
      consumivel: { type: "consumivel" },
      tesouro: { type: "tesouro" },
      all: { type: "equipamento", system: { tipo: "acessorio" } },
    };
    const cfg = filterConfigs[this.#inventoryFilter] || filterConfigs.all;
    const [created] = await this.document.createEmbeddedDocuments("Item", [
      {
        name: game.i18n.localize("PARAGON.Inventory.NewItem"),
        ...cfg,
      },
    ]);
    created?.sheet?.render(true);
  }

  static #onOpenRace() {
    this.document.itemTypes.race?.[0]?.sheet?.render(true);
  }

  /** Open T20's native TraitSelector modal for proficiencies, immunities, senses, and languages. */
  static #onOpenTraitSelector(event, target) {
    if (!this.isEditable) return;
    const TraitSelector = globalThis.tormenta20?.applications?.TraitSelector;
    const optionsKey = target.dataset.options;
    const targetPath = target.dataset.target;
    if (!TraitSelector || !optionsKey || !targetPath) return;

    let choices;
    const statusList = Array.isArray(CONFIG.statusEffects)
      ? CONFIG.statusEffects
      : Object.values(CONFIG.statusEffects ?? {});
    if (optionsKey === "conditionTypes" && statusList.length && CONFIG.T20?.effectTypes) {
      choices = {};
      for (const status of statusList) {
        const category = status.category;
        if (category && category in CONFIG.T20.effectTypes) {
          if (!choices[category]) {
            choices[category] = {
              label: CONFIG.T20.effectTypes[category],
              choices: {},
            };
          }
          choices[category].choices[status.id] = status.name;
        } else {
          choices[status.id] = { label: status.name, choices: [] };
        }
      }
    } else {
      choices = CONFIG.T20?.[optionsKey];
    }

    if (!choices) return;
    new TraitSelector(this.document, {
      name: targetPath,
      id: optionsKey,
      title: target.dataset.title || target.textContent?.trim() || optionsKey,
      choices,
    }).render(true);
  }

  /** Native Foundry v14 DialogV2 editor for T20 damage resistances (RD, exception, immunity, vulnerability, per die). */
  static async #onOpenResistanceConfig() {
    if (!this.isEditable) return;
    if (this.#resistanceDialog?.rendered) {
      this.#resistanceDialog.bringToFront?.();
      return;
    }

    const damageTypes = CONFIG.T20?.damageTypes ?? {};
    const keys = Object.keys(damageTypes);
    if (!keys.length) return;

    const sourceRes = foundry.utils.getProperty(this.document._source, "system.tracos.resistencias") ?? {};
    const initialSnapshot = {};
    const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));

    const rowsHtml = keys
      .map((k) => {
        const label = game.i18n.localize(damageTypes[k] || k);
        const cur = sourceRes[k] ?? {};
        const base = Number(cur.base) || 0;
        const exc = Number(cur.excecao) || 0;
        const imu = Boolean(cur.imunidade);
        const vuln = Boolean(cur.vulnerabilidade);
        const perDie = Boolean(cur.danoPorDado);
        initialSnapshot[k] = { base, excecao: exc, imunidade: imu, vulnerabilidade: vuln, danoPorDado: perDie };
        return `
          <tr>
            <td class="paragon-res-name">${esc(label)}</td>
            <td class="paragon-res-num">
              <input type="number" name="res.${esc(k)}.base" value="${base}" min="0" step="1" />
            </td>
            <td class="paragon-res-num">
              <input type="number" name="res.${esc(k)}.excecao" value="${exc}" min="0" step="1" />
            </td>
            <td class="paragon-res-chk">
              <input type="checkbox" name="res.${esc(k)}.imunidade" ${imu ? "checked" : ""} />
            </td>
            <td class="paragon-res-chk">
              <input type="checkbox" name="res.${esc(k)}.vulnerabilidade" ${vuln ? "checked" : ""} />
            </td>
            <td class="paragon-res-chk">
              <input type="checkbox" name="res.${esc(k)}.danoPorDado" ${perDie ? "checked" : ""} />
            </td>
          </tr>`;
      })
      .join("");

    const perDieTitle = game.i18n.localize("PARAGON.Traits.ResPerDie");
    const content = `
      <div class="paragon-res-table-wrap">
        <table class="paragon-res-table">
          <thead>
            <tr>
              <th>${esc(game.i18n.localize("PARAGON.Traits.ResType"))}</th>
              <th>${esc(game.i18n.localize("PARAGON.Traits.ResBase"))}</th>
              <th>${esc(game.i18n.localize("PARAGON.Traits.ResException"))}</th>
              <th>${esc(game.i18n.localize("PARAGON.Traits.ResImmune"))}</th>
              <th>${esc(game.i18n.localize("PARAGON.Traits.ResVulnerable"))}</th>
              <th title="${esc(perDieTitle)}"><i class="fa-solid fa-dice" aria-label="${esc(perDieTitle)}"></i></th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>`;

    const parseNonNegInt = (el) => {
      if (!el) return { ok: true, value: 0 };
      if (el.validity?.badInput) {
        el.reportValidity?.();
        return { ok: false, value: 0 };
      }
      const raw = el.value.trim();
      if (raw === "") return { ok: true, value: 0 };
      const num = Number(raw);
      if (!Number.isFinite(num) || num < 0 || !Number.isInteger(num)) {
        el.reportValidity?.();
        return { ok: false, value: 0 };
      }
      return { ok: true, value: num };
    };

    const DialogV2 = foundry.applications.api.DialogV2;
    const dialog = new DialogV2({
      classes: ["paragon-dialog"],
      window: { title: `${game.i18n.localize("PARAGON.Traits.ResistancesTitle")}: ${this.document.name}` },
      position: { width: 490 },
      form: { closeOnSubmit: false },
      content,
      buttons: [
        {
          action: "save",
          label: game.i18n.localize("PARAGON.Actions.Confirm"),
          default: true,
          callback: async (event, button, dlg) => {
            const form = button.form;
            const updates = {};
            for (const k of keys) {
              const baseRes = parseNonNegInt(form.elements[`res.${k}.base`]);
              if (!baseRes.ok) return;
              const excRes = parseNonNegInt(form.elements[`res.${k}.excecao`]);
              if (!excRes.ok) return;
              const nextImu = Boolean(form.elements[`res.${k}.imunidade`]?.checked);
              const nextVuln = Boolean(form.elements[`res.${k}.vulnerabilidade`]?.checked);
              const nextPerDie = Boolean(form.elements[`res.${k}.danoPorDado`]?.checked);
              const init = initialSnapshot[k];
              if (baseRes.value !== init.base) updates[`system.tracos.resistencias.${k}.base`] = baseRes.value;
              if (excRes.value !== init.excecao) updates[`system.tracos.resistencias.${k}.excecao`] = excRes.value;
              if (nextImu !== init.imunidade) updates[`system.tracos.resistencias.${k}.imunidade`] = nextImu;
              if (nextVuln !== init.vulnerabilidade) updates[`system.tracos.resistencias.${k}.vulnerabilidade`] = nextVuln;
              if (nextPerDie !== init.danoPorDado) updates[`system.tracos.resistencias.${k}.danoPorDado`] = nextPerDie;
            }
            try {
              if (Object.keys(updates).length) await this.document.update(updates);
              await dlg.close();
            } catch (err) {
              ui.notifications?.error(err?.message || String(err));
            }
          },
        },
        {
          action: "cancel",
          label: game.i18n.localize("PARAGON.Actions.Cancel"),
          callback: async (event, button, dlg) => {
            await dlg.close();
          },
        },
      ],
    });

    this.#resistanceDialog = dialog;
    dialog.addEventListener("close", () => {
      if (this.#resistanceDialog === dialog) this.#resistanceDialog = null;
    }, { once: true });
    dialog.render(true);
  }

  /** Open T20's native ResourceConfig modal (level/PV/PM attributes & manual toggle). */
  static #onOpenResourceConfig() {
    if (!this.isEditable) return;
    const ResourceConfig = globalThis.tormenta20?.applications?.ResourceConfig;
    if (!ResourceConfig) return;
    new ResourceConfig(this.document).render(true);
  }

  /** Remove the macro bound to one of the 10 Foundry hotbar slots. */
  static async #onClearHotbarSlot(event, target) {
    if (ui.hotbar?.locked) return;
    const slotNum = Number(target.closest("[data-hotbar-slot]")?.dataset.hotbarSlot);
    if (!slotNum) return;
    await game.user.assignHotbarMacro(null, slotNum);
  }

  static async #onAdjustResource(event, target) {
    if (!this.isEditable) return;
    const resource = target.dataset.resource;
    const delta = Number(target.dataset.delta) || 0;
    if (!["pv", "pm"].includes(resource) || !delta) return;

    if (resource === "pv") {
      await this.document.modifyTokenAttribute("attributes.pv", delta, true, true);
      return;
    }
    // Update PM directly without spamming chat cards: deduct temp PM first on spend, clamp to [0, max]
    const pm = this.document.system?.attributes?.pm ?? {};
    const current = Number(pm.value) || 0;
    const temp = Math.max(0, Number(pm.temp) || 0);
    const max = Math.max(0, Number(pm.max) || 0);

    if (delta < 0) {
      const spend = Math.abs(delta);
      const fromTemp = Math.min(temp, spend);
      const remaining = spend - fromTemp;
      await this.document.update({
        "system.attributes.pm.temp": temp - fromTemp,
        "system.attributes.pm.value": Math.max(0, Math.min(max, current - remaining)),
      });
    } else {
      await this.document.update({
        "system.attributes.pm.value": Math.max(0, Math.min(max, current + delta)),
      });
    }
  }

  static async #onOpenRest() {
    const RestDialog = globalThis.tormenta20?.applications?.RestConfigDialog;
    if (RestDialog?.create) {
      await RestDialog.create([this.document]);
      return;
    }
    ui.notifications?.warn(game.i18n.localize("PARAGON.Notifications.RestUnavailable"));
  }

  static async #onToggleEffect(event, target) {
    if (!this.isEditable) return;
    const effectUuid = target.closest("[data-effect-uuid]")?.dataset.effectUuid;
    const effect = await this.#resolveApplicableEffect(effectUuid);
    if (!effect || effect.isSuppressed || !effect.parent?.isOwner) return;
    await effect.update({ disabled: !effect.disabled });
  }

  static async #onToggleEffectAutomatic(event, target) {
    if (!this.isEditable) return;
    const effectUuid = target.closest("[data-effect-uuid]")?.dataset.effectUuid;
    const effect = await this.#resolveApplicableEffect(effectUuid);
    if (!effect || effect.isSuppressed || effect.disabled || !effect.system?.onuse || !effect.parent?.isOwner) return;
    await effect.update({ "system.abilityUse.automatic": !effect.system?.abilityUse?.automatic });
  }

  static async #onEditEffect(event, target) {
    if (!this.isEditable) return;
    const effectUuid = target.closest("[data-effect-uuid]")?.dataset.effectUuid;
    const effect = await this.#resolveApplicableEffect(effectUuid);
    if (!effect || !effect.parent?.isOwner) return;
    effect.sheet?.render(true);
  }

  static async #onDeleteEffect(event, target) {
    if (!this.isEditable) return;
    const effectUuid = target.closest("[data-effect-uuid]")?.dataset.effectUuid;
    const effect = await this.#resolveApplicableEffect(effectUuid);
    if (!effect || effect.parent?.uuid !== this.document.uuid || !effect.parent?.isOwner) return;
    if (typeof effect.deleteDialog === "function") {
      await effect.deleteDialog();
    } else {
      await effect.delete();
    }
  }

  static async #onOpenEffectSource(event, target) {
    const effectUuid = target.closest("[data-effect-uuid]")?.dataset.effectUuid;
    const effect = await this.#resolveApplicableEffect(effectUuid);
    if (!effect?.parent || effect.parent.documentName !== "Item") return;
    effect.parent.sheet?.render(true);
  }

  static async #onCreateEffect(event, target) {
    if (!this.isEditable) return;
    const sectionType = target?.dataset?.effectType || "temporary";
    await openActiveEffectWizard(this.document, sectionType);
  }

  static #onSetEffectsFilter(event, target) {
    const filter = target?.dataset?.filter;
    if (!filter || filter === this.#effectsFilter) return;
    this.#effectsFilter = filter;
    this.render();
  }

  static #onToggleEffectSection(event, target) {
    if ((this.#searchTerms.effects || "").trim()) return;
    const section = target?.dataset?.section;
    if (!section || !Object.hasOwn(this.#effectsCollapsed, section)) return;
    this.#effectsCollapsed[section] = !this.#effectsCollapsed[section];
    this.render();
  }

  static #onToggleCombatConditions() {
    this.#combatConditionsCollapsed = !this.#combatConditionsCollapsed;
    this.render();
  }

  static async #onFocusStageEntry(event, target) {
    const navType = target?.dataset?.navType;
    const navId = target?.dataset?.navId;
    if (!navType || !navId) return;

    await this.#runWithEditorFlush(async () => {
      if (navType === "status") {
        this.#combatConditionsCollapsed = false;
        this.#focusTarget = { type: "status", id: navId };
        this.#activeTab = "character";
        this.#activeSubtab = "combat";
        await this.render({ force: true });
        return;
      }

      if (navType === "effect") {
        this.#searchTerms.effects = "";
        this.#effectsFilter = "all";
        const model = buildEffectsModel(this.document, { editable: this.isEditable });
        const targetEntry = model.all.find((e) => e.uuid === navId);
        const targetSec = targetEntry?.visualSection || "active";
        if (Object.hasOwn(this.#effectsCollapsed, targetSec)) {
          this.#effectsCollapsed[targetSec] = false;
        }
        this.#focusTarget = { type: "effect", uuid: navId };
        this.#activeTab = "character";
        this.#activeSubtab = "effects";
        await this.render({ force: true });
      }
    });
  }

  static async #onOpenActiveEffectsTab(event, target) {
    await this.#runWithEditorFlush(async () => {
      if (target?.dataset?.overflowTarget === "combat") {
        this.#combatConditionsCollapsed = false;
        this.#activeTab = "character";
        this.#activeSubtab = "combat";
        await this.render({ force: true });
        return;
      }
      this.#searchTerms.effects = "";
      this.#effectsFilter = "active";
      this.#effectsCollapsed.active = false;
      this.#activeTab = "character";
      this.#activeSubtab = "effects";
      await this.render({ force: true });
    });
  }

  static async #onEndSceneEffects() {
    if (!this.isEditable || !game.user?.isGM) return;
    if (this.#endSceneDialog?.rendered) {
      this.#endSceneDialog.bringToFront();
      return;
    }

    const model = buildEffectsModel(this.document, { editable: this.isEditable });
    const list = model.sceneEndActorEffects;
    if (!list.length) {
      ui.notifications?.info(game.i18n.localize("PARAGON.Effects.EndSceneNone"));
      return;
    }

    const DialogV2 = foundry.applications?.api?.DialogV2;
    if (!DialogV2) return;

    const esc = (s) => foundry.utils.escapeHTML(String(s ?? ""));
    const itemsHTML = list
      .map((ef) => `<li><img src="${esc(ef.img)}" alt="" /><span>${esc(ef.name)}</span></li>`)
      .join("");
    const itemNoteHTML = model.sceneEndItemEffectCount > 0
      ? `<p class="paragon-end-scene-note">${esc(game.i18n.format("PARAGON.Effects.EndSceneItemNote", { count: model.sceneEndItemEffectCount }))}</p>`
      : "";

    const content = `<div class="paragon-end-scene-dialog">
      <p>${esc(game.i18n.localize("PARAGON.Effects.EndScenePrompt"))}</p>
      <ul class="paragon-end-scene-list">${itemsHTML}</ul>
      ${itemNoteHTML}
    </div>`;

    const candidateUuids = list.map((ef) => ef.uuid);
    let confirmed = false;
    const dialog = new DialogV2({
      window: {
        title: game.i18n.localize("PARAGON.Effects.EndSceneTitle"),
        icon: "fa-solid fa-hourglass-end",
      },
      classes: ["paragon-dialog"],
      content,
      buttons: [
        {
          action: "confirm",
          label: game.i18n.localize("PARAGON.Effects.EndSceneConfirm"),
          default: true,
          callback: async () => {
            if (confirmed) return;
            confirmed = true;
            const idsToDelete = [];
            for (const uuid of candidateUuids) {
              const live = await this.#resolveApplicableEffect(uuid);
              if (isSceneEndActorEffect(live, this.document)) {
                idsToDelete.push(live.id);
              }
            }
            if (idsToDelete.length) {
              await this.document.deleteEmbeddedDocuments("ActiveEffect", idsToDelete);
            }
          },
        },
        {
          action: "cancel",
          label: game.i18n.localize("PARAGON.Actions.Cancel"),
        },
      ],
    });

    this.#endSceneDialog = dialog;
    dialog.addEventListener("close", () => {
      if (this.#endSceneDialog === dialog) this.#endSceneDialog = null;
    }, { once: true });
    dialog.render(true);
  }

  static async #onToggleCondition(event, target) {
    if (!this.isEditable) return;
    const statusId = target.dataset.statusId;
    if (!statusId || this.#pendingStatuses.has(statusId)) return;
    if (typeof this.document.toggleStatusEffect !== "function") return;

    const manualEffect = findManualConditionEffect(this.document, statusId);

    // Condition backed by an external effect (active, disabled, or suppressed) is read-only here
    if (!manualEffect && (this.document.statuses?.has(statusId) || hasExternalConditionEffect(this.document, statusId))) {
      return;
    }

    this.#pendingStatuses.add(statusId);
    try {
      if (manualEffect) {
        await manualEffect.delete();
      } else {
        const created = await this.document.toggleStatusEffect(statusId, { active: true });
        if (created && typeof created.setFlag === "function") {
          await created.setFlag(MODULE_ID, "manualCondition", true);
        }
      }
    } finally {
      this.#pendingStatuses.delete(statusId);
    }
  }

  static #onSetSkillsFilter(event, target) {
    const filter = target.dataset.filter;
    if (!filter || filter === this.#skillsFilter) return;
    this.#skillsFilter = filter;
    this.render();
  }

  static #onToggleSkillsEdit() {
    this.#skillsEditMode = !this.#skillsEditMode;
    this.render();
  }

  static async #onToggleSkillTraining(event, target) {
    if (!this.isEditable) return;
    const key = target.dataset.skill;
    const sk = this.document.system?.pericias?.[key];
    if (!sk) return;
    await this.document.update({ [`system.pericias.${key}.treinado`]: !sk.treinado });
  }

  static async #onCreateOficio() {
    if (!this.isEditable) return;
    const input = this.element?.querySelector("#paragon-oficio-input");
    let rawLabel = input?.value?.trim() || "";
    if (!rawLabel) return;

    const oficioPrefix = game.i18n.localize("T20.SkillOfic");
    const label = rawLabel.toLowerCase().includes(oficioPrefix.toLowerCase())
      ? rawLabel
      : `${oficioPrefix}: ${rawLabel}`;

    const pericias = this.document.system?.pericias ?? {};
    const used = new Set(
      Object.keys(pericias)
        .filter((k) => /^ofi[1-9]$/.test(k))
        .map((k) => Number(k.slice(3))),
    );
    const nextNum = [1, 2, 3, 4, 5, 6, 7, 8, 9].find((n) => !used.has(n));
    if (!nextNum) {
      ui.notifications?.warn(game.i18n.localize("PARAGON.Skills.OficioLimit"));
      return;
    }

    await this.document.update({
      [`system.pericias.ofi${nextNum}`]: {
        label,
        custom: true,
        atributo: "int",
        st: true,
        treinado: 1,
        outros: 0,
      },
    });
  }

  static async #onDeleteCustomSkill(event, target) {
    if (!this.isEditable) return;
    const key = target.dataset.skill;
    if (!key || !this.document.system?.pericias?.[key]) return;
    const ForcedDeletion = foundry.data?.operators?.ForcedDeletion;
    if (ForcedDeletion) {
      await this.document.update({ system: { pericias: { [key]: new ForcedDeletion() } } });
    } else {
      await this.document.update({ [`system.pericias.-=${key}`]: null });
    }
  }

  static #onSetPowersCategory(event, target) {
    const category = target.dataset.category;
    if (!category || category === this.#powersCategory) return;
    this.#powersCategory = category;
    this.render();
  }

  static #onTogglePowerGroup(event, target) {
    if ((this.#searchTerms.powers || "").trim()) return;
    const key = target?.dataset?.group;
    if (!key) return;
    if (this.#powersCollapsed.has(key)) this.#powersCollapsed.delete(key);
    else this.#powersCollapsed.add(key);
    this.render();
  }

  static async #onCreatePower() {
    if (!this.isEditable) return;
    const tipo = this.#powersCategory !== "all" ? this.#powersCategory : "geral";
    const [created] = await this.document.createEmbeddedDocuments("Item", [
      {
        name: game.i18n.localize("PARAGON.Powers.NewPower"),
        type: "poder",
        system: { tipo },
      },
    ]);
    created?.sheet?.render(true);
  }

  static #onSetSpellsCircle(event, target) {
    const circle = target.dataset.circle;
    if (!circle || circle === this.#spellsCircle) return;
    this.#spellsCircle = circle;
    this.render();
  }

  static #onToggleSpellsPreparedFilter() {
    this.#spellsPreparedOnly = !this.#spellsPreparedOnly;
    this.render();
  }

  static #onToggleSpellsFavoriteFilter() {
    this.#spellsFavoritesOnly = !this.#spellsFavoritesOnly;
    this.render();
  }

  static async #onCreateSpell(event, target) {
    if (!this.isEditable) return;
    const circle = Math.max(1, Math.min(5, Number(target.dataset.circle) || 1));
    const custo = SPELL_CIRCLE_COSTS[circle] ?? 1;
    const castAttr = this.document.system?.attributes?.conjuracao || "";
    const [created] = await this.document.createEmbeddedDocuments("Item", [
      {
        name: game.i18n.localize("PARAGON.Spells.NewSpell"),
        type: "magia",
        system: {
          circulo: circle,
          ativacao: { custo },
          ...(castAttr ? { resistencia: { atributo: castAttr } } : {}),
        },
      },
    ]);
    created?.sheet?.render(true);
  }

  static async #onToggleSpellPrepared(event, target) {
    if (!this.isEditable) return;
    const itemId = target.closest("[data-item-id]")?.dataset.itemId;
    const item = this.document.items.get(itemId);
    if (!item || item.type !== "magia") return;
    await item.update({ "system.preparada": !item.system?.preparada });
  }

  static async #onToggleSpellFavorite(event, target) {
    if (!this.isEditable) return;
    const itemId = target.closest("[data-item-id]")?.dataset.itemId;
    const actor = this.document;
    const item = actor.items.get(itemId);
    if (!item || item.type !== "magia") return;
    const queueKey = actor.uuid || actor.id;
    const prev = favoriteToggleQueues.get(queueKey) ?? Promise.resolve();
    const nextRun = prev
      .catch(() => {})
      .then(async () => {
        const liveItem = actor.items.get(itemId);
        if (!liveItem || liveItem.type !== "magia") return;
        const validSpellIds = new Set((actor.itemTypes.magia ?? []).map((m) => m.id));
        const raw = actor.getFlag(MODULE_ID, "favoriteSpells");
        const next = new Set(
          (Array.isArray(raw) ? raw.map(String) : []).filter((id) => validSpellIds.has(id)),
        );
        if (next.has(liveItem.id)) next.delete(liveItem.id);
        else next.add(liveItem.id);
        await actor.setFlag(MODULE_ID, "favoriteSpells", [...next]);
      })
      .finally(() => {
        if (favoriteToggleQueues.get(queueKey) === nextRun) {
          favoriteToggleQueues.delete(queueKey);
        }
      });
    favoriteToggleQueues.set(queueKey, nextRun);
    await nextRun;
  }

  static async #onSyncSpellDC() {
    if (!this.isEditable) return;
    const castAttr = this.document.system?.attributes?.conjuracao ?? "";
    const updates = (this.document.itemTypes.magia ?? []).map((m) => ({
      _id: m.id,
      "system.resistencia.atributo": castAttr,
    }));
    if (updates.length) await this.document.updateEmbeddedDocuments("Item", updates);
  }
}
