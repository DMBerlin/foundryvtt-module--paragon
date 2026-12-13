import {
  collectEffectChanges,
  formatSigned,
  getPreFinalDefenseAttrSnapshot,
  normalizeChangeMode,
  toFiniteNumber,
} from "./stat-breakdown.mjs";
import { humanizeChangeKey, ONUSE_KEY_LABELS } from "./effects.mjs";

export const SUPPORTED_BREAKDOWN_ITEM_TYPES = Object.freeze(["equipamento", "arma", "consumivel", "tesouro"]);

export const UPGRADE_CATEGORY_META = Object.freeze([
  { key: "curse", icon: "fa-solid fa-skull", prefixKey: "PARAGON.Tooltip.Upgrades.curse" },
  { key: "material", icon: "fa-solid fa-gem", prefixKey: "PARAGON.Tooltip.Upgrades.material" },
  { key: "improvement", icon: "fa-solid fa-hammer", prefixKey: null },
  { key: "enchantment", icon: "fa-solid fa-wand-sparkles", prefixKey: null },
  { key: "innovation", icon: "fa-solid fa-gear", prefixKey: null },
]);

const HOVER_ROW_CAP = 6;
const HOVER_DIAG_CAP = 2;

const DEFENSE_SUBTOTAL_KEYS = new Set([
  "system.attributes.defesa.base",
  "system.attributes.defesa.bonus",
  "system.attributes.defesa.outros",
  "system.attributes.defesa.condi",
]);

// T20 1.6.7 PROXY_KEYS (`tormenta20.mjs:8796-8804, 17040-17048`): wildcard `.*.` keys outside this set silently no-op
const T20_PROXY_KEYS = new Set([
  "system.atributos.*.value",
  "system.atributos.*.bonus",
  "system.pericias.*.bonus",
  "system.pericias.*.condi",
  "system.attributes.movement.*.value",
  "system.attributes.movement.*.base",
  "system.attributes.movement.*.bonus",
]);

const DEFAULT_LABELS = Object.freeze({
  "PARAGON.Header.Defense": "Defesa",
  "PARAGON.Tooltip.ArmorPenalty": "Penalidade",
  "PARAGON.Combat.Equipped": "Equipado",
  "PARAGON.Tooltip.Upgrades.curse": "Maldição",
  "PARAGON.Tooltip.Upgrades.material": "Material",
  "PARAGON.ItemBreakdown.Base": "base",
  "PARAGON.ItemBreakdown.DirectSubtotal": "Subtotal direto do item",
  "PARAGON.ItemBreakdown.PartialSubtotal": "Subtotal parcial (há modificadores não numéricos)",
  "PARAGON.ItemBreakdown.BaseIgnored": "Base ignorada (outra armadura/escudo ativo)",
  "PARAGON.ItemBreakdown.BeforeOnUse": "Antes dos efeitos ao usar",
  "PARAGON.ItemBreakdown.PenaltyWorsens": "piora a penalidade — comportamento padrão do T20",
  "PARAGON.ItemBreakdown.PenaltyWorsensIntent": "piora a penalidade — comportamento padrão do T20 (regras preveem redução)",
  "PARAGON.ItemBreakdown.PenaltyWorsensConditional": "ao aplicar, piora a penalidade — comportamento padrão do T20",
  "PARAGON.ItemBreakdown.NoChange": "sem alteração",
  "PARAGON.ItemBreakdown.OverwrittenByT20": "Sobrescrito pelo cálculo do T20",
  "PARAGON.ItemBreakdown.TemplateKey": "Não aplicado (chave modelo)",
  "PARAGON.ItemBreakdown.IndeterminateNote": "Inclui fórmula ou modo fora do subtotal isolado",
  "PARAGON.ItemBreakdown.HeavyCapPositive": "Armadura pesada limita {attr} a +{max} (atual {cur})",
  "PARAGON.ItemBreakdown.HeavyCapNegative": "Armadura pesada eleva {attr} negativo para +0 (atual {cur})",
  "PARAGON.ItemBreakdown.UnknownUpgrade": "Aprimoramento desconhecido",
  "PARAGON.ItemBreakdown.UnlinkedUpgrade": "Sem vínculo exato",
  "PARAGON.ItemBreakdown.IncompatibleType": "Tipo incompatível",
  "PARAGON.ItemBreakdown.LegacyUpgrade": "Legado",
  "PARAGON.ItemBreakdown.CustomEffect": "Personalizado",
  "PARAGON.ItemBreakdown.StateActive": "Ativo no personagem",
  "PARAGON.ItemBreakdown.StateOnEquip": "Ao equipar",
  "PARAGON.ItemBreakdown.StateSuppressed": "Suprimido",
  "PARAGON.ItemBreakdown.StateDisabled": "Desativado",
  "PARAGON.ItemBreakdown.StateUnownedPassive": "Passivo (ao portar)",
  "PARAGON.ItemBreakdown.StateNoTransfer": "Sem transferência passiva",
  "PARAGON.ItemBreakdown.StateNoNumericChanges": "Sem alterações numéricas",
  "PARAGON.ItemBreakdown.CardIncluded": "No card de uso",
  "PARAGON.ItemBreakdown.CardConditional": "Condicional no card de uso",
  "PARAGON.ItemBreakdown.OnUsePrechecked": "Pré-marcado",
  "PARAGON.ItemBreakdown.OnUseAutoOnce": "1× sem abrir o diálogo",
  "PARAGON.ItemBreakdown.OnUseOptional": "Opcional",
  "PARAGON.ItemBreakdown.OnUseThisItem": "Modifica este item",
  "PARAGON.ItemBreakdown.OnUseOtherUses": "Disponível em outros usos",
  "PARAGON.ItemBreakdown.OnUseUnequippedNote": "Oferecido pelo T20 mesmo desequipado",
  "PARAGON.ItemBreakdown.SectionDiagnostics": "Atenção",
  "PARAGON.ItemBreakdown.SectionEffects": "Aprimoramentos & Efeitos",
  "PARAGON.ItemBreakdown.SectionOnUse": "Ao usar",
  "PARAGON.ItemBreakdown.OverflowHint": "+{count} no painel fixado (T)",
  "PARAGON.ItemBreakdown.FactsQty": "Qtd",
  "PARAGON.ItemBreakdown.FactsSpaces": "Espaços",
  "PARAGON.ItemBreakdown.FactsUnitPrice": "un.",
  "PARAGON.HeroSummary.AttackBonus": "Ataque",
  "PARAGON.HeroSummary.BaseDamage": "Dano",
  "PARAGON.HeroSummary.Critical": "Crítico",
  "PARAGON.Tooltip.Range": "Alcance",
  "PARAGON.Tooltip.Execution": "Execução",
  "PARAGON.Tooltip.Duration": "Duração",
  "PARAGON.Header.PM": "PM",
});

const ABILITY_ABBR = Object.freeze({
  for: "For",
  des: "Des",
  con: "Con",
  int: "Int",
  sab: "Sab",
  car: "Car",
});

const ITEM_TYPE_TO_ONUSE_TYPE = Object.freeze({
  arma: "attack",
  equipamento: "equipment",
  consumivel: "consumable",
});

const ONUSE_TYPE_LABELS = Object.freeze({
  self: "Este item",
  attack: "Ataques",
  skill: "Perícias",
  spell: "Magias",
  power: "Poderes",
  equipment: "Equipamentos",
  consumable: "Consumíveis",
  ability: "Habilidades",
});

function defaultLocalize(key) {
  const fn = globalThis.game?.i18n?.localize;
  if (typeof fn === "function") {
    const res = fn.call(globalThis.game.i18n, key);
    if (res && res !== key) return res;
  }
  return Object.hasOwn(DEFAULT_LABELS, key) ? DEFAULT_LABELS[key] : key;
}

function toIterableValues(raw) {
  if (!raw) return [];
  if (raw instanceof Set) return [...raw];
  if (raw instanceof Map) return [...raw.values()];
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") return raw.trim() ? [raw.trim()] : [];
  if (typeof raw[Symbol.iterator] === "function") return [...raw];
  return [];
}

function toStringSet(raw) {
  const set = new Set();
  for (const v of toIterableValues(raw)) {
    const s = String(v ?? "").trim();
    if (s) set.add(s);
  }
  return set;
}

function normalizeText(label) {
  return String(label ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

function parseFiniteLiteral(raw) {
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  const s = String(raw ?? "").trim();
  if (!s) return null;
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * Literal mirror of T20 `prepareDefense` equipment truthiness check (`tormenta20.mjs:18731`).
 */
export function isItemEquippedForDefense(item, useEquipmentSlots = false) {
  if (!item || item.type !== "equipamento") return false;
  if (useEquipmentSlots) return Boolean(item.system?.equipado2?.slot);
  return Boolean(item.system?.equipado);
}

/**
 * Literal mirror of T20 `ItemT20#areEffectsSuppressed` (`tormenta20.mjs:6918-6925`).
 * Applies ONLY to `arma` and `equipamento`, using strict `=== 0` / `=== false` checks.
 */
export function isItemEffectSuppressedByEquip(item, useEquipmentSlots = false) {
  if (!item || (item.type !== "arma" && item.type !== "equipamento")) return false;
  if (useEquipmentSlots) return item.system?.equipado2?.slot === 0;
  const eq = item.system?.equipado;
  return eq === false || eq === 0;
}

/**
 * Literal mirror of T20 `prepareDefense` selection order (`tormenta20.mjs:18721-18741`).
 */
export function selectActorEquipmentForDefense(actor, useEquipmentSlots = false) {
  const rawEquip = Array.isArray(actor?.itemTypes?.equipamento)
    ? actor.itemTypes.equipamento
    : [...(actor?.items ?? [])].filter((i) => i?.type === "equipamento");
  const equipped = rawEquip.filter((i) => isItemEquippedForDefense(i, useEquipmentSlots));
  const armor = equipped.find((i) => i.system?.tipo === "leve" || i.system?.tipo === "pesada") ?? null;
  const shield = equipped.find((i) => i.system?.tipo === "escudo") ?? null;
  const accessories = equipped.filter((i) => !["leve", "pesada", "escudo"].includes(i.system?.tipo));
  return { armor, shield, accessories, equipped };
}

/**
 * Check if a change key is a T20 placeholder (`/\.\?+\./`) or an unsupported wildcard (`.*.`).
 */
export function isTemplateOrNoOpKey(key) {
  const k = String(key ?? "").trim();
  if (!k) return false;
  if (/\.\?+\./.test(k)) return true;
  if ((k.includes(".*.") || k.endsWith(".*")) && !T20_PROXY_KEYS.has(k)) return true;
  return false;
}

function getEffectStatuses(ef) {
  if (!ef) return [];
  if (ef.statuses instanceof Set) return [...ef.statuses].filter(Boolean);
  if (Array.isArray(ef.statuses)) return ef.statuses.filter(Boolean);
  return [];
}

function getEffectOnUseConfig(ef) {
  const au = ef?.system?.abilityUse ?? {};
  const types = toStringSet(au.types);
  const names = toStringSet(au.names);
  const automatic = Boolean(au.automatic);
  const aumenta = Boolean(au.aumenta);
  const custo = toFiniteNumber(au.custo, 0);
  return { types, names, automatic, aumenta, custo };
}

function isAuthoredOnUse(ef) {
  if (!ef) return false;
  if (typeof ef.system?.onuse === "boolean") return ef.system.onuse;
  if (ef.type === "onuse") return true;
  return Boolean(ef.flags?.tormenta20?.onuse);
}

function isEffectTemporaryDoc(ef) {
  return Boolean(ef?.isTemporary);
}

/**
 * Check whether an `onuse` effect is eligible when rolling `item`,
 * faithfully mirroring T20 `_allApplicableOnUseEffects` (`tormenta20.mjs:6882-6911`).
 * Note: T20 does NOT exclude disabled on-use effects or unequipped sibling items here.
 */
export function isOnUseEffectEligibleForItem(ef, item, { isOwn = false } = {}) {
  if (!ef || !item || !isAuthoredOnUse(ef)) return false;
  const isTemp = isEffectTemporaryDoc(ef);
  const parentIsItem = isOwn || ef.parent?.documentName === "Item" || ef.parent === item;
  if (isTemp && parentIsItem) return false;

  const { types, names } = getEffectOnUseConfig(ef);
  const itemName = String(item.name ?? "").trim();

  if (isOwn) {
    if (types.has("self")) return true;
    if (itemName && names.has(itemName)) return true;
    return false;
  }

  // External effect (actor or sibling item): NEVER matches via external `self`
  const mappedType = ITEM_TYPE_TO_ONUSE_TYPE[item.type];
  if (mappedType && types.has(mappedType)) return true;
  if (itemName && names.has(itemName)) return true;
  return false;
}

/**
 * Collect all `onuse` effects eligible for `item` (own + actor + sibling items),
 * mirroring T20 `_allApplicableOnUseEffects` without filtering disabled or unequipped siblings.
 */
export function getEligibleOnUseEffectsForItem(item, actor) {
  const eligible = [];
  const seen = new Set();
  const push = (ef, isOwn) => {
    if (!ef || seen.has(ef)) return;
    if (!isOnUseEffectEligibleForItem(ef, item, { isOwn })) return;
    seen.add(ef);
    eligible.push({ ef, isOwn });
  };

  for (const ef of toIterableValues(item?.effects)) push(ef, true);
  if (actor) {
    for (const ef of toIterableValues(actor.effects)) push(ef, false);
    for (const other of toIterableValues(actor.items)) {
      if (!other || other === item || (other.id && other.id === item.id)) continue;
      for (const ef of toIterableValues(other.effects)) push(ef, false);
    }
  }
  return eligible;
}

/**
 * Describe where an `onuse` effect applies, keeping T20's item matcher (`type OR name`)
 * strictly separate from T20's skill matcher (`skill AND name` when names non-empty).
 */
function describeOnUseScope(ef, item, localize) {
  const { types, names } = getEffectOnUseConfig(ef);
  const targetsThisItem = isOnUseEffectEligibleForItem(ef, item, { isOwn: true });
  const otherTypes = [...types].filter((t) => t !== "self");
  const hasOtherScope = otherTypes.length > 0 || (!targetsThisItem && names.size > 0);

  const scopes = [];
  if (targetsThisItem) scopes.push("self");
  if (hasOtherScope) scopes.push("other");

  const targetParts = [];
  if (targetsThisItem) targetParts.push(localize("PARAGON.ItemBreakdown.OnUseThisItem"));

  for (const t of otherTypes) {
    if (t === "skill") {
      // T20 skill matcher (`tormenta20.mjs:6441`): requires `skill` AND name match if names non-empty
      if (names.size > 0) {
        targetParts.push(`${ONUSE_TYPE_LABELS.skill}: ${[...names].join(", ")}`);
      } else {
        targetParts.push(ONUSE_TYPE_LABELS.skill);
      }
    } else if (Object.hasOwn(ONUSE_TYPE_LABELS, t)) {
      targetParts.push(ONUSE_TYPE_LABELS[t]);
    } else {
      targetParts.push(t);
    }
  }

  // Named item targets when no non-skill type already covered them
  const nonSkillTypes = otherTypes.filter((t) => t !== "skill");
  if (names.size > 0 && !types.has("skill")) {
    const otherNames = [...names].filter((n) => n !== item?.name);
    if (otherNames.length > 0 && nonSkillTypes.length === 0) {
      targetParts.push(otherNames.join(", "));
    }
  }

  return {
    scopes,
    targetsThisItem,
    hasOtherScope,
    targetSummary: targetParts.join(" · "),
  };
}

/**
 * Resolve which disabled effects on `item` are actually referenced by an eligible `onuse` effect's
 * `efeito` change via `.find(e => e.name === refName)` (`tormenta20.mjs:5033-5042`).
 */
function resolveConditionalCardEffectSet(item, eligibleOnUse) {
  const conditionalSet = new Set();
  if (!item || !["arma", "consumivel", "equipamento"].includes(item.type)) return conditionalSet;

  const optEffectList = [];
  for (const ef of item.effects ?? []) {
    const onuse = isAuthoredOnUse(ef);
    const temp = isEffectTemporaryDoc(ef);
    if ((!onuse || temp) && ef.disabled) {
      optEffectList.push(ef);
    }
  }
  if (!optEffectList.length) return conditionalSet;

  for (const { ef } of eligibleOnUse) {
    for (const ch of collectEffectChanges(ef, {}, { deferEligibility: true })) {
      if (ch.key !== "efeito") continue;
      const refName = String(ch.value ?? "").trim();
      if (!refName) continue;
      const firstMatch = optEffectList.find((candidate) => candidate.name === refName);
      if (firstMatch) conditionalSet.add(firstMatch);
    }
  }
  return conditionalSet;
}

function getAppliedEffectSet(actor) {
  if (!actor) return null;
  if (actor.appliedEffects && typeof actor.appliedEffects[Symbol.iterator] === "function") {
    return new Set(actor.appliedEffects);
  }
  return null;
}

function checkUpgradeTypeCompatibility(item, ef, catalogEntry) {
  const itemTypes = toStringSet(item?.system?.upgrades?.itemType);
  const efTypes = toStringSet(ef?.system?.upgrade?.itemType ?? catalogEntry?.itemType);
  if (itemTypes.size === 0 || efTypes.size === 0) return { known: false, compatible: true };
  for (const t of efTypes) {
    if (itemTypes.has(t)) return { known: true, compatible: true };
  }
  return { known: true, compatible: false };
}

function resolveLegacyLabel(key, maps, localize) {
  if (!key || typeof key !== "string") return "";
  for (const map of maps) {
    if (!map || !Object.hasOwn(map, key)) continue;
    const entry = map[key];
    if (typeof entry === "string") return localize(entry);
    if (entry?.label) return localize(entry.label);
    if (entry?.name) return localize(entry.name);
  }
  return "";
}

function safeFromUuidSync(uuid, fromUuidSyncFn) {
  const fn = typeof fromUuidSyncFn === "function" ? fromUuidSyncFn : globalThis.fromUuidSync;
  if (typeof fn !== "function") return null;
  try {
    return fn(uuid) ?? null;
  } catch {
    return null;
  }
}

const PENALTY_REDUCER_IDS = new Set(["adjusted", "undermeasure", "mithril"]);
const PENALTY_REDUCER_SOURCES = new Set(["w3JoRmXaQASrkEjH", "HvXw5DvWL1irkLkB", "K9RtA8a5aPdqyRUR"]);
const PENALTY_REDUCER_NAMES = new Set([
  "ajustada",
  "ajustado",
  "sob medida",
  "mitral",
  "adjusted",
  "under measure",
  "mithril",
]);

function isArmorPenaltyReducer(ef) {
  if (!ef) return false;
  if (PENALTY_REDUCER_IDS.has(ef.system?.identifier)) return true;
  if (PENALTY_REDUCER_IDS.has(ef.flags?.tormenta20?.upgrade)) return true;
  const srcId = String(ef._stats?.compendiumSource ?? "").split(".").pop();
  if (PENALTY_REDUCER_SOURCES.has(srcId)) return true;
  return PENALTY_REDUCER_NAMES.has(normalizeLabel(ef.name));
}

function resolvePdaDelta(literal, ef, penaltyReductionFixed) {
  if (literal === 0) return 0;
  if (penaltyReductionFixed && isArmorPenaltyReducer(ef)) return Math.abs(literal);
  return -Math.abs(literal);
}

function formatAuthoredChange(ch, {
  localize,
  skillLabels,
  damageTypeLabels,
  isActiveOnActor,
  isOnUse,
  effect = null,
  penaltyReductionFixed = false,
}) {
  const key = ch.key;
  const label = humanizeChangeKey(key, { localize, skillLabels, damageTypeLabels });
  const raw = String(ch.value ?? "").trim();
  const literal = parseFiniteLiteral(raw);
  const isTemplate = isTemplateOrNoOpKey(key);
  const notes = [];
  let polarity = "neutral";
  let valueText = raw || "—";

  if (ch.mode === "add") {
    if (literal !== null) valueText = formatSigned(literal);
    else if (raw && !raw.startsWith("+") && !raw.startsWith("-")) valueText = `+${raw}`;
  } else if (ch.mode === "subtract") {
    if (literal !== null) valueText = formatSigned(-literal);
    else if (raw) valueText = `-${raw}`;
  } else if (ch.mode === "multiply") {
    valueText = `×${raw}`;
  } else if (ch.mode === "override") {
    valueText = `= ${raw}`;
  } else if (ch.mode === "upgrade") {
    valueText = `≥ ${raw}`;
  } else if (ch.mode === "downgrade") {
    valueText = `≤ ${raw}`;
  }

  if (isTemplate) {
    notes.push(localize("PARAGON.ItemBreakdown.TemplateKey"));
  } else if (key === "system.attributes.defesa.value" && ch.phase === "initial") {
    notes.push(localize("PARAGON.ItemBreakdown.OverwrittenByT20"));
  } else if (key === "system.attributes.defesa.pda" && ch.mode === "add" && ch.phase === "initial" && literal !== null) {
    if (literal === 0) {
      notes.push(localize("PARAGON.ItemBreakdown.NoChange"));
    } else if (penaltyReductionFixed && isArmorPenaltyReducer(effect)) {
      polarity = "better";
      const applied = Math.abs(literal);
      valueText = formatSigned(applied);
    } else {
      polarity = "worse";
      const applied = -Math.abs(literal);
      valueText = formatSigned(applied);
      if (!penaltyReductionFixed) {
        if (isActiveOnActor) {
          notes.push(
            literal < 0
              ? localize("PARAGON.ItemBreakdown.PenaltyWorsensIntent")
              : localize("PARAGON.ItemBreakdown.PenaltyWorsens"),
          );
        } else {
          notes.push(localize("PARAGON.ItemBreakdown.PenaltyWorsensConditional"));
        }
      }
    }
  } else if (key === "criticoM" || key === "custo" || key === "system.modificadores.custoPM") {
    if (literal !== null && literal !== 0) {
      polarity = literal < 0 ? "better" : "worse";
    }
  } else if (key === "ignoraRD") {
    polarity = "better";
  } else if (literal !== null && literal !== 0 && (ch.mode === "add" || ch.mode === "subtract")) {
    const signed = ch.mode === "subtract" ? -literal : literal;
    polarity = signed > 0 ? "better" : "worse";
  }

  if (!isOnUse && ch.phase === "final") {
    notes.push("fase final");
  }

  return {
    key,
    label,
    mode: ch.mode,
    phase: ch.phase,
    rawValue: raw,
    valueText,
    literal,
    appliedPda: key === "system.attributes.defesa.pda" && ch.mode === "add" && ch.phase === "initial" && literal !== null
      ? resolvePdaDelta(literal, effect, penaltyReductionFixed)
      : null,
    polarity,
    isTemplate,
    notes,
  };
}

function summarizeChangesForHover(authoredChanges) {
  if (!authoredChanges.length) return "";
  // Group additive numeric changes with the same label/key while preserving exact components in detail
  const buckets = [];
  const byGroupKey = new Map();

  for (const ch of authoredChanges) {
    if (ch.isTemplate) continue;
    const canSum = ch.mode === "add" && ch.literal !== null && ch.phase === "initial"
      && ch.key !== "system.attributes.defesa.value";
    const groupKey = canSum ? `${ch.key}::${ch.label}` : null;
    const val = canSum
      ? (ch.key === "system.attributes.defesa.pda" ? (ch.appliedPda ?? -Math.abs(ch.literal)) : ch.literal)
      : null;
    if (groupKey && byGroupKey.has(groupKey)) {
      const b = byGroupKey.get(groupKey);
      b.sum += val;
      b.parts.push(val);
      continue;
    }
    const bucket = {
      label: ch.label,
      canSum,
      sum: val ?? 0,
      parts: val !== null ? [val] : [],
      valueText: ch.valueText,
    };
    buckets.push(bucket);
    if (groupKey) byGroupKey.set(groupKey, bucket);
  }

  return buckets
    .map((b) => {
      if (b.canSum) {
        const totalTxt = formatSigned(b.sum);
        if (b.parts.length > 1) {
          return `${b.label} ${totalTxt} (${b.parts.map((p) => formatSigned(p)).join(", ")})`;
        }
        return `${b.label} ${totalTxt}`;
      }
      return `${b.label} ${b.valueText}`;
    })
    .join(" · ");
}

function classifyEffect({
  ef,
  item,
  actor,
  isLiveActor,
  appliedSet,
  useEquipmentSlots,
  conditionalCardSet,
  localize,
  skillLabels,
  damageTypeLabels,
  rollData,
  penaltyReductionFixed = false,
  suppressedUsageFixed = false,
}) {
  const authoredOnUse = isAuthoredOnUse(ef);
  const isTemporary = isEffectTemporaryDoc(ef);
  const itemSuppressedByEquip = isItemEffectSuppressedByEquip(item, useEquipmentSlots);
  const statuses = getEffectStatuses(ef);

  // 1. Ordered, exhaustive `actorState` (first match wins)
  let actorState = "none";
  let actorStateLabel = localize("PARAGON.ItemBreakdown.StateNoTransfer");
  if (authoredOnUse) {
    actorState = "onuse";
    actorStateLabel = "";
  } else if (!ef.transfer) {
    actorState = "none";
    actorStateLabel = localize("PARAGON.ItemBreakdown.StateNoTransfer");
  } else if (ef.disabled) {
    actorState = "disabled";
    actorStateLabel = localize("PARAGON.ItemBreakdown.StateDisabled");
  } else if (!isLiveActor) {
    if ((item.type === "arma" || item.type === "equipamento") && itemSuppressedByEquip) {
      actorState = "unowned_suppressed";
      actorStateLabel = localize("PARAGON.ItemBreakdown.StateOnEquip");
    } else {
      actorState = "unowned_passive";
      actorStateLabel = localize("PARAGON.ItemBreakdown.StateUnownedPassive");
    }
  } else {
    const efIsSuppressed = Boolean(ef.isSuppressed);
    const inApplied = appliedSet ? appliedSet.has(ef) : (!efIsSuppressed && !itemSuppressedByEquip);
    if (efIsSuppressed || !inApplied) {
      actorState = "suppressed";
      // Use "Ao equipar" ONLY when equipment suppression is true and no other suppression cause is signaled
      const hasOtherSuppression = Boolean(ef.isSuppressed) && !itemSuppressedByEquip;
      actorStateLabel = itemSuppressedByEquip && !hasOtherSuppression
        ? localize("PARAGON.ItemBreakdown.StateOnEquip")
        : localize("PARAGON.ItemBreakdown.StateSuppressed");
    } else {
      actorState = "active";
      actorStateLabel = localize("PARAGON.ItemBreakdown.StateActive");
    }
  }

  // 2. Independent `useCardState` (strictly for native `item.roll()` on owned usable items)
  let useCardState = "none";
  let useCardLabel = "";
  const isUsableType = item.type === "arma" || item.type === "consumivel" || item.type === "equipamento";
  if (isLiveActor && isUsableType) {
    if ((!authoredOnUse && !ef.disabled) || (authoredOnUse && isTemporary && !ef.disabled)) {
      useCardState = "included";
      useCardLabel = localize("PARAGON.ItemBreakdown.CardIncluded");
    } else if ((!authoredOnUse || isTemporary) && ef.disabled && conditionalCardSet.has(ef)) {
      useCardState = "conditional";
      useCardLabel = localize("PARAGON.ItemBreakdown.CardConditional");
    }
  }

  // 3. Collect authored rows (deferred eligibility preserves template keys for explanation)
  const rawAuthored = collectEffectChanges(ef, rollData, { deferEligibility: true });
  const changes = rawAuthored.map((ch) => formatAuthoredChange(ch, {
    localize,
    skillLabels,
    damageTypeLabels,
    isActiveOnActor: actorState === "active",
    isOnUse: authoredOnUse,
    effect: ef,
    penaltyReductionFixed,
  }));

  // 4. On-use metadata (when authoredOnUse && !isTemporary)
  let onUseMeta = null;
  if (authoredOnUse && !isTemporary) {
    const cfg = getEffectOnUseConfig(ef);
    const scopeInfo = describeOnUseScope(ef, item, localize);
    let selectionMode = "optional";
    let selectionLabel = localize("PARAGON.ItemBreakdown.OnUseOptional");
    if (cfg.automatic && !cfg.aumenta) {
      selectionMode = "prechecked";
      selectionLabel = localize("PARAGON.ItemBreakdown.OnUsePrechecked");
    } else if (cfg.automatic && cfg.aumenta) {
      selectionMode = "auto_once";
      selectionLabel = localize("PARAGON.ItemBreakdown.OnUseAutoOnce");
    }
    const notes = [];
    if (isLiveActor && (item.type === "arma" || item.type === "equipamento") && itemSuppressedByEquip && !suppressedUsageFixed) {
      notes.push(localize("PARAGON.ItemBreakdown.OnUseUnequippedNote"));
    }
    if (
      suppressedUsageFixed
      && isLiveActor
      && (item.type === "arma" || item.type === "equipamento")
      && itemSuppressedByEquip
      && scopeInfo.hasOtherScope
      && !scopeInfo.targetsThisItem
    ) {
      actorState = "suppressed";
      actorStateLabel = localize("PARAGON.ItemBreakdown.StateOnEquip");
      suppressedByEquip = true;
    }
    onUseMeta = {
      ...scopeInfo,
      selectionMode,
      selectionLabel,
      aumenta: cfg.aumenta,
      custo: cfg.custo,
      costLabel: cfg.custo > 0 ? `${cfg.custo} PM` : "",
      notes,
    };
  }

  const emptyNote = changes.length === 0 && statuses.length === 0
    ? localize("PARAGON.ItemBreakdown.StateNoNumericChanges")
    : "";

  return {
    effect: ef,
    id: ef.id ?? "",
    name: ef.name || "",
    authoredOnUse,
    isTemporary,
    actorState,
    actorStateLabel,
    suppressedByEquip: actorState === "unowned_suppressed" || (actorState === "suppressed" && itemSuppressedByEquip),
    useCardState,
    useCardLabel,
    onUseMeta,
    changes,
    hoverChangeSummary: summarizeChangesForHover(changes),
    statuses,
    emptyNote,
  };
}

function collectEligibleNumericChanges(ef, rollData) {
  // Per-change eligibility via shouldApplyChange (excludes non-self auras, etc.)
  return collectEffectChanges(ef, rollData, { deferEligibility: false });
}

function buildEquipmentMetrics({
  item,
  actor,
  isLiveActor,
  useEquipmentSlots,
  selection,
  activeEffects,
  suppressedEffects,
  rollData,
  preFinalAttrSnapshot,
  penaltyReductionFixed = false,
  localize,
}) {
  const sys = item.system ?? {};
  // Prefer stored `_source` values so modules that fold upgrades into derived `item.system.armadura`
  // (e.g. `t20-community-patches` `item-effective-stats`) do not double-count active upgrade effects.
  const srcArm = item._source?.system?.armadura;
  const baseDef = toFiniteNumber(srcArm?.value ?? sys.armadura?.value, 0);
  const basePen = toFiniteNumber(srcArm?.penalidade ?? sys.armadura?.penalidade, 0);
  const tipo = sys.tipo ?? "";
  const isEquippedForDef = isLiveActor ? isItemEquippedForDefense(item, useEquipmentSlots) : false;
  const isArmorType = tipo === "leve" || tipo === "pesada";
  const isShieldType = tipo === "escudo";

  let isSelectedForBase = false;
  let baseIgnored = false;
  if (isLiveActor && isEquippedForDef) {
    if (isArmorType) {
      isSelectedForBase = selection.armor === item;
      baseIgnored = !isSelectedForBase;
    } else if (isShieldType) {
      isSelectedForBase = selection.shield === item;
      baseIgnored = !isSelectedForBase;
    } else {
      isSelectedForBase = selection.accessories.includes(item);
    }
  }

  // Evaluate eligible initial-phase literal changes on active passive effects
  const defParts = [];
  const penParts = [];
  let defIndeterminate = false;
  let penIndeterminate = false;
  let defPartial = false;
  let penPartial = false;

  const inspectList = (efList, targetDefParts, targetPenParts, onDefIndet, onPenIndet) => {
    for (const info of efList) {
      const eligible = collectEligibleNumericChanges(info.effect, rollData);
      for (const ch of eligible) {
        if (ch.key === "system.attributes.defesa.pda") {
          if (ch.phase !== "initial" || ch.mode !== "add") {
            onPenIndet();
            continue;
          }
          const lit = parseFiniteLiteral(ch.value);
          if (lit === null) {
            onPenIndet();
            continue;
          }
          const applied = resolvePdaDelta(lit, info.effect, penaltyReductionFixed);
          targetPenParts.push({
            label: info.name,
            delta: applied,
            rawLiteral: lit,
            worsensByT20Quirk: !penaltyReductionFixed && applied < 0,
          });
          continue;
        }
        if (ch.key === "system.attributes.defesa.value") {
          // Initial writes to defesa.value are overwritten by prepareDefense; final writes are indeterminate
          if (ch.phase === "final") onDefIndet();
          continue;
        }
        if (DEFENSE_SUBTOTAL_KEYS.has(ch.key)) {
          // defesa.bonus is an ArrayField: exclude subtract; require initial phase + finite integer literal
          if (ch.phase !== "initial" || ch.mode !== "add") {
            onDefIndet();
            continue;
          }
          const lit = parseFiniteLiteral(ch.value);
          if (lit === null || !Number.isInteger(lit)) {
            onDefIndet();
            continue;
          }
          targetDefParts.push({ label: info.name, delta: lit });
          continue;
        }
        if (ch.key.startsWith("system.attributes.defesa.")) {
          onDefIndet();
        }
      }
    }
  };

  inspectList(
    activeEffects,
    defParts,
    penParts,
    () => { defIndeterminate = true; },
    () => { penIndeterminate = true; },
  );

  const equipDefParts = [];
  const equipPenParts = [];
  inspectList(
    suppressedEffects,
    equipDefParts,
    equipPenParts,
    () => {},
    () => {},
  );

  const metrics = [];
  const diagnostics = [];

  if (baseIgnored) {
    diagnostics.push({
      code: "base_ignored",
      severity: "warning",
      label: localize("PARAGON.ItemBreakdown.BaseIgnored"),
    });
  }

  // Compute heavy armor maxAtr clamp note independently of whether baseDef is 0
  let heavyCapNote = "";
  if (isLiveActor && isSelectedForBase && tipo === "pesada") {
    const rawMaxAtr = sys.armadura?.maxAtr;
    const maxAtr = rawMaxAtr === "" || rawMaxAtr === null || rawMaxAtr === undefined ? NaN : Number(rawMaxAtr);
    if (Number.isFinite(maxAtr) && preFinalAttrSnapshot?.certain && Number.isFinite(preFinalAttrSnapshot.attrValue)) {
      const cur = preFinalAttrSnapshot.attrValue;
      const clamped = Math.min(maxAtr, Math.max(0, cur));
      if (clamped !== cur) {
        const abbr = ABILITY_ABBR[preFinalAttrSnapshot.attrKey] ?? String(preFinalAttrSnapshot.attrKey ?? "Des").toUpperCase();
        const tpl = cur > maxAtr
          ? localize("PARAGON.ItemBreakdown.HeavyCapPositive")
          : localize("PARAGON.ItemBreakdown.HeavyCapNegative");
        heavyCapNote = tpl
          .replace("{attr}", abbr)
          .replace("{max}", String(maxAtr))
          .replace("{cur}", formatSigned(cur));
      }
    }
  }

  // Defense cell — decouple base inclusion (`isSelectedForBase`) from active transfer AEs (`defParts`)
  // so null/undefined slot divergence accurately reports live transfer deltas even when base is excluded
  const hasDef = baseDef !== 0 || defParts.length > 0 || equipDefParts.length > 0 || defIndeterminate || Boolean(heavyCapNote);
  if (hasDef) {
    const activeDelta = defParts.reduce((acc, p) => acc + p.delta, 0);
    const hasLiveContribution = isLiveActor && (isSelectedForBase || defParts.length > 0 || defIndeterminate);
    const effectiveBase = isLiveActor ? (isSelectedForBase ? baseDef : 0) : baseDef;
    const total = hasLiveContribution ? effectiveBase + activeDelta : baseDef;
    if (defIndeterminate && (effectiveBase !== 0 || defParts.length > 0)) defPartial = true;

    const trail = [];
    if (hasLiveContribution) {
      if (isSelectedForBase && baseDef !== 0) trail.push(`${formatSigned(baseDef)} ${localize("PARAGON.ItemBreakdown.Base")}`);
      for (const p of defParts) trail.push(`${formatSigned(p.delta)} ${p.label}`);
    } else if (equipDefParts.length > 0) {
      trail.push(
        `${localize("PARAGON.ItemBreakdown.StateOnEquip")}: ${equipDefParts.map((p) => `${formatSigned(p.delta)} ${p.label}`).join(" · ")}`,
      );
    }

    const notes = [];
    if (baseIgnored) notes.push(localize("PARAGON.ItemBreakdown.BaseIgnored"));
    if (defIndeterminate) {
      notes.push(
        defPartial
          ? localize("PARAGON.ItemBreakdown.PartialSubtotal")
          : localize("PARAGON.ItemBreakdown.IndeterminateNote"),
      );
    }
    if (heavyCapNote) notes.push(heavyCapNote);

    metrics.push({
      id: "defense",
      label: localize("PARAGON.Header.Defense"),
      value: defIndeterminate && !defPartial ? "—" : formatSigned(total),
      numeric: defIndeterminate && !defPartial ? null : total,
      base: baseDef,
      delta: hasLiveContribution ? activeDelta : 0,
      polarity: hasLiveContribution && activeDelta !== 0 ? (activeDelta > 0 ? "better" : "worse") : "neutral",
      trail: trail.join(" · "),
      indeterminate: defIndeterminate,
      partial: defPartial,
      notes,
    });
  }

  // Penalty (PDA) cell — same decoupled base vs active transfer AE handling
  const hasPen = basePen !== 0 || penParts.length > 0 || equipPenParts.length > 0 || penIndeterminate;
  if (hasPen) {
    const activeDelta = penParts.reduce((acc, p) => acc + p.delta, 0);
    const hasLiveContribution = isLiveActor && (isSelectedForBase || penParts.length > 0 || penIndeterminate);
    const effectiveBase = isLiveActor ? (isSelectedForBase ? basePen : 0) : basePen;
    const rawTotal = hasLiveContribution ? effectiveBase + activeDelta : basePen;
    const total = penaltyReductionFixed && hasLiveContribution && isSelectedForBase
      ? Math.min(0, rawTotal)
      : rawTotal;
    if (penIndeterminate && (effectiveBase !== 0 || penParts.length > 0)) penPartial = true;

    const trail = [];
    if (hasLiveContribution) {
      if (isSelectedForBase && basePen !== 0) trail.push(`${basePen} ${localize("PARAGON.ItemBreakdown.Base")}`);
      for (const p of penParts) trail.push(`${formatSigned(p.delta)} ${p.label}`);
    } else if (equipPenParts.length > 0) {
      trail.push(
        `${localize("PARAGON.ItemBreakdown.StateOnEquip")}: ${equipPenParts.map((p) => `${formatSigned(p.delta)} ${p.label}`).join(" · ")}`,
      );
    }

    const notes = [];
    if (baseIgnored) notes.push(localize("PARAGON.ItemBreakdown.BaseIgnored"));
    if (hasLiveContribution && penParts.some((p) => p.worsensByT20Quirk)) {
      notes.push(localize("PARAGON.ItemBreakdown.PenaltyWorsens"));
    }
    if (penIndeterminate) {
      notes.push(
        penPartial
          ? localize("PARAGON.ItemBreakdown.PartialSubtotal")
          : localize("PARAGON.ItemBreakdown.IndeterminateNote"),
      );
    }

    metrics.push({
      id: "penalty",
      label: localize("PARAGON.Tooltip.ArmorPenalty"),
      value: penIndeterminate && !penPartial ? "—" : String(total),
      numeric: penIndeterminate && !penPartial ? null : total,
      base: basePen,
      delta: hasLiveContribution ? activeDelta : 0,
      polarity: hasLiveContribution && activeDelta !== 0 ? (activeDelta < 0 ? "worse" : "better") : "neutral",
      trail: trail.join(" · "),
      indeterminate: penIndeterminate,
      partial: penPartial,
      notes,
    });
  }

  if (defIndeterminate || penIndeterminate) {
    diagnostics.push({
      code: "indeterminate_metric",
      severity: "info",
      label: localize("PARAGON.ItemBreakdown.IndeterminateNote"),
    });
  }

  return {
    metrics,
    diagnostics,
    isEquippedForDef,
    isSelectedForBase,
    baseIgnored,
  };
}

function buildWeaponMetrics(item, { weaponStats, eligibleOnUse, t20Config, localize }) {
  const sys = item.system ?? {};
  const labels = item.labels ?? {};
  const metrics = [];

  if (weaponStats?.attackBonus && weaponStats.attackBonus !== "—") {
    metrics.push({ id: "attack", label: localize("PARAGON.HeroSummary.AttackBonus"), value: weaponStats.attackBonus, trail: "", notes: [] });
  }
  if (weaponStats?.damage && weaponStats.damage !== "—") {
    metrics.push({ id: "damage", label: localize("PARAGON.HeroSummary.BaseDamage"), value: weaponStats.damage, trail: "", notes: [] });
  }
  if (weaponStats?.critical) {
    metrics.push({ id: "critical", label: localize("PARAGON.HeroSummary.Critical"), value: weaponStats.critical, trail: "", notes: [] });
  }
  if (labels.range) {
    metrics.push({ id: "range", label: localize("PARAGON.Tooltip.Range"), value: labels.range, trail: "", notes: [] });
  } else if (sys.alcance && sys.alcance !== "none") {
    const unit = t20Config?.distanceUnits?.[sys.alcance];
    const rangeVal = typeof unit === "string" ? localize(unit) : (unit?.label ? localize(unit.label) : String(sys.alcance));
    metrics.push({ id: "range", label: localize("PARAGON.Tooltip.Range"), value: rangeVal, trail: "", notes: [] });
  }

  return {
    metrics,
    summarySubtitle: eligibleOnUse.length > 0 ? localize("PARAGON.ItemBreakdown.BeforeOnUse") : "",
  };
}

function buildConsumableMetrics(item, { t20Config, localize }) {
  const sys = item.system ?? {};
  const labels = item.labels ?? {};
  const metrics = [];
  const locMap = (map, key) => {
    const entry = map?.[key];
    if (typeof entry === "string") return localize(entry);
    if (entry?.label) return localize(entry.label);
    return key ? String(key) : "";
  };

  const execText = labels.ativacao
    || (sys.ativacao?.execucao ? locMap(t20Config?.abilityActivationTypes, sys.ativacao.execucao) : "");
  if (execText) metrics.push({ id: "execution", label: localize("PARAGON.Tooltip.Execution"), value: execText, trail: "", notes: [] });

  const cost = toFiniteNumber(sys.ativacao?.custo, 0);
  if (cost > 0) metrics.push({ id: "cost", label: localize("PARAGON.Header.PM"), value: `${cost} PM`, trail: "", notes: [] });

  const rangeText = labels.range
    || (sys.alcance && sys.alcance !== "none" ? locMap(t20Config?.distanceUnits, sys.alcance) : "");
  if (rangeText) metrics.push({ id: "range", label: localize("PARAGON.Tooltip.Range"), value: rangeText, trail: "", notes: [] });

  const durText = labels.duration
    || (sys.duracao?.units && sys.duracao.units !== "none"
      ? `${sys.duracao.value ? `${sys.duracao.value} ` : ""}${locMap(t20Config?.timePeriods, sys.duracao.units)}`
      : "");
  if (durText) metrics.push({ id: "duration", label: localize("PARAGON.Tooltip.Duration"), value: durText, trail: "", notes: [] });

  return metrics;
}

function rowPriorityRank(row) {
  if (row.diagnostics?.length > 0) return 0;
  if (row.actorState === "active") return 1;
  if (row.actorState === "onuse" && row.onUseMeta?.targetsThisItem) return 2;
  if (row.actorState === "onuse") return 3;
  if (row.useCardState === "included" || row.useCardState === "conditional") return 4;
  if (row.actorState === "suppressed" || row.actorState === "unowned_suppressed") return 5;
  if (row.actorState === "unowned_passive") return 6;
  return 7;
}

/**
 * Pure, DOM-free item breakdown model for `equipamento`, `arma`, `consumivel`, and `tesouro`.
 * Returns `null` for unsupported types (`poder`, `magia`), preserving their legacy renderer.
 */
export function buildItemBreakdownModel(item, ctx = {}) {
  if (!item || !SUPPORTED_BREAKDOWN_ITEM_TYPES.includes(item.type)) return null;

  const localize = typeof ctx.localize === "function" ? ctx.localize : defaultLocalize;
  const t20Config = ctx.t20Config ?? globalThis.CONFIG?.T20 ?? {};
  const skillLabels = ctx.skillLabels ?? t20Config.pericias;
  const damageTypeLabels = ctx.damageTypeLabels ?? t20Config.damageTypes;
  const upgradeCatalog = Array.isArray(ctx.upgradeCatalog)
    ? ctx.upgradeCatalog
    : (Array.isArray(globalThis.CONFIG?.upgradeEffects) ? globalThis.CONFIG.upgradeEffects : []);
  // Only infer by identifier when the upgrade catalog is explicitly confirmed complete
  // (T20 populates CONFIG.upgradeEffects incrementally across async enrichment calls)
  const catalogReady = ctx.catalogReady === true;

  const actor = ctx.actor !== undefined ? ctx.actor : (item.parent?.documentName === "Actor" || item.parent?.itemTypes ? item.parent : null);
  const isLiveActor = typeof ctx.isLiveActor === "boolean"
    ? ctx.isLiveActor
    : Boolean(actor && (actor.itemTypes || actor.items));
  const useEquipmentSlots = typeof ctx.useEquipmentSlots === "boolean"
    ? ctx.useEquipmentSlots
    : Boolean(globalThis.game?.settings?.get?.("tormenta20", "equipmentSlots"));
  const penaltyReductionFixed = ctx.penaltyReductionFixed === true;
  const suppressedUsageFixed = ctx.suppressedUsageFixed === true;
  const rollData = ctx.rollData ?? (typeof actor?.getRollData === "function" ? actor.getRollData() : {});
  const appliedSet = isLiveActor ? getAppliedEffectSet(actor) : null;

  const eligibleOnUse = isLiveActor
    ? getEligibleOnUseEffectsForItem(item, actor)
    : getEligibleOnUseEffectsForItem(item, null);
  const conditionalCardSet = isLiveActor ? resolveConditionalCardEffectSet(item, eligibleOnUse) : new Set();

  // Classify every embedded ActiveEffect on the item
  const itemEffects = [...(item.effects ?? [])];
  const classifiedEffects = itemEffects.map((ef) => classifyEffect({
    ef,
    item,
    actor,
    isLiveActor,
    appliedSet,
    useEquipmentSlots,
    conditionalCardSet,
    localize,
    skillLabels,
    damageTypeLabels,
    rollData,
    penaltyReductionFixed,
    suppressedUsageFixed,
  }));

  // Index upgrade catalog by UUID and by identifier
  const catalogByUuid = new Map();
  const catalogByIdentifier = new Map();
  for (const entry of upgradeCatalog) {
    if (!entry) continue;
    if (entry.uuid) catalogByUuid.set(entry.uuid, entry);
    if (entry.identifier) {
      if (!catalogByIdentifier.has(entry.identifier)) catalogByIdentifier.set(entry.identifier, []);
      catalogByIdentifier.get(entry.identifier).push(entry);
    }
  }

  const matchedEffects = new Set();
  const rows = [];
  const topDiagnostics = [];
  const seenDiagCodes = new Set();
  const pushTopDiag = (diag) => {
    const key = `${diag.code}::${diag.label}::${diag.source ?? ""}`;
    if (seenDiagCodes.has(key)) return;
    seenDiagCodes.add(key);
    topDiagnostics.push(diag);
  };

  const upg = item.system?.upgrades;
  const legacyEncantos = item.system?.encantos;
  const seenModernLabels = new Map();

  const enchantMaps = item.type === "arma" || (item.type === "consumivel" && item.system?.tipo === "ammo")
    ? [t20Config.weaponEnchantments, t20Config.armorEnchantments, t20Config.shieldEnchantments]
    : item.system?.tipo === "escudo"
      ? [t20Config.shieldEnchantments, t20Config.armorEnchantments, t20Config.weaponEnchantments]
      : [t20Config.armorEnchantments, t20Config.shieldEnchantments, t20Config.weaponEnchantments];

  const upgradeMaps = item.type === "arma" || (item.type === "consumivel" && item.system?.tipo === "ammo")
    ? [t20Config.weaponUpgrades, t20Config.armorUpgrades, t20Config.shieldUpgrades, t20Config.esotericUpgrades, t20Config.toolUpgrades]
    : item.system?.tipo === "escudo"
      ? [t20Config.shieldUpgrades, t20Config.armorUpgrades, t20Config.weaponUpgrades, t20Config.esotericUpgrades, t20Config.toolUpgrades]
      : item.system?.tipo === "esoterico"
        ? [t20Config.esotericUpgrades, t20Config.toolUpgrades, t20Config.weaponUpgrades, t20Config.armorUpgrades, t20Config.shieldUpgrades]
        : ["traje", "ferramenta"].includes(item.system?.tipo)
          ? [t20Config.toolUpgrades, t20Config.esotericUpgrades, t20Config.armorUpgrades, t20Config.weaponUpgrades, t20Config.shieldUpgrades]
          : [t20Config.armorUpgrades, t20Config.shieldUpgrades, t20Config.weaponUpgrades, t20Config.esotericUpgrades, t20Config.toolUpgrades];

  // 1. Modern T20 1.6.7 upgrade Sets: system.upgrades.{curse, material, improvement, enchantment, innovation}
  // Two-pass reconciliation so identifier inference can NEVER steal an exact compendiumSource match from a later entry
  if (upg) {
    const modernEntries = [];
    for (const meta of UPGRADE_CATEGORY_META) {
      const cat = meta.key;
      if (!seenModernLabels.has(cat)) seenModernLabels.set(cat, new Set());
      const catValues = toIterableValues(upg[cat]);
      const catSet = new Set(catValues.filter((v) => typeof v === "string" && v.trim()).map((v) => v.trim()));

      for (const id of catSet) {
        const isUuidLike = id.includes(".");
        const catEntry = catalogByUuid.get(id) ?? null;
        // Pass 1: reserve all exact links (`ef.system.upgrade.type === cat && ef._stats.compendiumSource === id`)
        const exactLinked = classifiedEffects.find(
          (ce) => !matchedEffects.has(ce)
            && ce.effect?.system?.upgrade?.type === cat
            && ce.effect?._stats?.compendiumSource === id,
        ) ?? null;
        if (exactLinked) matchedEffects.add(exactLinked);
        modernEntries.push({ meta, cat, id, isUuidLike, catEntry, linked: exactLinked, inferred: false });
      }
    }

    // Pass 2: identifier inference ONLY for sourceless effects when catalog is confirmed complete
    if (catalogReady) {
      for (const entry of modernEntries) {
        if (entry.linked || !entry.isUuidLike) continue;
        const candidates = classifiedEffects.filter((ce) => {
          if (matchedEffects.has(ce)) return false;
          if (ce.effect?.system?.upgrade?.type !== entry.cat) return false;
          if (ce.effect?._stats?.compendiumSource) return false;
          const ident = ce.effect?.system?.identifier;
          if (!ident) return false;
          const catMatches = (catalogByIdentifier.get(ident) ?? []).filter((e) => e.uuid === entry.id);
          if (catMatches.length !== 1) return false;
          return checkUpgradeTypeCompatibility(item, ce.effect, catMatches[0]).compatible;
        });
        if (candidates.length === 1) {
          entry.linked = candidates[0];
          entry.inferred = true;
          matchedEffects.add(entry.linked);
        }
      }
    }

    for (const { meta, cat, id, isUuidLike, catEntry, linked, inferred } of modernEntries) {
      // Synchronous name resolution without throwing
      let name = "";
      if (linked?.name) {
        name = linked.name;
      } else if (catEntry?.name) {
        name = localize(catEntry.name);
      } else if (!isUuidLike) {
        name = resolveLegacyLabel(id, [t20Config.specialMaterials, ...upgradeMaps, ...enchantMaps], localize);
      } else {
        const syncDoc = safeFromUuidSync(id, ctx.fromUuidSync);
        if (syncDoc?.name) name = localize(syncDoc.name);
      }
      if (!name) name = localize("PARAGON.ItemBreakdown.UnknownUpgrade");

      seenModernLabels.get(cat).add(normalizeText(name));

      const rowDiagnostics = [];
      if (isUuidLike && (!linked || inferred)) {
        const diag = {
          code: "unlinked",
          severity: "warning",
          label: localize("PARAGON.ItemBreakdown.UnlinkedUpgrade"),
        };
        rowDiagnostics.push(diag);
        pushTopDiag({ ...diag, source: name });
      }

      const compat = checkUpgradeTypeCompatibility(item, linked?.effect, catEntry);
      if (compat.known && !compat.compatible) {
        const diag = {
          code: "incompatible_type",
          severity: "warning",
          label: localize("PARAGON.ItemBreakdown.IncompatibleType"),
        };
        rowDiagnostics.push(diag);
        pushTopDiag({ ...diag, source: name });
      }

      const prefix = meta.prefixKey ? `${localize(meta.prefixKey)} · ` : "";
      rows.push({
        id: linked?.id || `upg:${cat}:${id}`,
        kind: "upgrade",
        category: cat,
        icon: meta.icon,
        name,
        displayTitle: `${prefix}${name}`,
        uuid: isUuidLike ? id : null,
        inferred,
        legacy: !isUuidLike,
        actorState: linked?.actorState ?? "unlinked",
        actorStateLabel: linked?.actorStateLabel ?? "",
        useCardState: linked?.useCardState ?? "none",
        useCardLabel: linked?.useCardLabel ?? "",
        onUseMeta: linked?.onUseMeta ?? null,
        changes: linked?.changes ?? [],
        hoverChangeSummary: linked?.hoverChangeSummary ?? "",
        statuses: linked?.statuses ?? [],
        emptyNote: linked?.emptyNote ?? "",
        diagnostics: rowDiagnostics,
      });
    }

    // 2. Legacy upgrade fields (preserved verbatim; never trigger `unlinked`)
    const addLegacy = (cat, label) => {
      const clean = String(label ?? "").trim();
      if (!clean) return;
      if (!seenModernLabels.has(cat)) seenModernLabels.set(cat, new Set());
      const norm = normalizeText(clean);
      if (!norm || seenModernLabels.get(cat).has(norm)) return;
      seenModernLabels.get(cat).add(norm);
      const meta = UPGRADE_CATEGORY_META.find((m) => m.key === cat);
      const prefix = meta?.prefixKey ? `${localize(meta.prefixKey)} · ` : "";
      rows.push({
        id: `legacy:${cat}:${norm}`,
        kind: "legacy_upgrade",
        category: cat,
        icon: meta?.icon ?? "fa-solid fa-hammer",
        name: clean,
        displayTitle: `${prefix}${clean}`,
        uuid: null,
        inferred: false,
        legacy: true,
        actorState: "legacy",
        actorStateLabel: localize("PARAGON.ItemBreakdown.LegacyUpgrade"),
        useCardState: "none",
        useCardLabel: "",
        onUseMeta: null,
        changes: [],
        hoverChangeSummary: "",
        statuses: [],
        emptyNote: "",
        diagnostics: [],
      });
    };

    for (const matKey of [upg.materialEspecial, upg.materialEspecial1]) {
      if (typeof matKey === "string" && matKey.trim()) {
        addLegacy("material", resolveLegacyLabel(matKey.trim(), [t20Config.specialMaterials], localize));
      }
    }
    for (const slotKey of ["melhoria1", "melhoria2", "melhoria3", "melhoria4"]) {
      const val = upg[slotKey];
      if (typeof val === "string" && val.trim()) {
        addLegacy("improvement", resolveLegacyLabel(val.trim(), upgradeMaps, localize));
      }
    }
    for (const slotKey of ["encanto1", "encanto2", "encanto3"]) {
      const val = upg[slotKey];
      if (typeof val === "string" && val.trim()) {
        addLegacy("enchantment", resolveLegacyLabel(val.trim(), enchantMaps, localize));
      }
    }
  }

  // 3. Legacy boolean enchantment flags (`system.encantos`)
  if (legacyEncantos && typeof legacyEncantos === "object") {
    const meta = UPGRADE_CATEGORY_META.find((m) => m.key === "enchantment");
    if (!seenModernLabels.has("enchantment")) seenModernLabels.set("enchantment", new Set());
    for (const [k, active] of Object.entries(legacyEncantos)) {
      if (!active) continue;
      const label = resolveLegacyLabel(k, enchantMaps, localize);
      const norm = normalizeText(label);
      if (!norm || seenModernLabels.get("enchantment").has(norm)) continue;
      seenModernLabels.get("enchantment").add(norm);
      rows.push({
        id: `legacy:enchantment:${norm}`,
        kind: "legacy_upgrade",
        category: "enchantment",
        icon: meta?.icon ?? "fa-solid fa-wand-sparkles",
        name: label,
        displayTitle: label,
        uuid: null,
        inferred: false,
        legacy: true,
        actorState: "legacy",
        actorStateLabel: localize("PARAGON.ItemBreakdown.LegacyUpgrade"),
        useCardState: "none",
        useCardLabel: "",
        onUseMeta: null,
        changes: [],
        hoverChangeSummary: "",
        statuses: [],
        emptyNote: "",
        diagnostics: [],
      });
    }
  }

  // 4. Unmatched embedded / custom ActiveEffects
  for (const ce of classifiedEffects) {
    if (matchedEffects.has(ce)) continue;
    const compat = checkUpgradeTypeCompatibility(item, ce.effect, null);
    const rowDiagnostics = [];
    if (compat.known && !compat.compatible) {
      const diag = {
        code: "incompatible_type",
        severity: "warning",
        label: localize("PARAGON.ItemBreakdown.IncompatibleType"),
      };
      rowDiagnostics.push(diag);
      pushTopDiag({ ...diag, source: ce.name });
    }
    rows.push({
      id: ce.id || `custom:${ce.name}`,
      kind: "custom_effect",
      category: "custom",
      icon: ce.authoredOnUse ? "fa-solid fa-bolt" : "fa-solid fa-sparkles",
      name: ce.name || localize("PARAGON.ItemBreakdown.CustomEffect"),
      displayTitle: ce.name || localize("PARAGON.ItemBreakdown.CustomEffect"),
      uuid: null,
      inferred: false,
      legacy: false,
      actorState: ce.actorState,
      actorStateLabel: ce.actorStateLabel,
      useCardState: ce.useCardState,
      useCardLabel: ce.useCardLabel,
      onUseMeta: ce.onUseMeta,
      changes: ce.changes,
      hoverChangeSummary: ce.hoverChangeSummary,
      statuses: ce.statuses,
      emptyNote: ce.emptyNote,
      diagnostics: rowDiagnostics,
    });
  }

  // 5. Type-specific metrics
  let metrics = [];
  let metricsSubtitle = "";
  let equipmentMeta = null;

  if (item.type === "equipamento") {
    const selection = isLiveActor ? selectActorEquipmentForDefense(actor, useEquipmentSlots) : { armor: null, shield: null, accessories: [], equipped: [] };
    const activeEffects = classifiedEffects.filter((ce) => ce.actorState === "active");
    const suppressedEffects = classifiedEffects.filter((ce) => ce.suppressedByEquip);
    const preFinalAttrSnapshot = ctx.preFinalAttrSnapshot !== undefined
      ? ctx.preFinalAttrSnapshot
      : (isLiveActor && item.system?.tipo === "pesada" ? getPreFinalDefenseAttrSnapshot(actor, { rollData, localize }) : null);

    const eqRes = buildEquipmentMetrics({
      item,
      actor,
      isLiveActor,
      useEquipmentSlots,
      selection,
      activeEffects,
      suppressedEffects,
      rollData,
      preFinalAttrSnapshot,
      penaltyReductionFixed,
      localize,
    });
    metrics = eqRes.metrics;
    for (const d of eqRes.diagnostics) pushTopDiag(d);
    equipmentMeta = {
      isEquippedForDef: eqRes.isEquippedForDef,
      isSelectedForBase: eqRes.isSelectedForBase,
      baseIgnored: eqRes.baseIgnored,
    };
  } else if (item.type === "arma") {
    const wpRes = buildWeaponMetrics(item, {
      weaponStats: ctx.weaponStats ?? null,
      eligibleOnUse,
      t20Config,
      localize,
    });
    metrics = wpRes.metrics;
    metricsSubtitle = wpRes.summarySubtitle;
  } else if (item.type === "consumivel") {
    metrics = buildConsumableMetrics(item, { t20Config, localize });
  }

  // 6. Deterministic ranking for hover cap (up to 6 unique rows)
  const rankedRows = rows
    .map((row, index) => ({ row, rank: rowPriorityRank(row), index }))
    .sort((a, b) => (a.rank - b.rank) || (a.index - b.index))
    .map((x) => x.row);

  const hoverRows = rankedRows.slice(0, HOVER_ROW_CAP);
  const hoverRowOverflow = Math.max(0, rankedRows.length - hoverRows.length);
  const hoverDiagnostics = topDiagnostics.slice(0, HOVER_DIAG_CAP);
  const hoverDiagOverflow = Math.max(0, topDiagnostics.length - hoverDiagnostics.length);
  const hoverOverflowCount = hoverRowOverflow + hoverDiagOverflow;

  // 7. Economic facts (always kept outside scroller and separate from .pg-tt-foot)
  const sys = item.system ?? {};
  const qty = toFiniteNumber(sys.qtd, 0);
  const unitSpaces = toFiniteNumber(sys.espacos, 0);
  const stackSpaces = ctx.stackSpaces !== undefined ? toFiniteNumber(ctx.stackSpaces, 0) : unitSpaces * Math.max(qty, 1);
  const unitPrice = toFiniteNumber(sys.preco, 0);

  return {
    itemType: item.type,
    isLiveActor,
    catalogReady,
    metrics,
    metricsSubtitle,
    equipmentMeta,
    diagnostics: topDiagnostics,
    hoverDiagnostics,
    rows: rankedRows,
    hoverRows,
    hoverOverflowCount,
    hoverOverflowLabel: hoverOverflowCount > 0
      ? localize("PARAGON.ItemBreakdown.OverflowHint").replace("{count}", String(hoverOverflowCount))
      : "",
    facts: {
      qty,
      unitSpaces,
      stackSpaces,
      unitPrice,
    },
  };
}

/**
 * Pure, DOM-free controller for live pinned item tooltips.
 * Separates actor-bound, token-bound, and unowned item-bound pins, filters hooks strictly
 * by identity chain, bumps generation synchronously before coalesced refreshes, and verifies
 * identity + liveness at async commit time after `enrichHTML`.
 */
export function createLiveItemPinController({
  resolveDocument,
  renderPinned,
  onCommit,
  onClose,
  schedule = (fn) => queueMicrotask(fn),
} = {}) {
  const pins = new Map();

  const matchesActorEvent = (pin, doc) => {
    const uuid = doc?.uuid;
    if (!uuid) return false;
    return uuid === pin.actorUuid || (pin.baseActorUuid && uuid === pin.baseActorUuid);
  };

  const matchesDescendantEvent = (pin, doc) => {
    if (!doc) return false;
    if (pin.boundTo === "item") return doc.uuid === pin.itemUuid;
    const parentUuid = doc.parent?.uuid;
    const grandParentUuid = doc.parent?.parent?.uuid;
    if (parentUuid && (parentUuid === pin.actorUuid || (pin.baseActorUuid && parentUuid === pin.baseActorUuid))) {
      return true;
    }
    if (grandParentUuid && (grandParentUuid === pin.actorUuid || (pin.baseActorUuid && grandParentUuid === pin.baseActorUuid))) {
      return true;
    }
    return doc.uuid === pin.itemUuid;
  };

  const closePin = (pinId, reason) => {
    const pin = pins.get(pinId);
    if (!pin) return false;
    pin.alive = false;
    pin.generation += 1;
    pins.delete(pinId);
    onClose?.(pinId, reason, pin);
    return true;
  };

  const triggerRefresh = (pin) => {
    if (!pin.alive) return;
    pin.generation += 1;
    const targetGen = pin.generation;
    if (pin.pendingSchedule) return;
    pin.pendingSchedule = true;

    schedule(async () => {
      pin.pendingSchedule = false;
      if (!pin.alive || pins.get(pin.pinId) !== pin) return;
      const runGen = pin.generation;

      const resolved = resolveDocument?.(pin);
      if (!resolved?.item) {
        closePin(pin.pinId, "missing");
        return;
      }
      if (pin.boundTo !== "item" && resolved.actorUuid && resolved.actorUuid !== pin.actorUuid) {
        closePin(pin.pinId, "reassigned");
        return;
      }
      if (resolved.itemUuid && resolved.itemUuid !== pin.itemUuid) {
        closePin(pin.pinId, "reassigned");
        return;
      }

      let rendered;
      try {
        rendered = await renderPinned?.(resolved, pin);
      } catch {
        return;
      }

      // Commit-time liveness, generation, and document-chain identity verification
      if (!pin.alive || pins.get(pin.pinId) !== pin || pin.generation !== runGen) return;
      const commitResolved = resolveDocument?.(pin);
      if (!commitResolved?.item) {
        closePin(pin.pinId, "missing");
        return;
      }
      if (pin.boundTo !== "item" && commitResolved.actorUuid && commitResolved.actorUuid !== pin.actorUuid) {
        closePin(pin.pinId, "reassigned");
        return;
      }
      if (commitResolved.itemUuid && commitResolved.itemUuid !== pin.itemUuid) {
        closePin(pin.pinId, "reassigned");
        return;
      }

      onCommit?.(pin.pinId, rendered, pin);
    });
    return targetGen;
  };

  return {
    register(descriptor) {
      const pin = {
        pinId: descriptor.pinId,
        boundTo: descriptor.boundTo ?? (descriptor.tokenUuid ? "token" : (descriptor.actorUuid ? "actor" : "item")),
        tokenUuid: descriptor.tokenUuid ?? null,
        actorUuid: descriptor.actorUuid ?? null,
        baseActorUuid: descriptor.baseActorUuid ?? null,
        itemId: descriptor.itemId ?? null,
        itemUuid: descriptor.itemUuid ?? null,
        generation: 0,
        alive: true,
        pendingSchedule: false,
      };
      pins.set(pin.pinId, pin);
      return pin;
    },

    refresh(pinId) {
      const pin = pins.get(pinId);
      if (!pin || !pin.alive) return false;
      triggerRefresh(pin);
      return true;
    },

    dismiss(pinId, reason = "dismissed") {
      return closePin(pinId, reason);
    },

    closeAll(reason = "sheet_closed") {
      for (const pinId of [...pins.keys()]) {
        closePin(pinId, reason);
      }
    },

    get(pinId) {
      return pins.get(pinId) ?? null;
    },

    has(pinId) {
      return pins.has(pinId);
    },

    size() {
      return pins.size;
    },

    handleHook(hookName, doc, changes = {}) {
      for (const pin of [...pins.values()]) {
        if (!pin.alive) continue;

        if (hookName === "canvasTearDown") {
          if (pin.boundTo === "token") closePin(pin.pinId, "canvas_teardown");
          continue;
        }

        if (hookName === "deleteActor") {
          if (matchesActorEvent(pin, doc)) closePin(pin.pinId, "actor_deleted");
          continue;
        }

        if (hookName === "deleteToken") {
          // Only close token-bound pins matching this exact token (never linked world-actor pins)
          if (pin.boundTo === "token" && doc?.uuid && doc.uuid === pin.tokenUuid) {
            closePin(pin.pinId, "token_deleted");
          }
          continue;
        }

        if (hookName === "updateToken") {
          if (pin.boundTo !== "token" || !doc?.uuid || doc.uuid !== pin.tokenUuid) continue;
          const reassigned = Boolean(
            changes && (Object.hasOwn(changes, "actorId") || Object.hasOwn(changes, "actorLink")),
          );
          if (reassigned) {
            closePin(pin.pinId, "token_reassigned");
          } else if (changes && Object.hasOwn(changes, "delta")) {
            triggerRefresh(pin);
          }
          continue;
        }

        if (hookName === "updateActor") {
          if (matchesActorEvent(pin, doc)) triggerRefresh(pin);
          continue;
        }

        if (hookName === "deleteItem") {
          if (doc?.uuid === pin.itemUuid) {
            closePin(pin.pinId, "item_deleted");
          } else if (matchesDescendantEvent(pin, doc)) {
            triggerRefresh(pin);
          }
          continue;
        }

        if (
          hookName === "createItem"
          || hookName === "updateItem"
          || hookName === "createActiveEffect"
          || hookName === "updateActiveEffect"
          || hookName === "deleteActiveEffect"
        ) {
          if (matchesDescendantEvent(pin, doc)) triggerRefresh(pin);
        }
      }
    },
  };
}

export { ONUSE_KEY_LABELS };
