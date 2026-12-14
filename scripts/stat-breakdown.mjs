import { ABILITY_KEYS, ABILITY_LABELS } from "./constants.mjs";
import { getT20CPApi, getT20CPAppliedChanges, isT20CPFeatureActive } from "./t20cp.mjs";

function formatSuppressedValue(value) {
  if (typeof value === "number" && Number.isFinite(value)) return formatSigned(value);
  const str = String(value ?? "").trim();
  if (!str) return "—";
  const num = Number(str);
  return Number.isFinite(num) ? formatSigned(num) : str;
}

const ABILITY_SET = new Set(ABILITY_KEYS);

const DEFENSE_AE_KEYS = new Set([
  "system.attributes.defesa.base",
  "system.attributes.defesa.outros",
  "system.attributes.defesa.condi",
  "system.attributes.defesa.bonus",
  "system.attributes.defesa.atributo",
]);

const SPELL_DC_AE_KEYS = new Set([
  "system.attributes.cd",
]);

/**
 * Safely coerce a value to a finite number, preserving 0 and negatives.
 */
export function toFiniteNumber(val, fallback = 0) {
  if (val === null || val === undefined || val === "") return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

export function formatSigned(n) {
  const num = toFiniteNumber(n, 0);
  return num >= 0 ? `+${num}` : String(num);
}

/**
 * Normalize Foundry v14 string `type` and legacy numeric `mode` into canonical mode strings.
 */
export function normalizeChangeMode(ch) {
  const raw = ch?.type ?? ch?.mode;
  if (typeof raw === "string") {
    const lower = raw.trim().toLowerCase();
    if (["add", "subtract", "multiply", "override", "upgrade", "downgrade", "custom"].includes(lower)) {
      return lower;
    }
    const asNum = Number(lower);
    if (Number.isFinite(asNum)) return normalizeNumericMode(asNum);
    return "custom";
  }
  if (typeof raw === "number") return normalizeNumericMode(raw);
  return "add";
}

function normalizeNumericMode(code) {
  switch (code) {
    case 0: return "custom";
    case 1: return "multiply";
    case 2: return "add";
    case 3: return "downgrade";
    case 4: return "upgrade";
    case 5: return "override";
    default: return "custom";
  }
}

/**
 * Pure recursive-descent arithmetic evaluator for deterministic expressions (`+ - * / ( )`).
 * Never uses eval/Function and never rolls dice.
 */
function parseArithmeticExpression(expr) {
  let pos = 0;
  const len = expr.length;

  const skipWs = () => {
    while (pos < len && expr[pos] === " ") pos++;
  };

  const parseExpr = () => {
    let left = parseTerm();
    if (left === null) return null;
    while (true) {
      skipWs();
      if (pos >= len) break;
      const op = expr[pos];
      if (op !== "+" && op !== "-") break;
      pos++;
      const right = parseTerm();
      if (right === null) return null;
      left = op === "+" ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = () => {
    let left = parseFactor();
    if (left === null) return null;
    while (true) {
      skipWs();
      if (pos >= len) break;
      const op = expr[pos];
      if (op !== "*" && op !== "/") break;
      pos++;
      const right = parseFactor();
      if (right === null) return null;
      if (op === "/") {
        if (right === 0) return null;
        left /= right;
      } else {
        left *= right;
      }
    }
    return left;
  };

  const parseFactor = () => {
    skipWs();
    if (pos >= len) return null;
    if (expr[pos] === "+") {
      pos++;
      return parseFactor();
    }
    if (expr[pos] === "-") {
      pos++;
      const val = parseFactor();
      return val === null ? null : -val;
    }
    if (expr[pos] === "(") {
      pos++;
      const val = parseExpr();
      skipWs();
      if (val === null || expr[pos] !== ")") return null;
      pos++;
      return val;
    }
    // Pure whitelisted math functions used by Foundry Roll / Tormenta20 powers (e.g. floor, min, max)
    if (expr[pos] >= "a" && expr[pos] <= "z") {
      const fnStart = pos;
      while (pos < len && expr[pos] >= "a" && expr[pos] <= "z") pos++;
      const fnName = expr.slice(fnStart, pos);
      skipWs();
      if (expr[pos] !== "(") return null;
      pos++;
      const args = [];
      skipWs();
      if (expr[pos] !== ")") {
        while (true) {
          const arg = parseExpr();
          if (arg === null) return null;
          args.push(arg);
          skipWs();
          if (expr[pos] === ",") {
            pos++;
            continue;
          }
          break;
        }
      }
      skipWs();
      if (expr[pos] !== ")" || !args.length) return null;
      pos++;
      if (fnName === "floor" && args.length === 1) return Math.floor(args[0]);
      if (fnName === "ceil" && args.length === 1) return Math.ceil(args[0]);
      if (fnName === "round" && args.length === 1) return Math.round(args[0]);
      if (fnName === "abs" && args.length === 1) return Math.abs(args[0]);
      if (fnName === "min") return Math.min(...args);
      if (fnName === "max") return Math.max(...args);
      return null;
    }
    const start = pos;
    let seenDot = false;
    while (pos < len) {
      const ch = expr[pos];
      if (ch >= "0" && ch <= "9") {
        pos++;
      } else if (ch === "." && !seenDot) {
        seenDot = true;
        pos++;
      } else {
        break;
      }
    }
    if (pos === start) return null;
    const num = Number(expr.slice(start, pos));
    return Number.isFinite(num) ? num : null;
  };

  const result = parseExpr();
  skipWs();
  if (result === null || pos !== len || !Number.isFinite(result)) return null;
  return result;
}

function lookupPath(obj, path) {
  if (!obj || typeof obj !== "object") return undefined;
  let cur = obj;
  for (const part of path.split(".")) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    if (!Object.hasOwn(cur, part)) return undefined;
    cur = cur[part];
  }
  return cur;
}

const FOUNDRY_DATA_REF_RX = /@\{([-.\w]+)\}|@([-.\w]+)/g;

function substituteRollDataPaths(str, rollData, { missingAsZero = false } = {}) {
  let missingPath = false;
  let unresolvedPath = false;
  const resolved = str.replace(FOUNDRY_DATA_REF_RX, (_, braced, bare) => {
    const path = braced ?? bare;
    const val = lookupPath(rollData, path);
    if (val === undefined || val === null) {
      if (missingAsZero) return "0";
      missingPath = true;
      unresolvedPath = true;
      return "NaN";
    }
    const num = toFiniteNumber(val, NaN);
    if (!Number.isFinite(num)) {
      missingPath = true;
      return "NaN";
    }
    return num < 0 ? `(${num})` : String(num);
  });
  return { resolved, missingPath, unresolvedPath };
}

/**
 * Evaluate a T20 numeric or `@path` arithmetic expression deterministically without rolling dice.
 */
export function evaluateDeterministicFormula(raw, rollData = {}, options = {}) {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? { value: raw, deterministic: true } : { value: null, deterministic: false };
  }
  const str = String(raw ?? "").trim();
  if (!str) return { value: null, deterministic: false };

  const { resolved, missingPath, unresolvedPath } = substituteRollDataPaths(str, rollData, options);
  if (missingPath) return { value: null, deterministic: false, missingPath: true, unresolvedPath };
  const compact = resolved.replace(/\s+/g, " ").trim().toLowerCase();
  if (!/^[a-z0-9+\-*/().,\s]+$/.test(compact)) {
    return { value: null, deterministic: false };
  }
  const value = parseArithmeticExpression(compact);
  if (value === null || !Number.isFinite(value)) {
    return { value: null, deterministic: false };
  }
  return { value, deterministic: true };
}

const DEFAULT_MODE_PRIORITY = Object.freeze({
  custom: 0,
  multiply: 10,
  add: 20,
  subtract: 20,
  downgrade: 30,
  upgrade: 40,
  override: 50,
});

function roundClean(num) {
  return Math.round(num * 1000) / 1000;
}

function formatSignedClean(num) {
  const n = roundClean(toFiniteNumber(num, 0));
  if (Object.is(n, -0) || n === 0) return "+0";
  return n > 0 ? `+${n}` : `${n}`;
}

function checkCachedEligibility(ef, rawChange, phase, replacementData, eligibilityCache) {
  if (typeof ef?.shouldApplyChange !== "function") return true;
  if (!eligibilityCache) return Boolean(ef.shouldApplyChange(rawChange, { phase, replacementData }));
  let byChange = eligibilityCache.get(ef);
  if (!byChange) {
    byChange = new Map();
    eligibilityCache.set(ef, byChange);
  }
  let byPhase = byChange.get(rawChange);
  if (!byPhase) {
    byPhase = new Map();
    byChange.set(rawChange, byPhase);
  }
  if (byPhase.has(phase)) return byPhase.get(phase);
  const allowed = Boolean(ef.shouldApplyChange(rawChange, { phase, replacementData }));
  byPhase.set(phase, allowed);
  return allowed;
}

export function collectEffectChanges(ef, rollData = {}, { deferEligibility = false, eligibilityCache = null } = {}) {
  // Foundry v14 canonical source is `system.changes`; fall back to legacy `changes` only when absent.
  // Never deduplicate identical entries within the same list (two +2 changes are both applied by Foundry).
  const rawChanges = Array.isArray(ef?.system?.changes) && ef.system.changes.length > 0
    ? ef.system.changes
    : Array.isArray(ef?.changes)
      ? ef.changes
      : [];
  const out = [];
  const hasEligibility = !deferEligibility && typeof ef?.shouldApplyChange === "function";
  const replacementData = hasEligibility
    ? (typeof ef.getReplacementData === "function" ? ef.getReplacementData(rollData) : rollData)
    : rollData;
  for (const ch of rawChanges) {
    if (!ch?.key) continue;
    const mode = normalizeChangeMode(ch);
    const phase = typeof ch.phase === "string" && ch.phase.trim() ? ch.phase.trim().toLowerCase() : "initial";
    if (hasEligibility && !checkCachedEligibility(ef, ch, phase, replacementData, eligibilityCache)) continue;
    const priority = ch.priority !== null && ch.priority !== undefined && ch.priority !== "" && Number.isFinite(Number(ch.priority))
      ? Number(ch.priority)
      : (DEFAULT_MODE_PRIORITY[mode] ?? 20);
    const value = ch.value ?? "";
    out.push({ key: String(ch.key), mode, phase, priority, value, rawChange: ch });
  }
  return out;
}

/**
 * Consume at most one matching T20CP applied/suppressed change record for a specific ActiveEffect change.
 * Matches by effect identity (effectUuid preferred, falling back to effectId), phase, mode/type, and raw value.
 */
function consumeT20CPChangeMatch(pool, ef, ch, { ignoreType = false } = {}) {
  if (!Array.isArray(pool) || pool.length === 0 || !ef || !ch) return false;
  const chPhase = ch.phase || "initial";
  const chRaw = String(ch.value ?? "").trim();
  const chNum = chRaw !== "" ? Number(chRaw) : NaN;

  for (let i = 0; i < pool.length; i++) {
    const rec = pool[i];
    if (!rec) continue;
    if (rec.effectUuid && ef.uuid) {
      if (rec.effectUuid !== ef.uuid) continue;
    } else if (rec.effectId && ef.id) {
      if (rec.effectId !== ef.id) continue;
    } else {
      continue;
    }
    if (rec.phase !== undefined && rec.phase !== null && rec.phase !== "") {
      if (String(rec.phase).trim().toLowerCase() !== chPhase) continue;
    }
    if (!ignoreType && rec.type !== undefined && rec.type !== null && rec.type !== "") {
      if (normalizeChangeMode({ type: rec.type }) !== ch.mode) continue;
    }
    if (rec.rawValue !== undefined) {
      const recRaw = String(rec.rawValue ?? "").trim();
      if (recRaw !== chRaw) {
        const recNum = recRaw !== "" ? Number(recRaw) : NaN;
        if (!(Number.isFinite(recNum) && Number.isFinite(chNum) && recNum === chNum)) continue;
      }
    } else if (rec.value !== undefined) {
      const recVal = String(rec.value ?? "").trim();
      if (recVal !== chRaw) {
        const recNum = recVal !== "" ? Number(recVal) : NaN;
        if (!(Number.isFinite(recNum) && Number.isFinite(chNum) && recNum === chNum)) continue;
      }
    }
    pool.splice(i, 1);
    return true;
  }
  return false;
}

function isOnUseEffect(ef) {
  return Boolean(
    ef?.flags?.tormenta20?.onuse
    || ef?.system?.onuse
    || ef?.type === "onuse",
  );
}

function isEffectCondition(ef) {
  if (ef?.isCondition === true || Boolean(ef?.system?.status)) return true;
  if (ef?.statuses instanceof Set && ef.statuses.size > 0) return true;
  if (Array.isArray(ef?.statuses) && ef.statuses.length > 0) return true;
  return Boolean(ef?.flags?.tormenta20?.condition);
}

function isEffectTemporary(ef) {
  // Align with Tormenta20 1.6.7's native `isTemporary` getter + conditions (avoids `durationScene: false` false positives)
  return Boolean(ef?.isTemporary) || isEffectCondition(ef);
}

function getApplicableEffects(actor, injectedEffects) {
  const source = Array.isArray(injectedEffects)
    ? injectedEffects
    : Array.isArray(actor?.appliedEffects)
      ? actor.appliedEffects
      : typeof actor?.allApplicableEffects === "function"
        ? [...actor.allApplicableEffects()]
        : [];

  return source.filter((ef) => (
    ef
    && !ef.disabled
    && !ef.isSuppressed
    && !isOnUseEffect(ef)
  ));
}

function defaultLocalize(key, data) {
  if (typeof globalThis.game?.i18n?.format === "function" && data) {
    return globalThis.game.i18n.format(key, data);
  }
  if (typeof globalThis.game?.i18n?.localize === "function") {
    return globalThis.game.i18n.localize(key);
  }
  return key;
}

function defaultGetSetting(key, fallback) {
  try {
    const val = globalThis.game?.settings?.get("tormenta20", key);
    return val === undefined ? fallback : Boolean(val);
  } catch {
    return fallback;
  }
}

function defaultRollData(actor) {
  if (typeof actor?.getRollData === "function") {
    try {
      return actor.getRollData() ?? {};
    } catch {
      return {};
    }
  }
  const sys = actor?.system ?? {};
  const nivel = toFiniteNumber(sys.attributes?.nivel?.value, 0);
  const data = {
    nivel,
    meionivel: Math.floor(nivel / 2),
  };
  for (const key of ABILITY_KEYS) {
    data[key] = toFiniteNumber(sys.atributos?.[key]?.value, 0);
  }
  return data;
}

function isEquipmentItemEquipped(item, equipmentSlots) {
  if (equipmentSlots) {
    return toFiniteNumber(item?.system?.equipado2?.slot, 0) > 0;
  }
  return Boolean(item?.system?.equipado);
}

function getActorItemsByType(actor, type) {
  if (Array.isArray(actor?.itemTypes?.[type])) return actor.itemTypes[type];
  if (Array.isArray(actor?.items)) return actor.items.filter((i) => i?.type === type);
  if (actor?.items && typeof actor.items[Symbol.iterator] === "function") {
    return [...actor.items].filter((i) => i?.type === type);
  }
  return [];
}

function formatNonAdditiveValue(mode, raw) {
  const txt = String(raw ?? "").trim();
  if (mode === "override") return `=${txt}`;
  if (mode === "multiply") return `×${txt}`;
  if (mode === "upgrade") return `≥${txt}`;
  if (mode === "downgrade") return `≤${txt}`;
  return txt || "—";
}

function computeStateFromTempDeltas(deltas, { indeterminate = false, polarity = "higher-is-better" } = {}) {
  if (indeterminate) return "neutral";
  let hasPos = false;
  let hasNeg = false;
  let net = 0;
  for (const rawDelta of deltas) {
    const d = polarity === "lower-is-better" ? -rawDelta : rawDelta;
    if (d > 0) hasPos = true;
    else if (d < 0) hasNeg = true;
    net += d;
  }
  if (hasPos && hasNeg) return "mixed";
  if (net > 0) return "buffed";
  if (net < 0) return "debuffed";
  return "neutral";
}

function stateLabelFor(state, localize) {
  switch (state) {
    case "buffed": return localize("PARAGON.Breakdown.StateBuffed");
    case "debuffed": return localize("PARAGON.Breakdown.StateDebuffed");
    case "mixed": return localize("PARAGON.Breakdown.StateMixed");
    default: return localize("PARAGON.Breakdown.StateNeutral");
  }
}

/**
 * Inspect active effects targeting `system.atributos.<attrKey>.{base,value,bonus}`
 * or T20-supported wildcard patterns `system.atributos.*.{value,bonus}` (T20 rejects wildcard `.base`)
 * to provide attribution detail on the attribute line without double counting.
 */
function inspectAttributeEffects(attrKey, effects, rollData, { includeFinal = false } = {}) {
  if (!attrKey || !ABILITY_SET.has(attrKey)) {
    return { details: [], tempDelta: 0, indeterminateTemp: false, finalDelta: 0, finalNonAdditive: false };
  }
  // T20 prepareBaseData computes `.value = .base + .racial` before initial AEs, and prepareAtributos only adds `.bonus`.
  // Direct `.base` AEs therefore never alter `.value` in either phase.
  const validKeys = new Set([
    `system.atributos.${attrKey}.value`,
    `system.atributos.${attrKey}.bonus`,
    "system.atributos.*.value",
    "system.atributos.*.bonus",
  ]);
  const finalValueKeys = new Set([
    `system.atributos.${attrKey}.value`,
    "system.atributos.*.value",
  ]);
  const details = [];
  let tempDelta = 0;
  let indeterminateTemp = false;
  let finalDelta = 0;
  let finalNonAdditive = false;

  for (const ef of effects) {
    const isTemp = isEffectTemporary(ef);
    for (const ch of collectEffectChanges(ef, rollData)) {
      if (!validKeys.has(ch.key)) continue;
      const isSignedAdditive = ch.mode === "add" || ch.mode === "subtract";
      // T20 folds `.bonus` into `.value` before phase="final", so only `.value` changes take effect in final phase
      if (ch.phase === "final") {
        if (!finalValueKeys.has(ch.key)) continue;
        if (!includeFinal) {
          if (isSignedAdditive) {
            const evalRes = evaluateDeterministicFormula(ch.value, rollData);
            if (evalRes.deterministic) {
              const signed = Math.trunc(evalRes.value) * (ch.mode === "subtract" ? -1 : 1);
              finalDelta += signed;
            } else {
              finalNonAdditive = true;
            }
          } else {
            finalNonAdditive = true;
          }
          continue;
        }
      }
      if (isSignedAdditive) {
        const evalRes = evaluateDeterministicFormula(ch.value, rollData);
        if (evalRes.deterministic && evalRes.value !== 0) {
          const val = Math.trunc(evalRes.value) * (ch.mode === "subtract" ? -1 : 1);
          details.push(`${ef.name || "Efeito"} ${formatSigned(val)}`);
          if (isTemp) tempDelta += val;
        } else {
          details.push(`${ef.name || "Efeito"} (${String(ch.value).trim()})`);
          if (isTemp) indeterminateTemp = true;
        }
      } else {
        details.push(`${ef.name || "Efeito"} ${formatNonAdditiveValue(ch.mode, ch.value)}`);
        if (isTemp) indeterminateTemp = true;
      }
    }
  }
  return { details, tempDelta, indeterminateTemp, finalDelta, finalNonAdditive };
}

function makeEffectEntry(efName, mode, rawValue, rollData, isTemp, isCond, localize, { allowSubtract = true } = {}) {
  const isAdditive = mode === "add" || (allowSubtract && mode === "subtract");
  if (isAdditive) {
    const evalRes = evaluateDeterministicFormula(rawValue, rollData);
    if (evalRes.deterministic) {
      const num = Math.trunc(evalRes.value) * (mode === "subtract" ? -1 : 1);
      if (num === 0) return { entry: null, tempDelta: 0, indeterminate: false };
      return {
        entry: {
          label: efName,
          valueText: formatSigned(num),
          numeric: num,
          kind: "additive",
          isTemporary: isTemp,
          isCondition: isCond,
        },
        tempDelta: isTemp ? num : 0,
        indeterminate: false,
      };
    }
    return {
      entry: {
        label: efName,
        detail: localize("PARAGON.Breakdown.NonDeterministic"),
        valueText: String(rawValue ?? "").trim() || "—",
        numeric: null,
        kind: "note",
        isTemporary: isTemp,
        isCondition: isCond,
      },
      tempDelta: 0,
      indeterminate: isTemp,
    };
  }
  return {
    entry: {
      label: efName,
      valueText: formatNonAdditiveValue(mode, rawValue),
      numeric: null,
      kind: mode === "override" || mode === "multiply" ? mode : "note",
      isTemporary: isTemp,
      isCondition: isCond,
    },
    tempDelta: 0,
    indeterminate: isTemp,
  };
}

function findBonusPoolMatch(pool, rawStr, rollData) {
  const normRaw = rawStr.replace(/^\+/, "");
  let idx = pool.indexOf(rawStr);
  if (idx !== -1) return idx;
  idx = pool.findIndex((b) => b.replace(/^\+/, "") === normRaw);
  if (idx !== -1) return idx;
  const { resolved: subRaw, missingPath } = substituteRollDataPaths(rawStr, rollData);
  if (!missingPath) {
    const normSub = subRaw.replace(/\s+/g, "").replace(/^\+/, "");
    idx = pool.findIndex((b) => b.replace(/\s+/g, "").replace(/^\+/, "") === normSub);
    if (idx !== -1) return idx;
  }
  const chEval = evaluateDeterministicFormula(rawStr, rollData);
  if (chEval.deterministic) {
    const targetNum = Math.trunc(chEval.value);
    idx = pool.findIndex((b) => {
      const bEval = evaluateDeterministicFormula(b, rollData);
      return bEval.deterministic && Math.trunc(bEval.value) === targetNum;
    });
  }
  return idx;
}

/**
 * Defense stat descriptor — mirrors Tormenta20 1.6.7 `AttributesFields.prepareDefense`.
 */
export const DEFENSE_DESCRIPTOR = Object.freeze({
  key: "defense",
  scope: "actor",
  polarity: "higher-is-better",
  collect(ctx) {
    const { actor, settings, rollData, sourceSystem, effects, localize } = ctx;
    const system = actor?.system ?? {};
    const defesa = system.attributes?.defesa ?? {};
    const sourceDefesa = sourceSystem?.attributes?.defesa ?? {};

    const total = toFiniteNumber(defesa.value, 10);
    const baseSource = toFiniteNumber(sourceDefesa.base, toFiniteNumber(defesa.base, 10));
    const baseDerived = toFiniteNumber(defesa.base, baseSource);
    const nivel = toFiniteNumber(system.attributes?.nivel?.value, 0);
    const halfLevel = Math.floor(nivel / 2);

    const attrKey = ABILITY_SET.has(defesa.atributo) ? defesa.atributo : "des";
    const attrAbbr = ABILITY_LABELS[attrKey]?.abbr ?? attrKey.toUpperCase();
    const rawAttrVal = toFiniteNumber(system.atributos?.[attrKey]?.value, 0);

    // Equipment selection mirroring T20 prepareDefense (respects equipmentSlots, first armor, first shield, all accessories)
    const equipItems = getActorItemsByType(actor, "equipamento")
      .filter((item) => isEquipmentItemEquipped(item, settings.equipmentSlots));

    const armorItem = equipItems.find((i) => ["leve", "pesada"].includes(i.system?.tipo)) ?? null;
    const shieldItem = equipItems.find((i) => i.system?.tipo === "escudo") ?? null;
    const accessoryItems = equipItems.filter((i) => !["leve", "pesada", "escudo"].includes(i.system?.tipo));

    const attrEffects = inspectAttributeEffects(attrKey, effects, rollData, { includeFinal: false });
    // T20 prepareDefense runs before phase="final". For additive final deltas, subtract finalDelta;
    // for non-additive final overrides on `.value`, recover pre-final ability from intact base+racial+bonus.
    const attrObj = system.atributos?.[attrKey];
    const hasPreFinalParts = attrObj && Number.isFinite(Number(attrObj.base));
    const defenseAttrVal = attrEffects.finalNonAdditive && hasPreFinalParts
      ? toFiniteNumber(attrObj.base, 0) + toFiniteNumber(attrObj.racial, 0) + toFiniteNumber(attrObj.bonus, 0)
      : rawAttrVal - attrEffects.finalDelta;
    const isHeavyArmor = armorItem?.system?.tipo === "pesada";
    const heavyMaxAtr = isHeavyArmor ? toFiniteNumber(armorItem.system?.armadura?.maxAtr, 0) : null;
    const clampAttr = (val) => (isHeavyArmor ? Math.max(0, Math.min(val, heavyMaxAtr)) : val);
    const effectiveAttr = clampAttr(defenseAttrVal);

    const permanentEntries = [];
    const effectEntries = [];
    const notes = [];
    const tempDeltas = [];
    let indeterminateTemp = false;

    // Pre-scan whitelisted defense effects (separating phase === "final" which runs after T20 prepareDefense)
    const applied = ctx.t20cp?.applied ?? null;
    const proneRewrittenPool = (applied?.changes ?? [])
      .filter((c) => c?.key === "system.attributes.defesa.outros" && c?.rewrittenBy === "prone-defense" && (c?.effectUuid || c?.effectId));
    const suppressedOutrosPool = (applied?.suppressed ?? [])
      .filter((s) => s?.key === "system.attributes.defesa.outros" && (s?.effectUuid || s?.effectId));
    const suppressedDefBonusPool = (applied?.suppressed ?? [])
      .filter((s) => s?.key === "system.attributes.defesa.bonus" && (s?.effectUuid || s?.effectId));
    const suppressedDefAccessoryIds = new Set(
      (applied?.suppressed ?? [])
        .filter((s) => s?.key === "system.attributes.defesa.bonus" && s?.reason === "not-stacking" && !s?.effectId && (s?.item?.id || s?.sourceItemId))
        .map((s) => s.item?.id ?? s.sourceItemId),
    );
    const baseNonAddOverrides = [];
    const outrosNonAddOverrides = [];
    const outrosOps = [];
    let outrosOpOrder = 0;
    const activeDefenseChanges = [];
    const finalBonusChanges = [];
    let finalCondiDelta = 0;
    for (const ef of effects) {
      const isTemp = isEffectTemporary(ef);
      const isCond = isEffectCondition(ef);
      const efName = ef.name || localize("PARAGON.Breakdown.EffectFallback");
      for (const ch of collectEffectChanges(ef, rollData)) {
        if (ch.key === "system.attributes.defesa.value") {
          // Initial changes to defesa.value are overwritten by prepareDefense; final-phase changes apply directly
          if (ch.phase === "final") {
            activeDefenseChanges.push({ ef, efName, isTemp, isCond, ch });
          }
          continue;
        }
        if (!DEFENSE_AE_KEYS.has(ch.key)) continue;
        // Skip effect-specific suppressed defesa.bonus changes before either phase branch handles them
        if (ch.key === "system.attributes.defesa.bonus" && consumeT20CPChangeMatch(suppressedDefBonusPool, ef, ch)) {
          continue;
        }
        if (ch.phase === "final") {
          if (ch.key === "system.attributes.defesa.bonus" && ch.mode === "add") {
            finalBonusChanges.push(String(ch.value ?? "").trim());
          } else if (ch.key === "system.attributes.defesa.condi" && (ch.mode === "add" || ch.mode === "subtract")) {
            const ev = evaluateDeterministicFormula(ch.value, rollData);
            if (ev.deterministic) {
              finalCondiDelta += Math.trunc(ev.value) * (ch.mode === "subtract" ? -1 : 1);
            }
          }
          continue;
        }
        // Per-change matching for T20CP `prone-defense` (rewrite `downgrade -5` -> `add -5`, skip duplicate suppressed)
        let effectiveCh = ch;
        if (ch.key === "system.attributes.defesa.outros") {
          if (ch.mode === "downgrade" && consumeT20CPChangeMatch(proneRewrittenPool, ef, ch, { ignoreType: true })) {
            effectiveCh = { ...ch, mode: "add" };
          } else if (consumeT20CPChangeMatch(suppressedOutrosPool, ef, ch)) {
            continue;
          }
          outrosOps.push({ ef, efName, isTemp, isCond, ch: effectiveCh, priority: effectiveCh.priority, order: outrosOpOrder++ });
        }
        activeDefenseChanges.push({ ef, efName, isTemp, isCond, ch: effectiveCh });
        if (effectiveCh.key === "system.attributes.defesa.base" && effectiveCh.mode !== "add" && effectiveCh.mode !== "subtract") {
          baseNonAddOverrides.push(`${efName} ${formatNonAdditiveValue(effectiveCh.mode, effectiveCh.value)}`);
        }
        if (effectiveCh.key === "system.attributes.defesa.outros" && effectiveCh.mode !== "add" && effectiveCh.mode !== "subtract") {
          outrosNonAddOverrides.push(`${efName} ${formatNonAdditiveValue(effectiveCh.mode, effectiveCh.value)}`);
        }
      }
    }

    // 1. Base (if overridden/multiplied by an AE, use effective derived base so formula & sum stay accurate)
    const baseVal = baseNonAddOverrides.length ? baseDerived : baseSource;
    permanentEntries.push({
      label: localize("PARAGON.Breakdown.Base"),
      detail: baseNonAddOverrides.length ? baseNonAddOverrides.join(", ") : undefined,
      valueText: String(baseVal),
      numeric: baseVal,
      kind: "additive",
    });

    // 2. Progressive defense (optional T20 rule)
    if (settings.progressiveDefense) {
      permanentEntries.push({
        label: localize("PARAGON.Breakdown.HalfLevel"),
        valueText: formatSigned(halfLevel),
        numeric: halfLevel,
        kind: "additive",
      });
    }

    // 3. Attribute (+ indirect AE attribution, post-clamp effective delta)
    const attrDetailParts = [];
    if (isHeavyArmor) {
      if (heavyMaxAtr <= 0) {
        attrDetailParts.push(localize("PARAGON.Breakdown.HeavyArmorNoAttr"));
      } else if (defenseAttrVal > heavyMaxAtr) {
        attrDetailParts.push(localize("PARAGON.Breakdown.HeavyArmorCapped", { max: formatSigned(heavyMaxAtr) }));
      }
    }
    if (attrEffects.details.length) {
      attrDetailParts.push(attrEffects.details.join(", "));
    }
    permanentEntries.push({
      label: `${localize("PARAGON.Breakdown.Ability")} (${attrAbbr})`,
      detail: attrDetailParts.join(" · ") || undefined,
      valueText: formatSigned(effectiveAttr),
      numeric: effectiveAttr,
      kind: "additive",
    });

    if (attrEffects.indeterminateTemp) {
      indeterminateTemp = true;
    } else if (attrEffects.tempDelta !== 0) {
      const effectiveWithoutTemp = clampAttr(defenseAttrVal - attrEffects.tempDelta);
      const effectiveTempAttrDelta = effectiveAttr - effectiveWithoutTemp;
      if (effectiveTempAttrDelta !== 0) {
        tempDeltas.push(effectiveTempAttrDelta);
      }
    }

    // 4. Equipment (1st armor, 1st shield, accessories)
    if (armorItem) {
      const val = toFiniteNumber(armorItem.system?.armadura?.value, 0);
      if (val !== 0) {
        permanentEntries.push({
          label: armorItem.name || localize("PARAGON.PaperDoll.Armor"),
          detail: localize("PARAGON.PaperDoll.Armor"),
          valueText: formatSigned(val),
          numeric: val,
          kind: "additive",
        });
      }
    }
    if (shieldItem) {
      const val = toFiniteNumber(shieldItem.system?.armadura?.value, 0);
      if (val !== 0) {
        permanentEntries.push({
          label: shieldItem.name || localize("PARAGON.PaperDoll.OffHand"),
          detail: localize("PARAGON.Breakdown.Shield"),
          valueText: formatSigned(val),
          numeric: val,
          kind: "additive",
        });
      }
    }
    for (const acc of accessoryItems) {
      if (acc.id && suppressedDefAccessoryIds.has(acc.id)) continue;
      const val = toFiniteNumber(acc.system?.armadura?.value, 0);
      if (val !== 0) {
        permanentEntries.push({
          label: acc.name || localize("PARAGON.Breakdown.Accessory"),
          detail: localize("PARAGON.Breakdown.Accessory"),
          valueText: formatSigned(val),
          numeric: val,
          kind: "additive",
        });
      }
    }

    // 5. Manual "Outros" from _source (replay mixed non-add + add ops in order when deterministic)
    const outrosSource = toFiniteNumber(sourceDefesa.outros, toFiniteNumber(defesa.outros, 0));
    const outrosDerived = toFiniteNumber(defesa.outros, outrosSource);
    const hasMixedOutrosReplay = outrosNonAddOverrides.length > 0 && outrosOps.some((o) => o.ch.mode === "add" || o.ch.mode === "subtract");
    const setOutrosInRollData = (rd, val) => {
      if (!rd || rd.attributes?.defesa?.outros === val) return rd;
      return {
        ...rd,
        attributes: {
          ...(rd.attributes ?? {}),
          defesa: { ...(rd.attributes?.defesa ?? {}), outros: val },
        },
      };
    };
    const outrosReplayOpts = { setSelfInRollData: setOutrosInRollData };
    const outrosReplay = hasMixedOutrosReplay
      ? replayNumericSkillField(outrosSource, outrosOps, rollData, localize, outrosReplayOpts)
      : null;
    const useOutrosReplay = Boolean(outrosReplay && !outrosReplay.uncertain);

    if (useOutrosReplay) {
      if (outrosSource !== 0) {
        permanentEntries.push({
          label: localize("PARAGON.Breakdown.ManualOther"),
          detail: outrosReplay.hadOverride ? localize("PARAGON.Breakdown.Superseded") : undefined,
          valueText: formatSigned(outrosSource),
          numeric: outrosReplay.hadOverride ? null : outrosSource,
          kind: "additive",
          superseded: outrosReplay.hadOverride,
        });
      }
      for (const rec of outrosReplay.records) {
        effectEntries.push(rec.entry);
      }
      const permOutrosReplay = replayNumericSkillField(
        outrosSource,
        outrosOps.filter((o) => !o.isTemp),
        rollData,
        localize,
        outrosReplayOpts,
      );
      if (permOutrosReplay.uncertain) {
        indeterminateTemp = true;
      } else {
        const netOutrosTemp = zeroNoise(outrosReplay.value - permOutrosReplay.value);
        if (netOutrosTemp !== 0) tempDeltas.push(netOutrosTemp);
      }
    } else {
      const effectiveOutrosForPerm = outrosNonAddOverrides.length ? outrosDerived : outrosSource;
      if (effectiveOutrosForPerm !== 0 || outrosNonAddOverrides.length) {
        permanentEntries.push({
          label: localize("PARAGON.Breakdown.ManualOther"),
          detail: outrosNonAddOverrides.length ? outrosNonAddOverrides.join(", ") : undefined,
          valueText: formatSigned(effectiveOutrosForPerm),
          numeric: effectiveOutrosForPerm,
          kind: "additive",
        });
      }
    }

    // 6. Active Effects on whitelisted defense keys (already phase-filtered)
    const bonusPool = Array.isArray(defesa.bonus) ? defesa.bonus.map((b) => String(b ?? "").trim()).filter(Boolean) : [];
    const remainingBonusPool = [...bonusPool];
    // Strip any phase="final" bonus entries (they ran after prepareDefense and never entered defesa.value)
    for (const finalRaw of finalBonusChanges) {
      const idx = findBonusPoolMatch(remainingBonusPool, finalRaw, rollData);
      if (idx !== -1) remainingBonusPool.splice(idx, 1);
    }
    let attributedCondi = 0;

    for (const { efName, isTemp, isCond, ch } of activeDefenseChanges) {
      if (ch.key === "system.attributes.defesa.atributo") {
        effectEntries.push({
          label: efName,
          detail: localize("PARAGON.Breakdown.ChangesAbility"),
          valueText: String(ch.value ?? "").toUpperCase() || "—",
          numeric: null,
          kind: "note",
          isTemporary: isTemp,
          isCondition: isCond,
        });
        if (isTemp) indeterminateTemp = true;
        continue;
      }

      if (ch.key === "system.attributes.defesa.bonus") {
        const rawStr = String(ch.value ?? "").trim();
        const poolIdx = findBonusPoolMatch(remainingBonusPool, rawStr, rollData);
        // Only credit a defesa.bonus change if it actually appears in the actor's prepared defesa.bonus[] array
        if (poolIdx === -1) continue;
        // Use the prepared term from defesa.bonus[] so initial-phase @path values match what prepareDefense summed
        const preparedTerm = remainingBonusPool[poolIdx];
        remainingBonusPool.splice(poolIdx, 1);

        const res = makeEffectEntry(efName, ch.mode, preparedTerm, rollData, isTemp, isCond, localize, { allowSubtract: false });
        if (res.entry) effectEntries.push(res.entry);
        if (res.tempDelta !== 0) tempDeltas.push(res.tempDelta);
        if (res.indeterminate) indeterminateTemp = true;
        continue;
      }

      // base, outros, condi
      if (ch.key === "system.attributes.defesa.outros" && useOutrosReplay) continue;
      if (ch.mode === "add" || ch.mode === "subtract") {
        // If base/outros was overridden by a non-add change, skip double-counting adds already folded into derived value
        if (ch.key === "system.attributes.defesa.base" && baseNonAddOverrides.length) continue;
        if (ch.key === "system.attributes.defesa.outros" && outrosNonAddOverrides.length) continue;
      }
      const res = makeEffectEntry(efName, ch.mode, ch.value, rollData, isTemp, isCond, localize, { allowSubtract: true });
      if (res.entry) {
        if (ch.key === "system.attributes.defesa.condi" && res.entry.numeric !== null) {
          attributedCondi += res.entry.numeric;
        }
        effectEntries.push(res.entry);
      }
      if (res.tempDelta !== 0) tempDeltas.push(res.tempDelta);
      if (res.indeterminate) indeterminateTemp = true;
    }

    // Suppressed non-stacking defense bonuses reported by T20CP `source-stacking`
    for (const sup of applied?.suppressed ?? []) {
      if (sup?.key !== "system.attributes.defesa.bonus" || sup?.reason !== "not-stacking") continue;
      effectEntries.push({
        label: sup.label || localize("PARAGON.Breakdown.EffectFallback"),
        detail: localize("PARAGON.Breakdown.NotStacking"),
        valueText: formatSuppressedValue(sup.value),
        numeric: null,
        kind: "note",
        superseded: true,
        isTemporary: false,
        isCondition: false,
      });
    }

    // Remaining entries in defesa.bonus[] not matched to an AE
    for (const rawBonus of remainingBonusPool) {
      const evalRes = evaluateDeterministicFormula(rawBonus, rollData);
      if (evalRes.deterministic) {
        const num = Math.trunc(evalRes.value);
        if (num !== 0) {
          effectEntries.push({
            label: localize("PARAGON.Breakdown.BonusEntry"),
            valueText: formatSigned(num),
            numeric: num,
            kind: "additive",
            isTemporary: false,
            isCondition: false,
          });
        }
      } else {
        effectEntries.push({
          label: localize("PARAGON.Breakdown.BonusEntry"),
          detail: localize("PARAGON.Breakdown.NonDeterministic"),
          valueText: rawBonus,
          numeric: null,
          kind: "note",
          isTemporary: false,
          isCondition: false,
        });
      }
    }

    // Remaining defesa.condi not already attributed to an AE (excluding phase="final" condi deltas)
    const condiTotal = toFiniteNumber(defesa.condi, 0) - finalCondiDelta;
    const unattributedCondi = condiTotal - attributedCondi;
    if (unattributedCondi !== 0) {
      effectEntries.push({
        label: localize("PARAGON.Combat.Conditions"),
        valueText: formatSigned(unattributedCondi),
        numeric: unattributedCondi,
        kind: "additive",
        isTemporary: true,
        isCondition: true,
      });
      tempDeltas.push(unattributedCondi);
    }

    // Reconcile against T20 authoritative defesa.value (never influences state)
    const additiveSum = [...permanentEntries, ...effectEntries]
      .filter((e) => e.kind === "additive" && Number.isFinite(e.numeric))
      .reduce((acc, e) => acc + e.numeric, 0);
    const unattributedDelta = total - additiveSum;

    const groups = [
      { id: "permanent", label: localize("PARAGON.Breakdown.GroupPermanent"), entries: permanentEntries },
    ];
    if (effectEntries.length) {
      groups.push({ id: "effects", label: localize("PARAGON.Breakdown.GroupEffects"), entries: effectEntries });
    }
    if (unattributedDelta !== 0) {
      groups.push({
        id: "unattributed",
        label: localize("PARAGON.Breakdown.GroupUnattributed"),
        entries: [{
          label: localize("PARAGON.Breakdown.Unattributed"),
          valueText: formatSigned(unattributedDelta),
          numeric: unattributedDelta,
          kind: "additive",
        }],
      });
    }

    const state = computeStateFromTempDeltas(tempDeltas, {
      indeterminate: indeterminateTemp,
      polarity: this.polarity,
    });

    return {
      key: this.key,
      title: localize("PARAGON.Header.Defense"),
      total,
      state,
      stateLabel: stateLabelFor(state, localize),
      groups,
      notes,
      meta: {
        outrosSource,
        outrosDerived,
        outrosHasEffectDelta: outrosDerived !== outrosSource,
        atributoSource: ABILITY_SET.has(sourceDefesa.atributo) ? sourceDefesa.atributo : attrKey,
      },
    };
  },
});

/**
 * Spell DC (Reference) stat descriptor — matches Tormenta20 1.6.7 `prepareFinalAttributes` on character spells.
 */
export const SPELL_DC_DESCRIPTOR = Object.freeze({
  key: "spellDC",
  scope: "actor",
  polarity: "higher-is-better",
  collect(ctx) {
    const { actor, rollData, effects, localize, t20cp } = ctx;
    const system = actor?.system ?? {};
    const spellDCFixed = Boolean(t20cp?.isActive?.("spell-dc-bonus"));
    const applied = t20cp?.applied ?? null;

    const baseVal = 10;
    const nivel = toFiniteNumber(system.attributes?.nivel?.value, 0);
    const halfLevel = Math.floor(nivel / 2);
    const rawCastKey = String(system.attributes?.conjuracao ?? "").trim();
    const castAttrKey = ABILITY_SET.has(rawCastKey) ? rawCastKey : "";
    const castAttrAbbr = castAttrKey ? (ABILITY_LABELS[castAttrKey]?.abbr ?? castAttrKey.toUpperCase()) : "—";
    const castAttrMod = castAttrKey ? toFiniteNumber(system.atributos?.[castAttrKey]?.value, 0) : 0;

    // Native T20 1.6.7 ignores attributes.cd on character spells (10 + floor(nivel/2) + mod);
    // T20CP `spell-dc-bonus` makes spells use actor.system.attributes.cd + mod.
    const baseActorCd = baseVal + halfLevel;
    const actorCd = spellDCFixed ? toFiniteNumber(system.attributes?.cd, baseActorCd) : baseActorCd;
    const total = actorCd + castAttrMod;

    const permanentEntries = [
      {
        label: localize("PARAGON.Breakdown.Base"),
        valueText: String(baseVal),
        numeric: baseVal,
        kind: "additive",
      },
      {
        label: localize("PARAGON.Breakdown.HalfLevel"),
        valueText: formatSigned(halfLevel),
        numeric: halfLevel,
        kind: "additive",
      },
    ];

    const attrEffects = inspectAttributeEffects(castAttrKey, effects, rollData, { includeFinal: true });
    permanentEntries.push({
      label: castAttrKey
        ? `${localize("PARAGON.Spells.KeyAbility")} (${castAttrAbbr})`
        : localize("PARAGON.Spells.KeyAbility"),
      detail: castAttrKey
        ? (attrEffects.details.join(", ") || undefined)
        : localize("PARAGON.Breakdown.NoCastAbility"),
      valueText: castAttrKey ? formatSigned(castAttrMod) : "—",
      numeric: castAttrKey ? castAttrMod : 0,
      kind: "additive",
    });

    const effectEntries = [];
    const notes = [];
    const tempDeltas = [];
    let indeterminateTemp = false;

    if (attrEffects.indeterminateTemp) {
      indeterminateTemp = true;
    } else if (attrEffects.tempDelta !== 0) {
      tempDeltas.push(attrEffects.tempDelta);
    }

    // Active effects targeting system.attributes.cd
    let hasGlobalCdEffect = false;
    const cdInitOps = [];
    const cdFinalOps = [];
    const suppressedCdPool = spellDCFixed
      ? (applied?.suppressed ?? []).filter((s) => s?.key === "system.attributes.cd" && (s?.effectUuid || s?.effectId))
      : [];
    let cdOpOrder = 0;
    for (const ef of effects) {
      const isTemp = isEffectTemporary(ef);
      const isCond = isEffectCondition(ef);
      const efName = ef.name || localize("PARAGON.Breakdown.EffectFallback");
      for (const ch of collectEffectChanges(ef, rollData)) {
        if (!SPELL_DC_AE_KEYS.has(ch.key)) continue;
        hasGlobalCdEffect = true;
        if (spellDCFixed) {
          if (consumeT20CPChangeMatch(suppressedCdPool, ef, ch)) continue;
          const op = { ef, efName, isTemp, isCond, ch, priority: ch.priority, order: cdOpOrder++ };
          if (ch.phase === "final") cdFinalOps.push(op);
          else cdInitOps.push(op);
          continue;
        }
        const evalRes = ch.mode === "add" ? evaluateDeterministicFormula(ch.value, rollData) : { deterministic: false };
        const valTxt = ch.mode === "add" && evalRes.deterministic
          ? formatSigned(Math.trunc(evalRes.value))
          : formatNonAdditiveValue(ch.mode, ch.value);
        effectEntries.push({
          label: efName,
          detail: localize("PARAGON.Breakdown.NotAppliedToSpells"),
          valueText: valTxt,
          numeric: null,
          kind: "note",
          isTemporary: isTemp,
          isCondition: isCond,
        });
      }
    }

    if (spellDCFixed) {
      let cdContribSum = 0;
      const cdContribEntries = [];
      for (const contrib of applied?.contributions ?? []) {
        if (contrib?.path !== "system.attributes.cd") continue;
        const val = Number(contrib.value);
        if (!Number.isFinite(val) || val === 0) continue;
        cdContribSum = zeroNoise(cdContribSum + val);
        const entry = {
          label: contrib.label || localize("PARAGON.Breakdown.BonusEntry"),
          valueText: formatSigned(val),
          numeric: val,
          kind: "additive",
          isTemporary: false,
          isCondition: false,
        };
        cdContribEntries.push(entry);
        effectEntries.push(entry);
      }
      if (cdInitOps.length > 0 || cdFinalOps.length > 0) {
        // T20CP applies Fortalecimento Arcano (and any pre-AE cd contributions) before Active Effects run.
        // Seed and update @attributes.cd per step so self-referential formulas read the replayed CD, not the finished CD.
        const setCdInRollData = (rd, val) => {
          if (!rd || rd.attributes?.cd === val) return rd;
          return { ...rd, attributes: { ...(rd.attributes ?? {}), cd: val } };
        };
        const baseCdWithContribs = zeroNoise(baseActorCd + cdContribSum);
        const cdReplayOpts = { setSelfInRollData: setCdInRollData };
        const initReplay = replayNumericSkillField(baseCdWithContribs, cdInitOps, rollData, localize, cdReplayOpts);
        const finalReplay = replayNumericSkillField(initReplay.value, cdFinalOps, rollData, localize, cdReplayOpts);
        const allRecords = [...initReplay.records, ...finalReplay.records];
        if (initReplay.hadOverride || finalReplay.hadOverride) {
          for (const e of permanentEntries) {
            if (e.label === localize("PARAGON.Breakdown.Base") || e.label === localize("PARAGON.Breakdown.HalfLevel")) {
              e.superseded = true;
              e.numeric = null;
              e.detail = localize("PARAGON.Breakdown.Superseded");
            }
          }
          for (const e of cdContribEntries) {
            e.superseded = true;
            e.numeric = null;
            e.detail = localize("PARAGON.Breakdown.Superseded");
          }
          if (finalReplay.hadOverride) {
            for (const rec of initReplay.records) {
              rec.superseded = true;
              rec.entry.superseded = true;
              rec.entry.numeric = null;
              rec.entry.detail = localize("PARAGON.Breakdown.Superseded");
            }
          }
        }
        for (const rec of allRecords) {
          if (!rec.superseded && rec.entry.kind === "note" && Number.isFinite(rec.delta)) {
            const num = rec.op?.ch?.mode === "override" ? rec.value : rec.delta;
            effectEntries.push({ ...rec.entry, kind: "additive", numeric: num });
          } else {
            effectEntries.push(rec.entry);
          }
        }
        if (initReplay.uncertain || finalReplay.uncertain) {
          indeterminateTemp = true;
        } else {
          const permInit = replayNumericSkillField(baseCdWithContribs, cdInitOps.filter((o) => !o.isTemp), rollData, localize, cdReplayOpts);
          const permFinal = replayNumericSkillField(permInit.value, cdFinalOps.filter((o) => !o.isTemp), rollData, localize, cdReplayOpts);
          if (permInit.uncertain || permFinal.uncertain) {
            indeterminateTemp = true;
          } else {
            const netCdTempDelta = zeroNoise(finalReplay.value - permFinal.value);
            if (netCdTempDelta !== 0) tempDeltas.push(netCdTempDelta);
          }
        }
      }
    } else if (hasGlobalCdEffect) {
      notes.push(localize("PARAGON.Breakdown.SpellCDGlobalEffectNote"));
    }

    // Count spells with a valid save whose effective DC differs from reference DC
    const spells = getActorItemsByType(actor, "magia");
    let divergentCount = 0;
    for (const spell of spells) {
      const res = spell?.system?.resistencia;
      const saveTxt = String(res?.txt ?? "").trim();
      const saveAttr = String(res?.atributo ?? "").trim();
      if (!saveTxt || !saveAttr) continue;
      const itemCd = toFiniteNumber(res?.cd, NaN);
      if (Number.isFinite(itemCd) && itemCd > 0) {
        if (itemCd !== total) divergentCount++;
      } else {
        const itemBonus = toFiniteNumber(res?.bonus, 0);
        if (saveAttr !== castAttrKey || itemBonus !== 0) divergentCount++;
      }
    }

    if (divergentCount > 0) {
      const noteKey = divergentCount === 1
        ? "PARAGON.Breakdown.SpellCDDivergentOne"
        : "PARAGON.Breakdown.SpellCDDivergentMany";
      notes.push(localize(noteKey, { count: divergentCount }));
    }

    const groups = [
      { id: "permanent", label: localize("PARAGON.Breakdown.GroupPermanent"), entries: permanentEntries },
    ];
    if (effectEntries.length) {
      groups.push({ id: "effects", label: localize("PARAGON.Breakdown.GroupEffects"), entries: effectEntries });
    }
    if (spellDCFixed) {
      const additiveSum = [...permanentEntries, ...effectEntries]
        .filter((e) => e.kind === "additive" && Number.isFinite(e.numeric))
        .reduce((acc, e) => acc + e.numeric, 0);
      const unattributedDelta = total - additiveSum;
      if (unattributedDelta !== 0) {
        groups.push({
          id: "unattributed",
          label: localize("PARAGON.Breakdown.GroupUnattributed"),
          entries: [{
            label: localize("PARAGON.Breakdown.Unattributed"),
            valueText: formatSigned(unattributedDelta),
            numeric: unattributedDelta,
            kind: "additive",
          }],
        });
      }
    }

    const state = computeStateFromTempDeltas(tempDeltas, {
      indeterminate: indeterminateTemp,
      polarity: this.polarity,
    });

    return {
      key: this.key,
      title: localize("PARAGON.Breakdown.SpellDCTitle"),
      subtitle: localize("PARAGON.Breakdown.SpellDCSubtitle"),
      total,
      state,
      stateLabel: stateLabelFor(state, localize),
      groups,
      notes,
      meta: {
        hasSpells: spells.length > 0,
        castAttrKey,
        divergentCount,
      },
    };
  },
});

/**
 * Ability stat descriptor — mirrors Tormenta20 1.6.7 `prepareBaseAtributos` + `prepareAtributos`.
 *
 * Order in T20 1.6.7:
 * 1. `prepareBaseAtributos`: `atr.value = atr.base + atr.racial` (from `_source`)
 * 2. `applyActiveEffects("initial")`: `.value` and `.bonus` (direct or wildcard `*.value`/`*.bonus`) take effect; `.base`/`.racial` do not.
 * 3. `prepareAtributos`: `atr.value += atr.bonus`
 * 4. `applyActiveEffects("final")`: only `.value` (direct or wildcard `*.value`) takes effect.
 */
const ABILITY_VALUE_MIN = -5;
const FLOAT_EPS = 1e-9;

function zeroNoise(n) {
  return Math.abs(n) < FLOAT_EPS ? 0 : n;
}

function clampMinIfChanged(rawNext, cur, min) {
  if (min == null || rawNext === cur) return rawNext;
  return rawNext < min ? min : rawNext;
}

function getFormulaReferencedAbilities(formula, castAttrKey) {
  const refs = [];
  const str = String(formula ?? "");
  if (!str.includes("@")) return refs;
  const rx = new RegExp(FOUNDRY_DATA_REF_RX.source, "g");
  let m;
  while ((m = rx.exec(str))) {
    const path = m[1] ?? m[2];
    if (ABILITY_KEYS.includes(path)) {
      refs.push({ key: path, field: "value", isScalar: true });
    } else if (path === "atributoChave") {
      refs.push({ key: ABILITY_KEYS.includes(castAttrKey) ? castAttrKey : null, field: "value", isScalar: true, isCastKey: true });
    } else {
      const attrMatch = /^atributos\.(for|des|con|int|sab|car)\.(value|bonus|base|racial)\b/.exec(path);
      if (attrMatch) {
        refs.push({ key: attrMatch[1], field: attrMatch[2], isScalar: false });
      }
    }
  }
  return refs;
}

function buildPhaseRollData(baseRollData, scalarValues, liveAtributos, castAttrKey) {
  const snap = { ...baseRollData, atributos: liveAtributos };
  for (const k of ABILITY_KEYS) {
    snap[k] = scalarValues[k];
  }
  if (ABILITY_KEYS.includes(castAttrKey)) {
    snap.atributoChave = scalarValues[castAttrKey];
  }
  return snap;
}

/**
 * Simulates Tormenta20's full 6-ability preparation pipeline in global priority order per phase:
 * 1. `prepareBaseAtributos`: `atr.value = base + racial` for all 6 abilities
 * 2. `applyActiveEffects("initial")`: all `.bonus` and `.value` ops across all 6 abilities in
 *    global priority order, with live nested `atributos.*` fields and frozen phase-start scalars
 * 3. `prepareAtributos`: `atr.value += atr.bonus` for all 6 abilities
 * 4. `applyActiveEffects("final")`: all `.value` ops across all 6 abilities in global priority
 *    order, with live nested `atributos.*` and phase-start scalars (`@for`..`@car`, `@atributoChave`)
 */
const ABILITY_CHANGE_KEY_RX = /^system\.atributos\.(?:(for|des|con|int|sab|car)\.(bonus|value|base|racial)|(\*)\.(bonus|value))$/;

function parseAbilityChangeKey(key) {
  const m = ABILITY_CHANGE_KEY_RX.exec(key);
  if (!m) return null;
  if (m[3] === "*") return { targetKeys: ABILITY_KEYS, field: m[4] };
  return { targetKeys: [m[1]], field: m[2] };
}

function getNestedPath(obj, path) {
  let cur = obj;
  for (const part of path.split(".")) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    cur = cur[part];
  }
  return cur;
}

const STABLE_ROLLDATA_SCALARS = new Set([
  "nivel",
  "attributes.nivel",
  "attributes.nivel.value",
  "meionivel",
  "patamar",
  "circulo",
  "treino",
  "attributes.treino",
  "attributes.cd",
  "ndtreinado",
  "ndsemtreino",
]);

function isStablePreAbilityRollPath(path, sourceSystem) {
  if (STABLE_ROLLDATA_SCALARS.has(path)) return true;
  if (path.startsWith("nvl.")) return true;
  // Top-level Tormenta20 rolltag counters (e.g., @Tormenta, @Tormenta2) are derived from embedded items before effects
  if (!path.includes(".") && getNestedPath(sourceSystem, path) === undefined && /^[A-Z]/.test(path)) return true;
  return false;
}

function formulaReferencesUnreplayedExternal(formula, mutatedPaths, phase, rollData, sourceSystem, isCounterfactual) {
  const str = String(formula ?? "");
  if (!str.includes("@")) return false;
  const rx = new RegExp(FOUNDRY_DATA_REF_RX.source, "g");
  let m;
  while ((m = rx.exec(str))) {
    const path = m[1] ?? m[2];
    if (ABILITY_KEYS.includes(path)) continue;
    if (/^atributos\.(for|des|con|int|sab|car)\.(value|bonus|base|racial)\b/.test(path)) continue;
    for (const mp of mutatedPaths) {
      if (path === mp || path.startsWith(`${mp}.`) || mp.startsWith(`${path}.`)) return true;
    }
    if (path === "atributoChave" || isStablePreAbilityRollPath(path, sourceSystem)) continue;
    const preparedVal = getNestedPath(rollData, path);
    const sourceVal = getNestedPath(sourceSystem, path);
    const isDerivedDiff = preparedVal !== undefined && sourceVal !== preparedVal;
    // During initial phase, prepareDerivedData() has not yet run; any derived field differing from _source is unreplayed.
    if (phase === "initial" && isDerivedDiff) return true;
    // During counterfactual passes in final phase, removing temporary ability effects can change derived fields (e.g. Defense, CD, skills).
    if (isCounterfactual && phase === "final" && (isDerivedDiff || path.startsWith("attributes.") || path.startsWith("pericias."))) {
      return true;
    }
  }
  return false;
}

function prepareAbilitySimulationPlan(actor, effects, rollData, sourceSystem, localize, renderCache = null) {
  const system = actor?.system ?? {};
  const castAttrKey = system.attributes?.conjuracao;
  const mutatedExternalPaths = new Set();
  const initSources = {};
  const initScalars = {};
  const initLiveAtributos = {};

  for (const k of ABILITY_KEYS) {
    const atr = system.atributos?.[k] ?? {};
    const src = sourceSystem?.atributos?.[k] ?? {};
    const baseSource = toFiniteNumber(src.base, toFiniteNumber(atr.base, 0));
    const racialSource = toFiniteNumber(src.racial, toFiniteNumber(atr.racial, 0));
    const bonusSource = toFiniteNumber(src.bonus, 0);
    const startVal = zeroNoise(baseSource + racialSource);
    initSources[k] = { baseSource, racialSource, bonusSource, startVal };
    initScalars[k] = startVal;
    const baseNested = rollData?.atributos?.[k] && typeof rollData.atributos[k] === "object"
      ? { ...rollData.atributos[k] }
      : {};
    initLiveAtributos[k] = { ...baseNested, base: baseSource, racial: racialSource, bonus: bonusSource, value: startVal };
  }

  const probeRollData = buildPhaseRollData(rollData, initScalars, initLiveAtributos, castAttrKey);
  const initialOps = [];
  const finalOps = [];
  const abilityTempEffects = [];
  const seenTempEffects = new Set();
  let order = 0;

  for (const ef of effects) {
    const isTemp = isEffectTemporary(ef);
    const isCond = isEffectCondition(ef);
    const efName = ef.name || localize("PARAGON.Breakdown.EffectFallback");
    const hasReplacement = typeof ef.getReplacementData === "function";
    const hasEligibility = typeof ef.shouldApplyChange === "function";
    const hasCustomEligibility = hasCustomShouldApplyChangeHook(ef);
    for (const ch of collectEffectChanges(ef, probeRollData, { deferEligibility: true })) {
      const parsed = parseAbilityChangeKey(ch.key);
      if (!parsed) {
        if (hasEligibility && ch.phase === "initial") {
          const extRepl = hasReplacement ? ef.getReplacementData(probeRollData) : probeRollData;
          const eligCache = renderCache ? (renderCache._extEligCache ??= new Map()) : null;
          if (!checkCachedEligibility(ef, ch.rawChange, ch.phase, extRepl, eligCache)) continue;
        }
        if (ch.key.startsWith("system.")) {
          const stripped = ch.key.slice("system.".length);
          mutatedExternalPaths.add(stripped);
          if (stripped === "attributes.nivel.value" || stripped === "attributes.nivel") {
            mutatedExternalPaths.add("nivel");
            mutatedExternalPaths.add("meionivel");
            mutatedExternalPaths.add("patamar");
          }
          if (stripped === "attributes.treino" || stripped.startsWith("attributes.treino.")) {
            mutatedExternalPaths.add("treino");
          }
          if (stripped === "attributes.conjuracao" || stripped.startsWith("attributes.conjuracao.")) {
            mutatedExternalPaths.add("atributoChave");
          }
        }
        continue;
      }
      if (isTemp && !seenTempEffects.has(ef)) {
        seenTempEffects.add(ef);
        abilityTempEffects.push(ef);
      }
      for (const k of parsed.targetKeys) {
        const item = { ef, efName, isTemp, isCond, ch, attrKey: k, field: parsed.field, order: order++, hasReplacement, hasEligibility, hasCustomEligibility };
        if (ch.phase === "final") {
          finalOps.push(item);
        } else {
          initialOps.push(item);
        }
      }
    }
  }

  const byPriority = (a, b) => (a.ch.priority - b.ch.priority) || (a.order - b.order);
  initialOps.sort(byPriority);
  finalOps.sort(byPriority);

  return {
    rollData,
    probeRollData,
    sourceSystem,
    castAttrKey,
    mutatedExternalPaths,
    initSources,
    initScalars,
    initialOps,
    finalOps,
    abilityTempEffects,
    localize,
    fullEligibilityCache: new Map(),
    fullPhaseScalars: { initial: null, final: null },
  };
}

function simulateAllAbilitiesPass(
  plan,
  { excludeTemporary = false, excludeEffects = null, numericOnly = false } = {},
) {
  const {
    rollData,
    sourceSystem,
    castAttrKey,
    mutatedExternalPaths,
    initSources,
    initScalars,
    initialOps,
    finalOps,
    localize,
  } = plan;
  const state = {};
  const liveAtributos = {};

  for (const k of ABILITY_KEYS) {
    const { baseSource, racialSource, bonusSource, startVal } = initSources[k];
    const baseNested = rollData?.atributos?.[k] && typeof rollData.atributos[k] === "object"
      ? { ...rollData.atributos[k] }
      : {};
    liveAtributos[k] = { ...baseNested, base: baseSource, racial: racialSource, bonus: bonusSource, value: startVal };

    if (numericOnly) {
      state[k] = {
        cur: { value: startVal, bonus: bonusSource, base: baseSource, racial: racialSource },
        uncertain: { value: false, bonus: false, base: false, racial: false },
      };
      continue;
    }

    const baseRec = { label: localize("PARAGON.Breakdown.Base"), numeric: baseSource, superseded: false, consumedByOverride: false };
    const racialRec = racialSource !== 0 ? { label: localize("PARAGON.Breakdown.Racial"), numeric: racialSource, superseded: false, consumedByOverride: false } : null;
    const manualBonusRec = bonusSource !== 0 ? { label: localize("PARAGON.Breakdown.ManualBonus"), numeric: bonusSource, superseded: false, consumedByOverride: false } : null;

    const initValSet = [baseRec, ...(racialRec ? [racialRec] : [])];
    const initBonusSet = manualBonusRec ? [manualBonusRec] : [];

    state[k] = {
      baseSource,
      racialSource,
      bonusSource,
      baseRec,
      racialRec,
      manualBonusRec,
      cur: { value: startVal, bonus: bonusSource, base: baseSource, racial: racialSource },
      uncertain: { value: false, bonus: false, base: false, racial: false },
      deps: {
        value: new Set(initValSet),
        bonus: new Set(initBonusSet),
        base: new Set([baseRec]),
        racial: new Set(racialRec ? [racialRec] : []),
      },
      directAdditive: {
        value: new Set(initValSet),
        bonus: new Set(initBonusSet),
      },
      bonusRecords: [],
      initValRecords: [],
      finalValRecords: [],
      shadowTempRecords: [],
    };
  }

  const initialRollData = buildPhaseRollData(rollData, initScalars, liveAtributos, castAttrKey);

  const applyOp = (op, phaseRollData, phase, scalarUncertain, scalarDeps, phaseReplacements, phaseEligibility) => {
    if (op.isTemp) {
      if (excludeTemporary) return;
      if (excludeEffects && excludeEffects.has(op.ef)) return;
    }
    if (op.hasEligibility && phaseEligibility && !phaseEligibility.get(op.ch.rawChange)) return;
    const st = state[op.attrKey];
    const field = op.field;
    const isVal = field === "value";
    const isShadowOnly = field === "base" || field === "racial" || (phase === "final" && field === "bonus");
    const min = isVal ? ABILITY_VALUE_MIN : null;
    const cur = st.cur[field];
    const records = numericOnly || isShadowOnly
      ? null
      : (phase === "final" ? st.finalValRecords : (isVal ? st.initValRecords : st.bonusRecords));

    // Scalar refs (@for..@car, @atributoChave) use phase-start uncertainty & provenance; nested @atributos.* use live state
    const refs = getFormulaReferencedAbilities(op.ch.value, castAttrKey);
    const formulaDeps = numericOnly ? null : new Set();
    const isCounterfactual = excludeTemporary || Boolean(excludeEffects);
    let dependsUncertain = formulaReferencesUnreplayedExternal(
      op.ch.value,
      mutatedExternalPaths,
      phase,
      rollData,
      sourceSystem,
      isCounterfactual,
    );
    for (const ref of refs) {
      if (!ref.key) {
        if (ref.isCastKey) dependsUncertain = true;
        continue;
      }
      if (ref.isScalar) {
        if (scalarUncertain[ref.key]) dependsUncertain = true;
        if (formulaDeps) for (const d of scalarDeps[ref.key]) formulaDeps.add(d);
      } else {
        const refSt = state[ref.key];
        if (refSt.uncertain[ref.field]) dependsUncertain = true;
        if (formulaDeps) for (const d of refSt.deps[ref.field]) formulaDeps.add(d);
      }
    }
    // Custom getReplacementData() hooks can alias any phase-start ability into an arbitrary @token;
    // treat them as an opaque dependency on all phase-start abilities so upstream provenance and uncertainty propagate.
    if (op.hasReplacement && hasCustomReplacementDataHook(op.ef) && String(op.ch.value ?? "").includes("@")) {
      for (const k of ABILITY_KEYS) {
        if (scalarUncertain[k]) dependsUncertain = true;
        if (formulaDeps) for (const d of scalarDeps[k]) formulaDeps.add(d);
      }
    }

    const opRollData = phaseReplacements?.has(op.ef) ? phaseReplacements.get(op.ef) : phaseRollData;
    const ev = evaluateDeterministicFormula(op.ch.value, opRollData);

    if (!ev.deterministic || dependsUncertain) {
      st.uncertain[field] = true;
      if (formulaDeps) {
        for (const d of formulaDeps) st.deps[field].add(d);
        if (records) {
          const uRec = {
            ...op,
            kind: "note",
            numeric: null,
            delta: 0,
            valueText: String(op.ch.value ?? "").trim() || "—",
            superseded: false,
            consumedByOverride: false,
            uncertain: true,
          };
          st.deps[field].add(uRec);
          st.directAdditive[field].add(uRec);
          records.push(uRec);
        }
      }
      return;
    }

    const rawVal = ev.value;
    const mode = op.ch.mode;
    const isDeltaZeroTempDep = (d) =>
      Boolean(d.isTemp && (d.attrKey !== op.attrKey || (d.field !== "value" && !(d.field === "bonus" && d.ch?.phase === "initial"))));
    let next = cur;
    let rec = null;

    if (mode === "add" || mode === "subtract") {
      const signed = zeroNoise(rawVal * (mode === "subtract" ? -1 : 1));
      if (signed === 0) {
        // Preserve all upstream temporary provenance (including frozen-scalar same-ability bonus/value deps)
        // when a formula evaluated to 0 (e.g. `@for - 2` where temp +2 cancelled -2).
        if (!numericOnly && formulaDeps) {
          for (const d of formulaDeps) {
            if (d.isTemp) st.deps[field].add(d);
          }
        }
        return;
      }
      next = zeroNoise(clampMinIfChanged(cur + signed, cur, min));
      if (!numericOnly) {
        const delta = zeroNoise(next - cur);
        rec = { ...op, kind: "additive", numeric: delta, delta, rawVal, valueText: formatSignedClean(delta), superseded: false, consumedByOverride: false, uncertain: false };
        if (delta !== 0) {
          for (const d of formulaDeps) st.deps[field].add(d);
          st.deps[field].add(rec);
        } else if (formulaDeps) {
          for (const d of formulaDeps) {
            if (isDeltaZeroTempDep(d)) st.deps[field].add(d);
          }
        }
        if (records) st.directAdditive[field].add(rec);
      }
    } else if (mode === "override") {
      next = zeroNoise(clampMinIfChanged(rawVal, cur, min));
      st.uncertain[field] = false;
      if (!numericOnly) {
        const delta = zeroNoise(next - cur);
        rec = { ...op, kind: "override-value", numeric: next, delta, rawVal, valueText: `= ${formatSignedClean(next)}`, superseded: false, consumedByOverride: false, uncertain: false };
        // When an override targets below the -5 floor and equals cur, Foundry only skips clamping because cur === rawVal;
        // preserve incoming dependencies so the upstream effect that established cur is not mislabelled Superseded.
        if (Number.isFinite(min) && rawVal < min && cur === rawVal) {
          for (const d of formulaDeps) st.deps[field].add(d);
          st.deps[field].add(rec);
        } else {
          st.deps[field] = new Set(formulaDeps);
          st.deps[field].add(rec);
        }
        if (records) st.directAdditive[field] = new Set([rec]);
      }
    } else if (mode === "multiply") {
      next = zeroNoise(clampMinIfChanged(cur * rawVal, cur, min));
      if (!numericOnly) {
        const delta = zeroNoise(next - cur);
        rec = {
          ...op,
          kind: "additive",
          numeric: delta,
          delta,
          rawVal,
          valueText: delta === 0 ? `×${roundClean(rawVal)}` : `${formatSignedClean(delta)} (×${roundClean(rawVal)})`,
          superseded: false,
          consumedByOverride: false,
          uncertain: false,
        };
        if (delta !== 0) {
          for (const d of formulaDeps) st.deps[field].add(d);
          st.deps[field].add(rec);
        } else if (formulaDeps) {
          for (const d of formulaDeps) {
            if (isDeltaZeroTempDep(d)) st.deps[field].add(d);
          }
        }
        if (records) st.directAdditive[field].add(rec);
      }
    } else if (mode === "upgrade" || mode === "downgrade") {
      const bounded = mode === "upgrade" ? Math.max(cur, rawVal) : Math.min(cur, rawVal);
      next = zeroNoise(clampMinIfChanged(bounded, cur, min));
      if (!numericOnly) {
        const delta = zeroNoise(next - cur);
        const sym = mode === "upgrade" ? "≥" : "≤";
        rec = {
          ...op,
          kind: "additive",
          numeric: delta,
          delta,
          rawVal,
          valueText: delta === 0 ? `${sym} ${formatSignedClean(rawVal)}` : `${formatSignedClean(delta)} (${sym} ${formatSignedClean(rawVal)})`,
          superseded: false,
          consumedByOverride: false,
          uncertain: false,
        };
        if (delta !== 0) {
          for (const d of formulaDeps) st.deps[field].add(d);
          st.deps[field].add(rec);
        } else if (formulaDeps) {
          for (const d of formulaDeps) {
            if (isDeltaZeroTempDep(d)) st.deps[field].add(d);
          }
        }
        if (records) st.directAdditive[field].add(rec);
      }
    } else {
      st.uncertain[field] = true;
      if (!numericOnly) {
        rec = {
          ...op,
          kind: "override",
          numeric: null,
          delta: 0,
          valueText: formatNonAdditiveValue(mode, op.ch.value),
          superseded: false,
          consumedByOverride: false,
          uncertain: true,
        };
        for (const d of formulaDeps) st.deps[field].add(d);
        st.deps[field].add(rec);
        if (records) st.directAdditive[field].add(rec);
      }
    }

    st.cur[field] = next;
    liveAtributos[op.attrKey][field] = next;
    if (rec) {
      rec.opRef = op;
      if (records) records.push(rec);
      else if (isShadowOnly && op.isTemp) st.shadowTempRecords.push(rec);
    }
  };

  // Foundry v14 (actor.mjs:238-252) evaluates ef.getReplacementData() and ef.shouldApplyChange() once per
  // effect/change at the start of each phase using that phase's rollData. For counterfactual passes whose
  // full phase-start ability state (base, racial, bonus, value across all 6 abilities) matches the full pass,
  // reuse the cached eligibility result (single-pass guarantee).
  const isFullPass = !excludeTemporary && !excludeEffects;
  const snapshotPhaseAbilities = () => ABILITY_KEYS.map((k) => {
    const a = liveAtributos[k];
    return `${a.base}|${a.racial}|${a.bonus}|${a.value}`;
  }).join(";");
  const buildPhasePrep = (ops, phaseRollData, phase) => {
    let replacements = null;
    let eligibility = null;
    const phaseSnap = snapshotPhaseAbilities();
    const canReuseFullElig = !isFullPass && phaseSnap === plan.fullPhaseScalars[phase];
    if (isFullPass) plan.fullPhaseScalars[phase] = phaseSnap;
    for (const op of ops) {
      if (excludeTemporary && op.isTemp) continue;
      if (excludeEffects && excludeEffects.has(op.ef)) continue;
      if (op.hasReplacement) {
        if (!replacements) replacements = new Map();
        if (!replacements.has(op.ef)) replacements.set(op.ef, op.ef.getReplacementData(phaseRollData));
      }
      if (op.hasEligibility) {
        if (!eligibility) eligibility = new Map();
        const raw = op.ch.rawChange;
        if (!eligibility.has(raw)) {
          if (canReuseFullElig && plan.fullEligibilityCache.has(raw)) {
            eligibility.set(raw, plan.fullEligibilityCache.get(raw));
          } else {
            const opRepl = replacements?.has(op.ef) ? replacements.get(op.ef) : phaseRollData;
            const allowed = Boolean(op.ef.shouldApplyChange(raw, { phase, replacementData: opRepl }));
            eligibility.set(raw, allowed);
            if (isFullPass) plan.fullEligibilityCache.set(raw, allowed);
          }
        }
      }
    }
    return { replacements, eligibility };
  };

  // Phase 1: Initial active effects in global priority order (phase-start scalars are deterministic)
  const initialScalarUncertain = Object.fromEntries(ABILITY_KEYS.map((k) => [k, false]));
  const initialScalarDeps = numericOnly ? null : Object.fromEntries(ABILITY_KEYS.map((k) => [k, new Set(state[k].deps.value)]));
  const initialPrep = buildPhasePrep(initialOps, initialRollData, "initial");
  for (const op of initialOps) {
    applyOp(op, initialRollData, "initial", initialScalarUncertain, initialScalarDeps, initialPrep.replacements, initialPrep.eligibility);
  }

  // Phase 2: prepareAtributos() adds .bonus to .value (no NumberField clamp)
  const preBonusScalars = {};
  const preFinalScalars = {};
  const finalScalarUncertain = {};
  const finalScalarDeps = numericOnly ? null : {};
  const preFinalRecordSnapshots = numericOnly ? null : {};
  const preFinalUpstreamTempSnapshots = numericOnly ? null : {};
  for (const k of ABILITY_KEYS) {
    const st = state[k];
    preBonusScalars[k] = st.cur.value;
    st.cur.value = zeroNoise(st.cur.value + st.cur.bonus);
    st.uncertain.value = st.uncertain.value || st.uncertain.bonus;
    if (!numericOnly) {
      for (const d of st.deps.bonus) st.deps.value.add(d);
      for (const d of st.directAdditive.bonus) st.directAdditive.value.add(d);
      finalScalarDeps[k] = new Set(st.deps.value);
      const ownPreRecs = [...st.bonusRecords, ...st.initValRecords];
      const ownPreSet = new Set(ownPreRecs);
      preFinalRecordSnapshots[k] = ownPreRecs
        .filter((r) => finalScalarDeps[k].has(r))
        .map((r) => ({
          label: r.efName,
          kind: r.kind,
          numeric: r.numeric,
          delta: r.delta,
          valueText: r.valueText,
          uncertain: Boolean(r.uncertain),
          isTemporary: Boolean(r.isTemp),
        }));
      preFinalUpstreamTempSnapshots[k] = [...finalScalarDeps[k]]
        .filter((r) => !ownPreSet.has(r) && r.isTemp && r.efName && (r.kind === "override-value" || r.delta !== 0))
        .map((r) => r.efName);
    }
    liveAtributos[k].value = st.cur.value;
    preFinalScalars[k] = st.cur.value;
    finalScalarUncertain[k] = st.uncertain.value;
  }

  // Phase 3: Final active effects in global priority order
  const finalRollData = buildPhaseRollData(rollData, preFinalScalars, liveAtributos, castAttrKey);
  const finalPrep = buildPhasePrep(finalOps, finalRollData, "final");
  for (const op of finalOps) {
    applyOp(op, finalRollData, "final", finalScalarUncertain, finalScalarDeps, finalPrep.replacements, finalPrep.eligibility);
  }

  if (numericOnly) {
    const compact = {};
    for (const k of ABILITY_KEYS) {
      compact[k] = {
        preFinalVal: preFinalScalars[k],
        preFinalUncertain: finalScalarUncertain[k],
        endVal: state[k].cur.value,
        uncertain: state[k].uncertain.value,
      };
    }
    return compact;
  }

  // Derive final superseded / consumedByOverride flags from the surviving dependency graph
  const results = {};
  for (const k of ABILITY_KEYS) {
    const st = state[k];
    const effectRecords = [...st.bonusRecords, ...st.initValRecords, ...st.finalValRecords];
    const allRecs = [
      st.baseRec,
      ...(st.racialRec ? [st.racialRec] : []),
      ...(st.manualBonusRec ? [st.manualBonusRec] : []),
      ...effectRecords,
    ];
    for (const r of allRecs) {
      if (st.directAdditive.value.has(r)) {
        r.superseded = false;
        r.consumedByOverride = false;
      } else if (st.deps.value.has(r)) {
        r.superseded = false;
        r.consumedByOverride = true;
      } else {
        r.superseded = true;
        r.consumedByOverride = false;
      }
    }
    const ownRecSet = new Set(allRecs);
    const upstreamTempRecords = [];
    for (const d of st.deps.value) {
      if (!ownRecSet.has(d) && d.isTemp && d.efName && (d.kind === "override-value" || d.delta !== 0)) {
        upstreamTempRecords.push(d);
      }
    }
    results[k] = {
      baseSource: st.baseSource,
      racialSource: st.racialSource,
      bonusSource: st.bonusSource,
      bonusDerived: st.cur.bonus,
      baseRec: st.baseRec,
      racialRec: st.racialRec,
      manualBonusRec: st.manualBonusRec,
      records: effectRecords,
      shadowTempRecords: st.shadowTempRecords,
      upstreamTempRecords,
      preBonusVal: preBonusScalars[k],
      preFinalVal: preFinalScalars[k],
      preFinalUncertain: finalScalarUncertain[k],
      preFinalRecords: preFinalRecordSnapshots[k],
      preFinalUpstreamTempLabels: preFinalUpstreamTempSnapshots[k],
      endVal: st.cur.value,
      uncertain: st.uncertain.value,
    };
  }
  results._meta = { preBonusScalars, preFinalScalars, finalRollData };
  return results;
}

function hasCustomReplacementDataHook(ef) {
  if (typeof ef?.getReplacementData !== "function") return false;
  const fn = ef.getReplacementData;
  const knownNative = [
    globalThis.foundry?.documents?.BaseActiveEffect?.prototype?.getReplacementData,
    globalThis.ActiveEffect?.prototype?.getReplacementData,
    globalThis.ActiveEffect?.implementation?.prototype?.getReplacementData,
  ].filter((f) => typeof f === "function");
  return knownNative.length > 0 ? !knownNative.includes(fn) : true;
}

function hasCustomShouldApplyChangeHook(ef) {
  if (typeof ef?.shouldApplyChange !== "function") return false;
  const fn = ef.shouldApplyChange;
  const knownNative = [
    globalThis.foundry?.documents?.BaseActiveEffect?.prototype?.shouldApplyChange,
    globalThis.ActiveEffect?.prototype?.shouldApplyChange,
    globalThis.ActiveEffect?.implementation?.prototype?.shouldApplyChange,
  ].filter((f) => typeof f === "function");
  return knownNative.length > 0 ? !knownNative.includes(fn) : true;
}

function parseLinearAbilityFormula(rawValue, castAttrKey) {
  const refs = getFormulaReferencedAbilities(rawValue, castAttrKey);
  if (!refs.length) return { terms: [] };
  const s = String(rawValue ?? "").trim();
  if (!s || /[()/^%?:,]/.test(s) || /[+-]\s*[+-]/.test(s)) return null;
  // Split top-level +/- terms
  const rawTerms = s.match(/[+-]?\s*[^+-]+/g);
  if (!rawTerms) return null;
  const terms = [];
  for (const piece of rawTerms) {
    const t = piece.trim();
    if (!t) continue;
    const pieceRefs = getFormulaReferencedAbilities(t, castAttrKey);
    if (!pieceRefs.length) continue;
    if (pieceRefs.length > 1) return null;
    const ref = pieceRefs[0];
    if (!ref.key || (ref.field !== "value" && ref.field !== "bonus")) return null;
    const m = /^([+-]?)\s*(?:(\d+(?:\.\d+)?)\s*\*\s*)?@(?:\{([-.\w]+)\}|([-.\w]+))(?:\s*\*\s*(\d+(?:\.\d+)?))?$/.exec(t);
    if (!m) return null;
    const sign = m[1] === "-" ? -1 : 1;
    const leftMul = m[2] != null ? Number(m[2]) : 1;
    const rightMul = m[5] != null ? Number(m[5]) : 1;
    const coef = sign * leftMul * rightMul;
    if (!Number.isFinite(coef)) return null;
    terms.push({ ref, coef });
  }
  return { terms };
}

function computeAffineAbilityMarginals(plan, full, withoutTemp, attrKey, depClosure) {
  for (const k of depClosure) {
    if (full[k].uncertain || withoutTemp[k].uncertain) return null;
  }

  const opToRec = new Map();
  for (const k of depClosure) {
    for (const r of full[k].records) {
      if (r.opRef) opToRec.set(r.opRef, r);
    }
  }

  // Deterministic permanent ops that run strictly before the first temporary op in depClosure
  // have identical results under every subset of temporary effects, so we fold them into the exact prefix baseline.
  // Permanent upgrade/downgrade ops after the prefix are also allowed if interval bounds prove they can never bind.
  const prefixOps = new Set();
  const inertCheckOps = new Set();
  const skippedShadowOps = new Set();
  const parsedOps = new Map();
  const tempOpCount = new Map();
  const tempHasAttrRead = new Set();
  const shadowReads = collectShadowReadLastIndex(plan, depClosure);
  let seenTemp = false;
  let opIndex = 0;
  for (const [phase, ops] of [["initial", plan.initialOps], ["final", plan.finalOps]]) {
    for (const op of ops) {
      const idx = opIndex++;
      if (!depClosure.has(op.attrKey)) continue;
      if (isUnreadShadowWrite(phase, op, idx, shadowReads)) {
        skippedShadowOps.add(op);
        continue;
      }
      if (op.field !== "value" && !(phase === "initial" && op.field === "bonus")) return null;
      if (!seenTemp && !op.isTemp) {
        prefixOps.add(op);
        continue;
      }
      if (op.isTemp) seenTemp = true;
      // Custom getReplacementData() or shouldApplyChange() hooks may alter semantics non-linearly; fall back to exact replay.
      if (op.hasCustomEligibility) return null;
      if (hasCustomReplacementDataHook(op.ef) && /@/.test(String(op.ch?.value ?? ""))) return null;
      if (op.ch.mode === "add" || op.ch.mode === "subtract") {
        const parsed = parseLinearAbilityFormula(op.ch.value, plan.castAttrKey);
        if (!parsed) return null;
        parsedOps.set(op, parsed);
        if (op.isTemp) {
          tempOpCount.set(op.ef, (tempOpCount.get(op.ef) ?? 0) + 1);
          if (parsed.terms.length) tempHasAttrRead.add(op.ef);
        }
      } else if (!op.isTemp && (op.ch.mode === "upgrade" || op.ch.mode === "downgrade")) {
        const parsed = parseLinearAbilityFormula(op.ch.value, plan.castAttrKey);
        if (!parsed || parsed.terms.length > 0) return null;
        inertCheckOps.add(op);
      } else {
        return null;
      }
    }
  }
  for (const ef of tempHasAttrRead) {
    if ((tempOpCount.get(ef) ?? 0) > 1) return null;
  }

  // Sound interval proof that no ability in depClosure can reach ABILITY_VALUE_MIN (-5) once temp ops begin.
  const valMin = {};
  const valMax = {};
  const curVal = {};
  const bonMin = {};
  const bonMax = {};
  const curBon = {};
  const initScalar = {};
  for (const k of depClosure) {
    const { startVal, bonusSource } = plan.initSources[k];
    valMin[k] = valMax[k] = curVal[k] = initScalar[k] = startVal;
    bonMin[k] = bonMax[k] = curBon[k] = bonusSource;
  }

  const finalScalarMin = {};
  const finalScalarMax = {};
  const finalScalarCur = {};
  const opDeltaBounds = new Map();
  let inTempSuffix = false;

  const stepInterval = (op, phase) => {
    if (skippedShadowOps.has(op)) return true;
    const rec = opToRec.get(op);
    if (prefixOps.has(op)) {
      if (!rec) return true;
      const k = op.attrKey;
      if (op.field === "bonus") {
        curBon[k] = zeroNoise(curBon[k] + rec.delta);
        bonMin[k] = bonMax[k] = curBon[k];
      } else {
        curVal[k] = zeroNoise(curVal[k] + rec.delta);
        valMin[k] = valMax[k] = curVal[k];
      }
      return true;
    }
    if (!inTempSuffix) {
      inTempSuffix = true;
      for (const k of depClosure) {
        if (valMin[k] <= ABILITY_VALUE_MIN) return false;
      }
    }
    if (inertCheckOps.has(op)) {
      if (!rec || !Number.isFinite(rec.rawVal)) return false;
      const k = op.attrKey;
      if (op.ch.mode === "upgrade") {
        const minCur = op.field === "bonus" ? bonMin[k] : valMin[k];
        return rec.rawVal <= minCur;
      }
      const maxCur = op.field === "bonus" ? bonMax[k] : valMax[k];
      return rec.rawVal >= maxCur;
    }
    const parsed = parsedOps.get(op);
    if (!rec) return parsed.terms.length === 0;
    const opSign = op.ch.mode === "subtract" ? -1 : 1;
    let linearCur = 0;
    let linearMin = 0;
    let linearMax = 0;
    for (const { ref, coef } of parsed.terms) {
      let rCur;
      let rMin;
      let rMax;
      if (ref.isScalar) {
        if (phase === "initial") {
          rCur = rMin = rMax = initScalar[ref.key];
        } else {
          rCur = finalScalarCur[ref.key];
          rMin = finalScalarMin[ref.key];
          rMax = finalScalarMax[ref.key];
        }
      } else if (ref.field === "bonus") {
        rCur = curBon[ref.key];
        rMin = bonMin[ref.key];
        rMax = bonMax[ref.key];
      } else {
        rCur = curVal[ref.key];
        rMin = valMin[ref.key];
        rMax = valMax[ref.key];
      }
      linearCur += coef * rCur;
      if (coef >= 0) {
        linearMin += coef * rMin;
        linearMax += coef * rMax;
      } else {
        linearMin += coef * rMax;
        linearMax += coef * rMin;
      }
    }
    const constPart = rec.rawVal - linearCur;
    const rawMin = constPart + linearMin;
    const rawMax = constPart + linearMax;
    let lo = opSign > 0 ? rawMin : -rawMax;
    let hi = opSign > 0 ? rawMax : -rawMin;
    // Record the active-subset contribution interval [lo, hi] for reverse-mode sensitivity verification.
    if (op.isTemp) {
      opDeltaBounds.set(op, [lo, hi]);
      lo = Math.min(0, lo);
      hi = Math.max(0, hi);
    }
    const k = op.attrKey;
    if (op.field === "bonus") {
      bonMin[k] += lo;
      bonMax[k] += hi;
      curBon[k] = zeroNoise(curBon[k] + rec.delta);
    } else {
      valMin[k] += lo;
      valMax[k] += hi;
      curVal[k] = zeroNoise(curVal[k] + rec.delta);
      if (valMin[k] <= ABILITY_VALUE_MIN) return false;
    }
    return true;
  };

  for (const op of plan.initialOps) {
    if (depClosure.has(op.attrKey) && !stepInterval(op, "initial")) return null;
  }
  for (const k of depClosure) {
    valMin[k] += bonMin[k];
    valMax[k] += bonMax[k];
    curVal[k] = zeroNoise(curVal[k] + curBon[k]);
    if (inTempSuffix && valMin[k] <= ABILITY_VALUE_MIN) return null;
    finalScalarMin[k] = valMin[k];
    finalScalarMax[k] = valMax[k];
    finalScalarCur[k] = curVal[k];
  }
  for (const op of plan.finalOps) {
    if (depClosure.has(op.attrKey) && !stepInterval(op, "final")) return null;
  }

  // Exact O(N) reverse-mode sensitivity pass with sound interval bounds over all 2^n temporary subsets.
  // Each op propagates both its full-pass sensitivity `adj*` and its subset-wide interval `[adj*Min, adj*Max]`.
  // If any temporary effect's marginal interval can flip sign or be nonzero while its full-pass marginal is 0,
  // bail out to the exact count-lattice (`return null`).
  const adjVal = {};
  const adjValMin = {};
  const adjValMax = {};
  const adjBon = {};
  const adjBonMin = {};
  const adjBonMax = {};
  const adjFinalScalar = {};
  const adjFinalScalarMin = {};
  const adjFinalScalarMax = {};
  for (const k of depClosure) {
    adjVal[k] = adjValMin[k] = adjValMax[k] = k === attrKey ? 1 : 0;
    adjBon[k] = adjBonMin[k] = adjBonMax[k] = 0;
    adjFinalScalar[k] = adjFinalScalarMin[k] = adjFinalScalarMax[k] = 0;
  }
  const perEffect = new Map();
  const perEffectMin = new Map();
  const perEffectMax = new Map();

  const mulInterval = (aMin, aMax, bMin, bMax) => {
    const p1 = aMin * bMin;
    const p2 = aMin * bMax;
    const p3 = aMax * bMin;
    const p4 = aMax * bMax;
    return [Math.min(p1, p2, p3, p4), Math.max(p1, p2, p3, p4)];
  };

  for (let i = plan.finalOps.length - 1; i >= 0; i--) {
    const op = plan.finalOps[i];
    if (!depClosure.has(op.attrKey) || prefixOps.has(op) || inertCheckOps.has(op) || skippedShadowOps.has(op)) continue;
    const w = adjVal[op.attrKey];
    const wMin = adjValMin[op.attrKey];
    const wMax = adjValMax[op.attrKey];
    if (w === 0 && wMin === 0 && wMax === 0) continue;
    const rec = opToRec.get(op);
    if (op.isTemp && rec) {
      perEffect.set(op.ef, zeroNoise((perEffect.get(op.ef) ?? 0) + w * rec.delta));
      const [dLo, dHi] = opDeltaBounds.get(op) ?? [rec.delta, rec.delta];
      const [mLo, mHi] = mulInterval(wMin, wMax, dLo, dHi);
      perEffectMin.set(op.ef, (perEffectMin.get(op.ef) ?? 0) + mLo);
      perEffectMax.set(op.ef, (perEffectMax.get(op.ef) ?? 0) + mHi);
    }
    const opSign = op.ch.mode === "subtract" ? -1 : 1;
    for (const { ref, coef } of parsedOps.get(op).terms) {
      const c = opSign * coef;
      const dw = w * c;
      let dwMin = c >= 0 ? wMin * c : wMax * c;
      let dwMax = c >= 0 ? wMax * c : wMin * c;
      if (op.isTemp) {
        dwMin = Math.min(0, dwMin);
        dwMax = Math.max(0, dwMax);
      }
      if (ref.isScalar) {
        adjFinalScalar[ref.key] += dw;
        adjFinalScalarMin[ref.key] += dwMin;
        adjFinalScalarMax[ref.key] += dwMax;
      } else if (ref.field === "bonus") {
        adjBon[ref.key] += dw;
        adjBonMin[ref.key] += dwMin;
        adjBonMax[ref.key] += dwMax;
      } else {
        adjVal[ref.key] += dw;
        adjValMin[ref.key] += dwMin;
        adjValMax[ref.key] += dwMax;
      }
    }
  }

  for (const k of depClosure) {
    adjVal[k] += adjFinalScalar[k];
    adjValMin[k] += adjFinalScalarMin[k];
    adjValMax[k] += adjFinalScalarMax[k];
    adjBon[k] += adjVal[k];
    adjBonMin[k] += adjValMin[k];
    adjBonMax[k] += adjValMax[k];
  }

  for (let i = plan.initialOps.length - 1; i >= 0; i--) {
    const op = plan.initialOps[i];
    if (!depClosure.has(op.attrKey) || prefixOps.has(op) || inertCheckOps.has(op) || skippedShadowOps.has(op)) continue;
    const isBon = op.field === "bonus";
    const w = isBon ? adjBon[op.attrKey] : adjVal[op.attrKey];
    const wMin = isBon ? adjBonMin[op.attrKey] : adjValMin[op.attrKey];
    const wMax = isBon ? adjBonMax[op.attrKey] : adjValMax[op.attrKey];
    if (w === 0 && wMin === 0 && wMax === 0) continue;
    const rec = opToRec.get(op);
    if (op.isTemp && rec) {
      perEffect.set(op.ef, zeroNoise((perEffect.get(op.ef) ?? 0) + w * rec.delta));
      const [dLo, dHi] = opDeltaBounds.get(op) ?? [rec.delta, rec.delta];
      const [mLo, mHi] = mulInterval(wMin, wMax, dLo, dHi);
      perEffectMin.set(op.ef, (perEffectMin.get(op.ef) ?? 0) + mLo);
      perEffectMax.set(op.ef, (perEffectMax.get(op.ef) ?? 0) + mHi);
    }
    const opSign = op.ch.mode === "subtract" ? -1 : 1;
    for (const { ref, coef } of parsedOps.get(op).terms) {
      if (ref.isScalar) continue; // pre-initial scalars are constants
      const c = opSign * coef;
      const dw = w * c;
      let dwMin = c >= 0 ? wMin * c : wMax * c;
      let dwMax = c >= 0 ? wMax * c : wMin * c;
      if (op.isTemp) {
        dwMin = Math.min(0, dwMin);
        dwMax = Math.max(0, dwMax);
      }
      if (ref.field === "bonus") {
        adjBon[ref.key] += dw;
        adjBonMin[ref.key] += dwMin;
        adjBonMax[ref.key] += dwMax;
      } else {
        adjVal[ref.key] += dw;
        adjValMin[ref.key] += dwMin;
        adjValMax[ref.key] += dwMax;
      }
    }
  }

  // Verify every temporary effect's marginal sign is invariant across all subsets before trusting the O(N) fast path.
  for (const [ef, rawMin] of perEffectMin.entries()) {
    const mMin = zeroNoise(rawMin);
    const mMax = zeroNoise(perEffectMax.get(ef) ?? 0);
    const fullVal = zeroNoise(perEffect.get(ef) ?? 0);
    if (mMin < 0 && mMax > 0) return null;
    if (fullVal === 0 && (mMin < 0 || mMax > 0)) return null;
    if (fullVal > 0 && mMin < 0) return null;
    if (fullVal < 0 && mMax > 0) return null;
  }

  return perEffect;
}

/**
 * O(N) short-circuit when an unconditional constant permanent final override (>= -5) seals `attrKey.value`
 * and no subsequent op for `attrKey.value` is temporary or references any `@path`.
 * Sub-floor overrides (< -5) are excluded because Foundry only skips clamping when `cur === rawVal`.
 */
function isSealedByPermanentConstantFinalOverride(plan, attrKey) {
  let sealed = false;
  for (const op of plan.finalOps) {
    if (op.attrKey !== attrKey || op.field !== "value") continue;
    // Only skip a full-pass rejection when eligibility is subset-invariant (native Foundry/T20 prototype hook).
    if (op.hasEligibility && !op.hasCustomEligibility && plan.fullEligibilityCache?.get(op.ch.rawChange) === false) continue;
    const rawStr = String(op.ch?.value ?? "");
    const hasAtRef = /@/.test(rawStr);
    const numVal = Number(rawStr.trim());
    if (!op.isTemp && !op.hasCustomEligibility && op.ch?.mode === "override" && !hasAtRef && rawStr.trim() !== "" && Number.isFinite(numVal) && numVal >= -5) {
      sealed = true;
    } else if (op.isTemp || hasAtRef || op.hasCustomEligibility) {
      sealed = false;
    }
  }
  return sealed;
}

/**
 * O(N) monotonic fast path for same-sign constant temporary stacks under monotone permanent ops
 * (e.g. binding permanent `upgrade`/`downgrade` caps/floors or non-negative affine formulas)
 * with a sound lower-bound proof that no `.value` target can enter an op below -5 (preventing
 * sub-floor subtract-raises-to--5 sign inversions).
 */
function isMonotonicSameSignTempForAbility(plan, full, withoutTemp, depClosure) {
  for (const k of depClosure) {
    if (full[k].uncertain || withoutTemp[k].uncertain) return false;
  }
  const opToRec = new Map();
  for (const k of depClosure) {
    for (const r of full[k].records) {
      if (r.opRef) opToRec.set(r.opRef, r);
    }
  }
  const minVal = Object.create(null);
  const minBonus = Object.create(null);
  const curVal = Object.create(null);
  const curBonus = Object.create(null);
  const preInitialMin = Object.create(null);
  const preInitialCur = Object.create(null);
  const preFinalMin = Object.create(null);
  const preFinalCur = Object.create(null);
  for (const k of depClosure) {
    const { startVal, bonusSource } = plan.initSources[k];
    minVal[k] = curVal[k] = preInitialMin[k] = preInitialCur[k] = startVal;
    minBonus[k] = curBonus[k] = bonusSource;
  }

  const shadowReads = collectShadowReadLastIndex(plan, depClosure);
  let seenTemp = false;
  let tempSign = 0; // +1 or -1
  let opIndex = 0;
  for (const [phase, ops] of [["initial", plan.initialOps], ["final", plan.finalOps]]) {
    if (phase === "final") {
      for (const k of depClosure) {
        minVal[k] = zeroNoise(minVal[k] + minBonus[k]);
        curVal[k] = zeroNoise(curVal[k] + curBonus[k]);
        preFinalMin[k] = minVal[k];
        preFinalCur[k] = curVal[k];
      }
    }
    for (const op of ops) {
      const idx = opIndex++;
      if (!depClosure.has(op.attrKey)) continue;
      if (isUnreadShadowWrite(phase, op, idx, shadowReads)) continue;
      if (op.field !== "value" && !(phase === "initial" && op.field === "bonus")) return false;
      const k = op.attrKey;
      const rec = opToRec.get(op);
      const advanceCur = () => {
        if (!rec) return;
        if (op.field === "bonus") curBonus[k] = zeroNoise(curBonus[k] + rec.delta);
        else curVal[k] = zeroNoise(curVal[k] + rec.delta);
      };
      if (!seenTemp && !op.isTemp) {
        // Deterministic permanent prefix: exact delta advances minVal/minBonus and curVal/curBonus directly
        if (rec) {
          if (op.field === "bonus") minBonus[k] = zeroNoise(minBonus[k] + rec.delta);
          else minVal[k] = zeroNoise(minVal[k] + rec.delta);
          advanceCur();
        }
        continue;
      }
      if (!Number.isFinite(minVal[k]) || !Number.isFinite(minBonus[k])) return false;
      if (op.field === "value" && minVal[k] < -5) return false;
      if (op.hasCustomEligibility) return false;
      if (hasCustomReplacementDataHook(op.ef) && /@/.test(String(op.ch?.value ?? ""))) return false;
      if (op.isTemp) {
        seenTemp = true;
        if (op.ch.mode !== "add" && op.ch.mode !== "subtract") return false;
        const parsed = parseLinearAbilityFormula(op.ch.value, plan.castAttrKey);
        if (!parsed || parsed.terms.length > 0) return false;
        if (!rec) continue; // literal 0 constant
        const signed = zeroNoise(rec.rawVal * (op.ch.mode === "subtract" ? -1 : 1));
        if (signed === 0) continue;
        const s = signed > 0 ? 1 : -1;
        if (tempSign === 0) tempSign = s;
        else if (tempSign !== s) return false;
        if (signed < 0) {
          if (op.field === "bonus") minBonus[k] = zeroNoise(minBonus[k] + signed);
          else minVal[k] = Math.max(-5, zeroNoise(minVal[k] + signed));
        }
        advanceCur();
      } else if (op.ch.mode === "upgrade" || op.ch.mode === "downgrade") {
        const parsed = parseLinearAbilityFormula(op.ch.value, plan.castAttrKey);
        if (!parsed || parsed.terms.length > 0) return false;
        if (!rec || !Number.isFinite(rec.rawVal)) return false;
        if (op.field === "bonus") {
          minBonus[k] = op.ch.mode === "upgrade" ? Math.max(minBonus[k], rec.rawVal) : Math.min(minBonus[k], rec.rawVal);
        } else {
          const bounded = op.ch.mode === "upgrade" ? Math.max(minVal[k], rec.rawVal) : Math.min(minVal[k], rec.rawVal);
          minVal[k] = Math.max(-5, zeroNoise(bounded));
        }
        advanceCur();
      } else if (op.ch.mode === "add" || op.ch.mode === "subtract") {
        const parsed = parseLinearAbilityFormula(op.ch.value, plan.castAttrKey);
        if (!parsed) return false;
        const opSign = op.ch.mode === "subtract" ? -1 : 1;
        // Zero-valued formula ops produce no record: safe only when constant (0 terms)
        if (!rec) {
          if (parsed.terms.length > 0) return false;
          continue;
        }
        if (!Number.isFinite(rec.rawVal)) return false;
        let deltaFromCur = 0;
        for (const { ref, coef } of parsed.terms) {
          if (opSign * coef < 0) return false;
          if (!depClosure.has(ref.key)) return false;
          let refMin;
          let refCur;
          if (ref.isScalar) {
            refMin = phase === "initial" ? preInitialMin[ref.key] : preFinalMin[ref.key];
            refCur = phase === "initial" ? preInitialCur[ref.key] : preFinalCur[ref.key];
          } else if (ref.field === "bonus") {
            refMin = minBonus[ref.key];
            refCur = curBonus[ref.key];
          } else if (ref.field === "value") {
            refMin = minVal[ref.key];
            refCur = curVal[ref.key];
          } else {
            return false;
          }
          deltaFromCur += coef * (refMin - refCur);
        }
        const termMin = rec.rawVal + deltaFromCur;
        const signedMin = zeroNoise(opSign * termMin);
        if (!Number.isFinite(signedMin)) return false;
        if (op.field === "bonus") {
          minBonus[k] = zeroNoise(minBonus[k] + signedMin);
        } else {
          minVal[k] = Math.max(-5, zeroNoise(minVal[k] + signedMin));
        }
        advanceCur();
      } else {
        return false;
      }
      if (!Number.isFinite(minVal[k]) || !Number.isFinite(minBonus[k])) return false;
    }
  }
  return true;
}

function getAbilityDependencyClosure(plan, attrKey) {
  const closure = new Set([attrKey]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const ops of [plan.initialOps, plan.finalOps]) {
      for (const op of ops) {
        if (!closure.has(op.attrKey)) continue;
        // Custom getReplacementData() or shouldApplyChange() hooks can read any ability via aliased/opaque paths.
        const opaqueDep = (op.hasReplacement && hasCustomReplacementDataHook(op.ef) && String(op.ch.value ?? "").includes("@"))
          || op.hasCustomEligibility;
        if (opaqueDep) {
          for (const k of ABILITY_KEYS) {
            if (!closure.has(k)) {
              closure.add(k);
              changed = true;
            }
          }
          continue;
        }
        for (const ref of getFormulaReferencedAbilities(op.ch.value, plan.castAttrKey)) {
          if (ref.key && !closure.has(ref.key)) {
            closure.add(ref.key);
            changed = true;
          }
        }
      }
    }
  }
  return closure;
}

function getAbilitySimulationContext(ctx) {
  const { actor, effects, rollData, sourceSystem, localize, options } = ctx;
  const cache = options?._renderCache;
  if (cache?.abilitySim) return cache.abilitySim;

  const plan = prepareAbilitySimulationPlan(actor, effects, rollData, sourceSystem, localize, cache);
  const full = simulateAllAbilitiesPass(plan, { excludeTemporary: false });
  const withoutTemp = simulateAllAbilitiesPass(plan, { excludeTemporary: true, numericOnly: true });

  const simCtx = {
    plan,
    full,
    withoutTemp,
    perEffectReplayCache: new Map(),
    groupReplayCache: new Map(),
    effectIdMap: new Map(),
  };
  if (cache && typeof cache === "object") cache.abilitySim = simCtx;
  return simCtx;
}

function runCachedGroupReplay(simCtx, excludeSet) {
  const { plan, groupReplayCache, effectIdMap } = simCtx;
  const ids = [];
  for (const ef of excludeSet) {
    let id = effectIdMap.get(ef);
    if (id === undefined) {
      id = effectIdMap.size;
      effectIdMap.set(ef, id);
    }
    ids.push(id);
  }
  ids.sort((a, b) => a - b);
  const key = ids.join(",");
  let cached = groupReplayCache.get(key);
  if (!cached) {
    cached = simulateAllAbilitiesPass(plan, { excludeEffects: excludeSet, numericOnly: true });
    groupReplayCache.set(key, cached);
  }
  return cached;
}

/**
 * Assigns each temporary effect a globally valid equivalence key across all 6 abilities:
 * two effects share an equivalence key ONLY when they have identical full-plan op signatures
 * AND occupy contiguous positions in the ordered op stream (no intervening ops from any other
 * non-equivalent effect in either phase). Removing any member of such a contiguous block is
 * mathematically identical across all 6 abilities.
 */
function getGlobalTempEquivalenceKeys(simCtx) {
  if (simCtx.tempEqKeyByEffect) return simCtx.tempEqKeyByEffect;
  const { plan } = simCtx;
  const fullSigParts = new Map();
  const hasDynamicFormula = new Set();
  const opIndices = new Map(); // ef -> { initial: number[], final: number[] }
  for (const [phase, ops] of [["initial", plan.initialOps], ["final", plan.finalOps]]) {
    for (let idx = 0; idx < ops.length; idx++) {
      const op = ops[idx];
      if (!op.isTemp) continue;
      let parts = fullSigParts.get(op.ef);
      if (!parts) {
        parts = [];
        fullSigParts.set(op.ef, parts);
        opIndices.set(op.ef, { initial: [], final: [] });
      }
      const rawValStr = String(op.ch?.value ?? "");
      // Effects with `@` references or custom shouldApplyChange() may resolve differently per effect; never share replays.
      if (/@/.test(rawValStr) || op.hasCustomEligibility) hasDynamicFormula.add(op.ef);
      const eligBit = op.hasEligibility && plan.fullEligibilityCache?.get(op.ch.rawChange) === false ? 0 : 1;
      parts.push(`${phase}|${op.attrKey}|${op.field}|${op.ch?.mode}|${op.ch?.priority ?? ""}|${eligBit}|${rawValStr}`);
      opIndices.get(op.ef)[phase].push(idx);
    }
  }
  const fullSig = new Map();
  for (const [ef, parts] of fullSigParts) fullSig.set(ef, parts.join(";"));

  // Group effects with identical full signatures that are strictly contiguous in both op streams
  const eqKeyByEffect = new Map();
  const groupLeaderBySig = new Map(); // sig -> { eqKey, members: Set, lastIdx: { initial, final } }
  let nextGroupId = 0;

  const isContiguousWithGroup = (group, ef) => {
    const efIdx = opIndices.get(ef);
    const leaderIdx = opIndices.get(group.leader);
    if (efIdx.initial.length !== leaderIdx.initial.length || efIdx.final.length !== leaderIdx.final.length) return false;
    for (const [phase, ops] of [["initial", plan.initialOps], ["final", plan.finalOps]]) {
      const a = efIdx[phase];
      const b = group.lastIdx[phase];
      for (let i = 0; i < a.length; i++) {
        const lo = Math.min(a[i], b[i]);
        const hi = Math.max(a[i], b[i]);
        for (let p = lo + 1; p < hi; p++) {
          if (!group.members.has(ops[p].ef) && ops[p].ef !== ef) return false;
        }
      }
    }
    return true;
  };

  for (const ef of fullSig.keys()) {
    if (hasDynamicFormula.has(ef)) {
      eqKeyByEffect.set(ef, `g${nextGroupId++}`);
      continue;
    }
    const sig = fullSig.get(ef);
    const prev = groupLeaderBySig.get(sig);
    if (prev && isContiguousWithGroup(prev, ef)) {
      prev.members.add(ef);
      prev.lastIdx = opIndices.get(ef);
      eqKeyByEffect.set(ef, prev.eqKey);
    } else {
      const eqKey = `g${nextGroupId++}`;
      groupLeaderBySig.set(sig, { eqKey, leader: ef, members: new Set([ef]), lastIdx: opIndices.get(ef) });
      eqKeyByEffect.set(ef, eqKey);
    }
  }
  simCtx.tempEqKeyByEffect = eqKeyByEffect;
  return eqKeyByEffect;
}

function collectShadowReadLastIndex(plan, depClosure) {
  const lastReadByField = new Map();
  let opaqueLastRead = -1;
  let idx = 0;
  for (const ops of [plan.initialOps, plan.finalOps]) {
    for (const op of ops) {
      if (depClosure.has(op.attrKey)) {
        if (op.hasCustomEligibility) {
          opaqueLastRead = idx;
        } else {
          const rawValStr = String(op.ch?.value ?? "");
          if (rawValStr.includes("@")) {
            if (hasCustomReplacementDataHook(op.ef)) {
              opaqueLastRead = idx;
            } else {
              for (const ref of getFormulaReferencedAbilities(rawValStr, plan.castAttrKey)) {
                if (!ref.key) continue;
                if (ref.field === "base" || ref.field === "racial" || ref.field === "bonus") {
                  lastReadByField.set(`${ref.key}.${ref.field}`, idx);
                }
              }
            }
          }
        }
      }
      idx++;
    }
  }
  return { lastReadByField, opaqueLastRead };
}

function isUnreadShadowWrite(phase, op, opIndex, shadowReads) {
  const isShadow = op.field === "base" || op.field === "racial" || (phase === "final" && op.field === "bonus");
  if (!isShadow) return false;
  const fieldLastRead = shadowReads.lastReadByField.get(`${op.attrKey}.${op.field}`) ?? -1;
  return opIndex >= Math.max(fieldLastRead, shadowReads.opaqueLastRead);
}

function getLeaveOneOutRunsForAbility(simCtx, attrKey, depClosure) {
  const { plan, perEffectReplayCache } = simCtx;
  if (!simCtx.sigReplayCache) simCtx.sigReplayCache = new Map();
  const shadowReads = collectShadowReadLastIndex(plan, depClosure);
  const relevantEffects = [];
  const seen = new Set();
  let opIndex = 0;
  for (const [phase, ops] of [["initial", plan.initialOps], ["final", plan.finalOps]]) {
    for (const op of ops) {
      const idx = opIndex++;
      if (!op.isTemp || !depClosure.has(op.attrKey) || seen.has(op.ef)) continue;
      if (isUnreadShadowWrite(phase, op, idx, shadowReads)) continue;
      seen.add(op.ef);
      relevantEffects.push(op.ef);
    }
  }
  if (relevantEffects.length < 2) return { runs: [], budgetExceeded: false };
  // Deduplicate only globally equivalent contiguous temporary effects (e.g. 500 identical `upgrade 3` -> 1 replay)
  // and bound distinct heterogeneous nonlinear replays on the synchronous render path.
  const MAX_DISTINCT_LOO_REPLAYS = 64;
  const eqKeys = getGlobalTempEquivalenceKeys(simCtx);
  const distinctKeys = new Set();
  for (const ef of relevantEffects) distinctKeys.add(eqKeys.get(ef));
  if (distinctKeys.size > MAX_DISTINCT_LOO_REPLAYS) return { runs: [], budgetExceeded: true };
  const runs = relevantEffects.map((ef) => {
    const eqKey = eqKeys.get(ef);
    let result = perEffectReplayCache.get(ef) ?? simCtx.sigReplayCache.get(eqKey);
    if (!result) {
      result = simulateAllAbilitiesPass(plan, { excludeEffects: new Set([ef]), numericOnly: true });
      simCtx.sigReplayCache.set(eqKey, result);
    }
    perEffectReplayCache.set(ef, result);
    return { ef, result };
  });
  return { runs, budgetExceeded: false };
}

function createAbilityDescriptor(attrKey) {
  const metaInfo = ABILITY_LABELS[attrKey];

  return Object.freeze({
    key: `ability:${attrKey}`,
    scope: "actor",
    polarity: "higher-is-better",
    collect(ctx) {
      const { actor, localize } = ctx;
      const atr = actor?.system?.atributos?.[attrKey] ?? {};
      const rawTotal = toFiniteNumber(atr.value, 0);
      const total = roundClean(rawTotal);

      const simCtx = getAbilitySimulationContext(ctx);
      const { plan, full, withoutTemp } = simCtx;
      const sim = full[attrKey];
      const baseSim = withoutTemp[attrKey];
      const supersededLabel = localize("PARAGON.Breakdown.Superseded");
      const consumedLabel = localize("PARAGON.Breakdown.ConsumedByOverride");

      const permanentEntries = [];
      const pushPerm = (rec) => {
        if (!rec) return;
        const isSuperseded = Boolean(rec.superseded);
        const isConsumed = !isSuperseded && Boolean(rec.consumedByOverride);
        const isExcluded = isSuperseded || isConsumed;
        permanentEntries.push({
          label: rec.label,
          detail: isSuperseded ? supersededLabel : (isConsumed ? consumedLabel : undefined),
          valueText: formatSignedClean(rec.numeric),
          numeric: isExcluded ? null : rec.numeric,
          kind: isExcluded ? "note" : "additive",
          superseded: isSuperseded,
        });
      };
      pushPerm(sim.baseRec);
      pushPerm(sim.racialRec);
      pushPerm(sim.manualBonusRec);

      const effectEntries = [];
      for (const r of sim.records) {
        const isSuperseded = Boolean(r.superseded);
        const isConsumed = !isSuperseded && Boolean(r.consumedByOverride);
        const isExcluded = isSuperseded || isConsumed;
        const isActiveAdditive = !isExcluded && (r.kind === "additive" || r.kind === "override-value") && Number.isFinite(r.numeric);
        let detail;
        if (isSuperseded) {
          detail = supersededLabel;
        } else if (isConsumed) {
          detail = consumedLabel;
        } else if (r.uncertain && r.kind === "note") {
          detail = localize("PARAGON.Breakdown.NonDeterministic");
        }
        effectEntries.push({
          label: r.efName,
          detail,
          valueText: r.valueText,
          numeric: isActiveAdditive ? r.numeric : null,
          toneDelta: !isExcluded && r.kind === "override-value" ? r.delta : undefined,
          kind: isExcluded ? "note" : (isActiveAdditive ? "additive" : (r.kind === "override-value" ? "override" : r.kind)),
          isTemporary: isSuperseded ? false : r.isTemp,
          isCondition: isSuperseded ? false : r.isCond,
          superseded: isSuperseded,
        });
      }
      // Show surviving upstream temporary effects as non-additive notes so indirect buffs are explained
      for (const u of sim.upstreamTempRecords ?? []) {
        const upAbbr = ABILITY_LABELS[u.attrKey]?.abbr ?? String(u.attrKey ?? "").toUpperCase();
        effectEntries.push({
          label: u.efName,
          detail: u.attrKey && u.attrKey !== attrKey
            ? localize("PARAGON.Breakdown.IndirectViaAbility").replace("{ability}", upAbbr)
            : "",
          valueText: u.valueText,
          numeric: null,
          kind: "note",
          isTemporary: u.isTemp,
          isCondition: u.isCond,
        });
      }

      // Reconcile against authoritative atr.value in full precision (never influences state)
      const additiveSum = [...permanentEntries, ...effectEntries]
        .filter((e) => e.kind === "additive" && Number.isFinite(e.numeric))
        .reduce((acc, e) => acc + e.numeric, 0);
      const rawUnattributed = zeroNoise(rawTotal - additiveSum);
      const unattributedDelta = Math.abs(rawUnattributed) < 1e-6 ? 0 : roundClean(rawUnattributed);

      const groups = [
        { id: "permanent", label: localize("PARAGON.Breakdown.GroupBase"), entries: permanentEntries },
      ];
      if (effectEntries.length) {
        groups.push({ id: "effects", label: localize("PARAGON.Breakdown.GroupEffects"), entries: effectEntries });
      }
      if (unattributedDelta !== 0) {
        groups.push({
          id: "unattributed",
          label: localize("PARAGON.Breakdown.GroupUnattributed"),
          entries: [{
            label: localize("PARAGON.Breakdown.Unattributed"),
            valueText: formatSignedClean(unattributedDelta),
            numeric: unattributedDelta,
            kind: "additive",
            isTemporary: false,
            isCondition: false,
          }],
        });
      }

      // Counterfactual state classification scoped to this ability's dependency closure.
      // Never publish a confident badge when full replay disagrees with the authoritative actor value.
      let state = "neutral";
      const replayMatchesActor = Math.abs(rawTotal - sim.endVal) < 1e-6;
      if (!sim.uncertain && !baseSim.uncertain && replayMatchesActor) {
        const netTempDelta = zeroNoise(sim.endVal - baseSim.endVal);
        let hasPosMarginal = false;
        let hasNegMarginal = false;
        let classificationIncomplete = false;
        const depClosure = getAbilityDependencyClosure(plan, attrKey);
        const affineMarginals = computeAffineAbilityMarginals(plan, full, withoutTemp, attrKey, depClosure);
        if (isSealedByPermanentConstantFinalOverride(plan, attrKey)) {
          // O(N) short-circuit: unconditional constant permanent final override erases all temp provenance.
        } else if (affineMarginals) {
          // O(N) fast path: exact reverse-mode sensitivities for provably affine (single or cross-ability) systems above -5.
          for (const d of affineMarginals.values()) {
            if (d > 0) hasPosMarginal = true;
            else if (d < 0) hasNegMarginal = true;
          }
        } else if (isMonotonicSameSignTempForAbility(plan, full, withoutTemp, depClosure)) {
          // O(N) monotonic fast path: same-sign constant temp ops under monotone caps/floors cannot be mixed;
          // state is determined directly by netTempDelta with 0 counterfactual replays.
        } else {
          const { runs: leaveOneOutRuns, budgetExceeded } = getLeaveOneOutRunsForAbility(simCtx, attrKey, depClosure);
          if (budgetExceeded) {
            classificationIncomplete = true;
          } else if (leaveOneOutRuns.length >= 2) {
            const nonNegEffects = [];
            const nonPosEffects = [];
            const zeroMarginalReps = [];
            const allUniqueReps = [];
            const eqGroupByRep = new Map();
            const looValByRep = new Map();
            const seenZeroEq = new Set();
            const repByEqKey = new Map();
            const eqKeys = getGlobalTempEquivalenceKeys(simCtx);
            for (const { ef, result } of leaveOneOutRuns) {
              const r = result[attrKey];
              if (r.uncertain) {
                classificationIncomplete = true;
                continue;
              }
              const eqKey = eqKeys.get(ef);
              let rep = repByEqKey.get(eqKey);
              if (!rep) {
                rep = ef;
                repByEqKey.set(eqKey, rep);
                allUniqueReps.push(rep);
                eqGroupByRep.set(rep, [ef]);
                looValByRep.set(rep, r.endVal);
              } else {
                eqGroupByRep.get(rep).push(ef);
              }
              const marginal = zeroNoise(sim.endVal - r.endVal);
              if (marginal > 0) {
                hasPosMarginal = true;
                nonNegEffects.push(ef);
              } else if (marginal < 0) {
                hasNegMarginal = true;
                nonPosEffects.push(ef);
              } else {
                nonNegEffects.push(ef);
                nonPosEffects.push(ef);
                if (!seenZeroEq.has(eqKey)) {
                  seenZeroEq.add(eqKey);
                  zeroMarginalReps.push(ef);
                }
              }
            }
            // Detect redundant buffs/debuffs (pooled first, then per-upstream-ability & field whenever either sign is still missing)
            if (hasNegMarginal && !hasPosMarginal && nonNegEffects.length >= 2) {
              const grouped = runCachedGroupReplay(simCtx, new Set(nonNegEffects))[attrKey];
              if (grouped.uncertain) classificationIncomplete = true;
              else if (zeroNoise(sim.endVal - grouped.endVal) > 0) hasPosMarginal = true;
            } else if (hasPosMarginal && !hasNegMarginal && nonPosEffects.length >= 2) {
              const grouped = runCachedGroupReplay(simCtx, new Set(nonPosEffects))[attrKey];
              if (grouped.uncertain) classificationIncomplete = true;
              else if (zeroNoise(sim.endVal - grouped.endVal) < 0) hasNegMarginal = true;
            }
            // Complete-by-construction exact count-lattice subset check:
            // Runs whenever netTempDelta !== 0 OR >= 2 surviving (non-superseded) temporary effects exist
            // (so zero-net sign-flipping stacks like two `x-1` are checked, while discarded stacks behind a
            // base-restoring override like `+3, -1, override base` stay neutral).
            // Enumerates retained/excluded counts `0..group.length` per equivalence class (handling both
            // stacked redundant overrides/upgrades and parity-sensitive multipliers like three identical `x-1`).
            // When the total state product exceeds 64 and both signs are not yet proven, marks
            // classificationIncomplete = true so we never publish a false directional ("buffed"/"debuffed") badge.
            const survivingTempEffects = new Set();
            let hasCustomEligInClosure = false;
            const shadowReads = collectShadowReadLastIndex(plan, depClosure);
            for (const ops of [plan.initialOps, plan.finalOps]) {
              for (const op of ops) {
                if (op.hasCustomEligibility && depClosure.has(op.attrKey)) hasCustomEligInClosure = true;
              }
            }
            // Only prune writes superseded by a permanent constant override (which `isSealedByPermanentConstantFinalOverride`
            // already handles); a temporary override can itself be removed in a subset, exposing earlier temp writes.
            let opIndex = 0;
            for (const [phase, ops] of [["initial", plan.initialOps], ["final", plan.finalOps]]) {
              for (const op of ops) {
                const idx = opIndex++;
                if (!op.isTemp || !depClosure.has(op.attrKey)) continue;
                if (isUnreadShadowWrite(phase, op, idx, shadowReads)) continue;
                survivingTempEffects.add(op.ef);
              }
            }
            for (const k of depClosure) {
              for (const r of full[k].records) {
                if (r.isTemp && !r.superseded) survivingTempEffects.add(r.ef);
              }
              for (const r of full[k].upstreamTempRecords ?? []) {
                if (r.isTemp) survivingTempEffects.add(r.ef);
              }
            }
            const shouldRunSubsetLattice = netTempDelta !== 0 || survivingTempEffects.size >= 2 || hasCustomEligInClosure;
            if (shouldRunSubsetLattice && (!hasPosMarginal || !hasNegMarginal) && allUniqueReps.length >= 1) {
              const isIdempotentClass = (ef) => {
                for (const ops of [plan.initialOps, plan.finalOps]) {
                  for (const op of ops) {
                    if (op.ef !== ef) continue;
                    const m = op.ch?.mode;
                    if (m !== "override" && m !== "upgrade" && m !== "downgrade") return false;
                  }
                }
                return true;
              };
              const groups = allUniqueReps.map((rep) => eqGroupByRep.get(rep));
              // Constant override/upgrade/downgrade classes are idempotent: any retained count >= 1 is
              // identical, so only [0, grp.length] (radix 2) need be tested; non-idempotent classes
              // (e.g. multiply -1) enumerate every excluded count 0..grp.length.
              const groupCounts = groups.map((g, idx) => (
                g.length > 1 && isIdempotentClass(allUniqueReps[idx])
                  ? [0, g.length]
                  : Array.from({ length: g.length + 1 }, (_, c) => c)
              ));
              const radices = groupCounts.map((c) => c.length);
              let totalStates = 1;
              for (const rad of radices) {
                totalStates *= rad;
                if (totalStates > 64) break;
              }
              if (totalStates > 64) {
                if (netTempDelta !== 0) classificationIncomplete = true;
              } else if (totalStates >= 3) {
                const strides = new Array(groups.length);
                let stride = 1;
                for (let i = 0; i < groups.length; i++) {
                  strides[i] = stride;
                  stride *= radices[i];
                }
                const stateVals = new Array(totalStates).fill(NaN);
                stateVals[0] = sim.endVal;
                for (let s = 1; s < totalStates && !(hasPosMarginal && hasNegMarginal); s++) {
                  let rem = s;
                  let totalExcluded = 0;
                  let singleGroupIdx = -1;
                  const ex = new Set();
                  for (let i = 0; i < groups.length; i++) {
                    const digit = rem % radices[i];
                    rem = (rem - digit) / radices[i];
                    const cnt = groupCounts[i][digit];
                    if (cnt > 0) {
                      totalExcluded += cnt;
                      singleGroupIdx = i;
                      const grp = groups[i];
                      for (let m = 0; m < cnt; m++) ex.add(grp[m]);
                    }
                  }
                  if (totalExcluded === 1 && singleGroupIdx >= 0) {
                    stateVals[s] = looValByRep.get(allUniqueReps[singleGroupIdx]);
                  } else {
                    const sub = runCachedGroupReplay(simCtx, ex)[attrKey];
                    if (sub.uncertain) {
                      classificationIncomplete = true;
                      continue;
                    }
                    stateVals[s] = sub.endVal;
                    const joint = zeroNoise(sim.endVal - sub.endVal);
                    if (joint > 0) hasPosMarginal = true;
                    else if (joint < 0) hasNegMarginal = true;
                  }
                }
                if (!(hasPosMarginal && hasNegMarginal)) {
                  for (let s = 0; s < totalStates && !(hasPosMarginal && hasNegMarginal); s++) {
                    const vWith = stateVals[s];
                    if (!Number.isFinite(vWith)) continue;
                    let rem = s;
                    for (let i = 0; i < groups.length; i++) {
                      const cnt = rem % radices[i];
                      rem = (rem - cnt) / radices[i];
                      if (cnt + 1 >= radices[i]) continue;
                      const vWithout = stateVals[s + strides[i]];
                      if (!Number.isFinite(vWithout)) continue;
                      const edge = zeroNoise(vWith - vWithout);
                      if (edge > 0) hasPosMarginal = true;
                      else if (edge < 0) hasNegMarginal = true;
                      if (hasPosMarginal && hasNegMarginal) break;
                    }
                  }
                }
              }
            }
            // Bounded pairwise check on zero-marginal representatives (also covers netTempDelta === 0 cases
            // such as mixed-mode redundant pairs behind a final upgrade).
            if (!hasPosMarginal || !hasNegMarginal) {
              if (zeroMarginalReps.length > 12) {
                classificationIncomplete = true;
              } else if (zeroMarginalReps.length >= 2) {
                for (let i = 0; i < zeroMarginalReps.length && !(hasPosMarginal && hasNegMarginal); i++) {
                  for (let j = i + 1; j < zeroMarginalReps.length && !(hasPosMarginal && hasNegMarginal); j++) {
                    const pair = runCachedGroupReplay(simCtx, new Set([zeroMarginalReps[i], zeroMarginalReps[j]]))[attrKey];
                    if (pair.uncertain) {
                      classificationIncomplete = true;
                      continue;
                    }
                    const m = zeroNoise(sim.endVal - pair.endVal);
                    if (m > 0) hasPosMarginal = true;
                    else if (m < 0) hasNegMarginal = true;
                  }
                }
              }
            }
            if (!hasPosMarginal || !hasNegMarginal) {
              for (const k of depClosure) {
                if (hasPosMarginal && hasNegMarginal) break;
                const kSim = full[k];
                const kBase = withoutTemp[k];
                const kPos = new Set();
                const kNeg = new Set();
                const fieldGroups = new Map();
                const addToFieldGroup = (phase, field, dir, ef) => {
                  for (const gKey of [`${phase}:${field}:${dir}`, `all:${field}:${dir}`]) {
                    if (!fieldGroups.has(gKey)) fieldGroups.set(gKey, new Set());
                    fieldGroups.get(gKey).add(ef);
                  }
                };
                const allTempRecs = [...kSim.records, ...(kSim.shadowTempRecords ?? [])];
                for (const r of allTempRecs) {
                  if (!r.isTemp) continue;
                  const mode = r.ch?.mode;
                  const isShadow = r.field === "base" || r.field === "racial" || (r.ch?.phase === "final" && r.field === "bonus");
                  let dir = null;
                  if (mode === "upgrade") dir = "pos";
                  else if (mode === "downgrade") dir = "neg";
                  else if (mode === "add") {
                    if (r.rawVal > 0) dir = "pos";
                    else if (r.rawVal < 0) dir = "neg";
                  } else if (mode === "subtract") {
                    if (r.rawVal > 0) dir = "neg";
                    else if (r.rawVal < 0) dir = "pos";
                  } else if (mode === "multiply") {
                    if (r.rawVal > 1) dir = "pos";
                    else if (r.rawVal < 1) dir = "neg";
                  } else if (mode === "override") {
                    // Always group redundant overrides by phase+field regardless of comparison against persisted source,
                    // since an override back to source value can still cancel earlier permanent bonuses.
                    addToFieldGroup(r.ch?.phase ?? "initial", r.field, "override", r.ef);
                    const refBase = r.field === "base"
                      ? kSim.baseSource
                      : (r.field === "racial"
                        ? kSim.racialSource
                        : (r.field === "bonus" ? kSim.bonusSource : kBase.endVal));
                    if (r.rawVal > refBase) dir = "pos";
                    else if (r.rawVal < refBase) dir = "neg";
                  }
                  if (!dir) continue;
                  addToFieldGroup(r.ch?.phase ?? "initial", r.field, dir, r.ef);
                  if (!isShadow) {
                    if (dir === "pos") kPos.add(r.ef);
                    else kNeg.add(r.ef);
                  }
                }
                const candidateGroups = [kPos, kNeg, ...fieldGroups.values()];
                for (const group of candidateGroups) {
                  if (group.size < 2) continue;
                  const g = runCachedGroupReplay(simCtx, group)[attrKey];
                  if (g.uncertain) {
                    classificationIncomplete = true;
                    continue;
                  }
                  const m = zeroNoise(sim.endVal - g.endVal);
                  if (m > 0) hasPosMarginal = true;
                  else if (m < 0) hasNegMarginal = true;
                }
              }
              // Cross-ability redundant groups (e.g. max(DES.base, CON.base, INT.base, SAB.base) - max(CAR.base, FOR.base)):
              // Probe all subsets of size 2..n-1 of distinct upstream abilities with temp effects (<= 6 abilities -> at most 56 subsets).
              if (!hasPosMarginal || !hasNegMarginal) {
                const attrTempSets = [];
                for (const k of depClosure) {
                  const kEffs = new Set();
                  const kSim = full[k];
                  for (const r of [...kSim.records, ...(kSim.shadowTempRecords ?? [])]) {
                    if (r.isTemp) kEffs.add(r.ef);
                  }
                  if (kEffs.size > 0) attrTempSets.push(kEffs);
                }
                const n = attrTempSets.length;
                if (n >= 2) {
                  const fullMask = (1 << n) - 1;
                  for (let mask = 1; mask < fullMask && !(hasPosMarginal && hasNegMarginal); mask++) {
                    // Skip singletons (already tested per-ability)
                    if ((mask & (mask - 1)) === 0) continue;
                    const union = new Set();
                    for (let i = 0; i < n; i++) {
                      if (mask & (1 << i)) for (const ef of attrTempSets[i]) union.add(ef);
                    }
                    if (union.size < 2) continue;
                    const g = runCachedGroupReplay(simCtx, union)[attrKey];
                    if (g.uncertain) {
                      classificationIncomplete = true;
                      continue;
                    }
                    const m = zeroNoise(sim.endVal - g.endVal);
                    if (m > 0) hasPosMarginal = true;
                    else if (m < 0) hasNegMarginal = true;
                  }
                }
              }
            }
          }
        }
        if (hasPosMarginal && hasNegMarginal) {
          state = "mixed";
        } else if (classificationIncomplete) {
          state = "neutral";
        } else if (netTempDelta > 0) {
          state = "buffed";
        } else if (netTempDelta < 0) {
          state = "debuffed";
        }
      }

      return {
        key: this.key,
        title: localize(metaInfo.full),
        subtitle: metaInfo.abbr,
        total,
        totalText: formatSignedClean(total),
        state,
        stateLabel: stateLabelFor(state, localize),
        pinHintKey: "PARAGON.Breakdown.PinHintRoll",
        groups,
        notes: [],
        meta: {
          attrKey,
          baseSource: sim.baseSource,
          racialSource: sim.racialSource,
          bonusSource: sim.bonusSource,
          bonusDerived: sim.bonusDerived,
        },
      };
    },
  });
}

export const ABILITY_DESCRIPTORS = Object.freeze(
  Object.fromEntries(ABILITY_KEYS.map((k) => [k, createAbilityDescriptor(k)])),
);

const SAVE_SKILL_SET = new Set(["fort", "refl", "vont"]);
const ATTACK_SKILL_SET = new Set(["luta", "pont"]);
const T20_SIZE_MODIFIERS = Object.freeze({
  min: 5,
  peq: 2,
  med: 0,
  gra: -2,
  eno: -5,
  col: -10,
});

function withEffectReplacementData(baseRollData, ef) {
  if (typeof ef?.getReplacementData !== "function") return baseRollData;
  try {
    const extra = ef.getReplacementData(baseRollData);
    if (extra && typeof extra === "object") {
      return { ...baseRollData, ...extra };
    }
  } catch {
    // Fall back to base rollData if custom replacement hook throws
  }
  return baseRollData;
}

function sortOpsByPriority(ops) {
  return [...ops].sort((a, b) => (a.priority - b.priority) || (a.order - b.order));
}

function replayPenaltyField(sourceVal, ops, evalRollDataBase, localize) {
  let cur = -Math.abs(toFiniteNumber(sourceVal, 0));
  const records = [];
  let uncertain = false;
  let hadOverride = false;

  for (const op of sortOpsByPriority(ops)) {
    const rd = withEffectReplacementData(evalRollDataBase, op.ef);
    const ev = evaluateDeterministicFormula(op.ch.value, rd);
    if (!ev.deterministic) {
      uncertain = true;
      records.push({
        entry: {
          label: op.efName,
          detail: `${localize("PARAGON.Breakdown.ArmorPenalty")} · ${localize("PARAGON.Breakdown.NonDeterministic")}`,
          valueText: String(op.ch.value ?? "").trim() || "—",
          numeric: null,
          kind: "note",
          isTemporary: op.isTemp,
          isCondition: op.isCond,
          superseded: false,
        },
        isTemp: op.isTemp,
        delta: 0,
        indeterminate: op.isTemp,
        superseded: false,
      });
      continue;
    }

    const castVal = -Math.abs(ev.value);
    const prev = cur;
    let next = cur;
    if (op.ch.mode === "add") next = zeroNoise(cur + castVal);
    else if (op.ch.mode === "subtract") next = zeroNoise(cur - castVal);
    else if (op.ch.mode === "override") {
      next = castVal;
      hadOverride = true;
      for (const r of records) {
        r.superseded = true;
        r.entry.superseded = true;
        r.entry.numeric = null;
        r.entry.detail = localize("PARAGON.Breakdown.Superseded");
      }
    } else if (op.ch.mode === "multiply") next = zeroNoise(cur * castVal);
    else if (op.ch.mode === "upgrade") next = Math.max(cur, castVal);
    else if (op.ch.mode === "downgrade") next = Math.min(cur, castVal);
    else {
      uncertain = true;
      continue;
    }

    // Foundry v14 DataField.applyChange calls this.clean(updated) -> _cast(updated) only when updated !== current;
    // T20 PenaltyField._cast returns -Math.abs(Number(value)), flipping positive arithmetic results negative.
    if (next !== prev) next = -Math.abs(next);
    const delta = zeroNoise(next - prev);
    cur = next;

    if (op.ch.mode === "override") {
      records.push({
        entry: {
          label: op.efName,
          detail: localize("PARAGON.Breakdown.ArmorPenalty"),
          valueText: `=${next}`,
          numeric: next,
          kind: "additive",
          isTemporary: op.isTemp,
          isCondition: op.isCond,
          superseded: false,
        },
        isTemp: op.isTemp,
        delta,
        indeterminate: false,
        superseded: false,
      });
    } else if (delta !== 0) {
      records.push({
        entry: {
          label: op.efName,
          detail: localize("PARAGON.Breakdown.ArmorPenalty"),
          valueText: formatSigned(delta),
          numeric: delta,
          kind: "additive",
          isTemporary: op.isTemp,
          isCondition: op.isCond,
          superseded: false,
        },
        isTemp: op.isTemp,
        delta,
        indeterminate: false,
        superseded: false,
      });
    }
  }

  return { value: cur, records, uncertain, hadOverride };
}

function setSkillFieldInRollData(rdBase, skillKey, field, val) {
  if (!rdBase || rdBase.pericias?.[skillKey]?.[field] === val) return rdBase;
  return {
    ...rdBase,
    pericias: {
      ...(rdBase.pericias ?? {}),
      [skillKey]: { ...(rdBase.pericias?.[skillKey] ?? {}), [field]: val },
    },
  };
}

function replayNumericSkillField(
  startVal,
  ops,
  evalRollDataBase,
  localize,
  { detailPrefix = "", min = null, selfRefSkillKey = null, selfRefField = "value", setSelfInRollData = null, peerFields = null } = {},
) {
  let cur = toFiniteNumber(startVal, 0);
  const records = [];
  let uncertain = false;
  let selfTainted = false;
  let hadOverride = false;
  let stepRdBase = evalRollDataBase;

  const updateSelfInRollData = (rd, val) => {
    if (!rd) return rd;
    if (typeof setSelfInRollData === "function") return setSelfInRollData(rd, val);
    if (selfRefSkillKey) return setSkillFieldInRollData(rd, selfRefSkillKey, selfRefField, val);
    return rd;
  };
  const hasSelfRef = Boolean(selfRefSkillKey || typeof setSelfInRollData === "function");

  if (hasSelfRef && stepRdBase) {
    stepRdBase = updateSelfInRollData(stepRdBase, cur);
  }

  // Interleave peer field ops in shared Foundry priority order when cross-field references exist
  const peerState = new Map();
  let combinedOps;
  if (peerFields && peerFields.length > 0) {
    combinedOps = ops.map((op) => ({ ...op, _peerId: null }));
    for (let i = 0; i < peerFields.length; i++) {
      const pf = peerFields[i];
      const pCur = toFiniteNumber(pf.startVal, 0);
      peerState.set(i, { cur: pCur, skillKey: pf.skillKey, field: pf.field, min: pf.min ?? null });
      if (stepRdBase) {
        stepRdBase = setSkillFieldInRollData(stepRdBase, pf.skillKey, pf.field, pCur);
      }
      for (const pop of pf.ops) {
        combinedOps.push({ ...pop, _peerId: i });
      }
    }
    combinedOps = sortOpsByPriority(combinedOps);
  } else {
    combinedOps = sortOpsByPriority(ops);
  }

  for (const op of combinedOps) {
    const isPeer = op._peerId !== null && op._peerId !== undefined;
    const rd = withEffectReplacementData(stepRdBase, op.ef);
    const ev = evaluateDeterministicFormula(op.ch.value, rd);
    if (!ev.deterministic) {
      if (ev.unresolvedPath) {
        // Foundry skips numeric AE changes whose @path is genuinely undefined/null (even if dice are present)
        continue;
      }
      if (isPeer) {
        // Mark only this peer field as tainted (NaN in rollData); consumers reading it later become uncertain
        const ps = peerState.get(op._peerId);
        ps.cur = NaN;
        if (stepRdBase) {
          stepRdBase = setSkillFieldInRollData(stepRdBase, ps.skillKey, ps.field, NaN);
        }
        continue;
      }
      uncertain = true;
      selfTainted = true;
      if (hasSelfRef && stepRdBase) {
        stepRdBase = updateSelfInRollData(stepRdBase, NaN);
      }
      records.push({
        entry: {
          label: op.efName,
          detail: detailPrefix
            ? `${detailPrefix} · ${localize("PARAGON.Breakdown.NonDeterministic")}`
            : localize("PARAGON.Breakdown.NonDeterministic"),
          valueText: String(op.ch.value ?? "").trim() || "—",
          numeric: null,
          kind: "note",
          isTemporary: op.isTemp,
          isCondition: op.isCond,
          superseded: false,
        },
        isTemp: op.isTemp,
        delta: 0,
        indeterminate: op.isTemp,
        superseded: false,
      });
      continue;
    }

    const val = ev.value;
    if (isPeer) {
      const ps = peerState.get(op._peerId);
      const prev = ps.cur;
      if (!Number.isFinite(prev) && op.ch.mode !== "override") continue;
      let next = prev;
      if (op.ch.mode === "add") next = zeroNoise(prev + val);
      else if (op.ch.mode === "subtract") next = zeroNoise(prev - val);
      else if (op.ch.mode === "override") next = zeroNoise(val);
      else if (op.ch.mode === "multiply") next = zeroNoise(prev * val);
      else if (op.ch.mode === "upgrade") next = Math.max(prev, val);
      else if (op.ch.mode === "downgrade") next = Math.min(prev, val);
      else {
        ps.cur = NaN;
        if (stepRdBase) {
          stepRdBase = setSkillFieldInRollData(stepRdBase, ps.skillKey, ps.field, NaN);
        }
        continue;
      }
      if (ps.min !== null && next !== prev) next = Math.max(next, ps.min);
      ps.cur = next;
      if (stepRdBase) {
        stepRdBase = setSkillFieldInRollData(stepRdBase, ps.skillKey, ps.field, next);
      }
      continue;
    }

    const prev = cur;
    let next = cur;
    if (op.ch.mode === "add") next = zeroNoise(cur + val);
    else if (op.ch.mode === "subtract") next = zeroNoise(cur - val);
    else if (op.ch.mode === "override") {
      next = zeroNoise(val);
      hadOverride = true;
      for (const r of records) {
        r.superseded = true;
        r.entry.superseded = true;
        r.entry.numeric = null;
        r.entry.detail = localize("PARAGON.Breakdown.Superseded");
      }
    } else if (op.ch.mode === "multiply") next = zeroNoise(cur * val);
    else if (op.ch.mode === "upgrade") next = Math.max(cur, val);
    else if (op.ch.mode === "downgrade") next = Math.min(cur, val);
    else {
      uncertain = true;
      continue;
    }

    if (min !== null && next !== prev) next = Math.max(next, min);
    const delta = zeroNoise(next - prev);
    cur = next;
    if (op.ch.mode === "override") {
      selfTainted = false;
      uncertain = false;
    }
    if (hasSelfRef && stepRdBase && !selfTainted) {
      stepRdBase = updateSelfInRollData(stepRdBase, cur);
    }

    if (op.ch.mode === "override") {
      records.push({
        entry: {
          label: op.efName,
          detail: detailPrefix || undefined,
          valueText: `=${formatSigned(next)}`,
          numeric: next,
          kind: "additive",
          isTemporary: op.isTemp,
          isCondition: op.isCond,
          superseded: false,
        },
        ef: op.ef,
        isTemp: op.isTemp,
        delta,
        indeterminate: false,
        superseded: false,
      });
    } else if (delta !== 0 || op.ch.mode === "multiply" || op.ch.mode === "upgrade" || op.ch.mode === "downgrade") {
      if (delta !== 0) {
        records.push({
          entry: {
            label: op.efName,
            detail: detailPrefix || undefined,
            valueText: formatSigned(delta),
            numeric: delta,
            kind: "additive",
            isTemporary: op.isTemp,
            isCondition: op.isCond,
            superseded: false,
          },
          ef: op.ef,
          isTemp: op.isTemp,
          delta,
          indeterminate: false,
          superseded: false,
        });
      }
    }
  }

  return { value: cur, records, uncertain, hadOverride };
}

const PEER_SKILL_FIELD_REF_RX = /@\{?pericias\.([a-z0-9_]+)\.(value|condi)\}?/gi;

function computePeerSkillPreFinal(actor, peerKey, skillSim, localize, keep, simCtx = null) {
  const peerSkill = actor?.system?.pericias?.[peerKey];
  if (!peerSkill) return 0;
  const peerSource = actor?._source?.system?.pericias?.[peerKey] ?? {};
  const { opsByKey, probeRollData, preFinalRollData, preFinalGlobalPools } = skillSim;
  const filterOp = typeof keep === "function" ? keep : () => true;
  const evalRd = simCtx?.simPreFinalRd ?? preFinalRollData;

  const halfLevel = Number.isFinite(Number(peerSkill.meionivel))
    ? Number(peerSkill.meionivel)
    : Math.floor(toFiniteNumber(actor?.system?.attributes?.nivel?.value, 0) / 2);

  const trainedOps = (opsByKey.get(`system.pericias.${peerKey}.treinado`) ?? []).filter((o) => o.ch.phase !== "final" && filterOp(o));
  const isTrained = trainedOps.length > 0
    ? replayBooleanField(Boolean(peerSource.treinado ?? peerSkill.treinado), trainedOps, probeRollData).value
    : Boolean(peerSource.treinado ?? peerSkill.treinado);
  const treinoVal = isTrained
    ? (typeof keep === "function"
      ? replayNumericSkillField(skillSim.treinoBase, skillSim.treinoInitOps.filter(filterOp), probeRollData, localize).value
      : skillSim.treinoReplay.value)
    : 0;

  const attrOps = (opsByKey.get(`system.pericias.${peerKey}.atributo`) ?? []).filter((o) => o.ch.phase !== "final" && filterOp(o));
  const rawAttrKey = attrOps.length > 0
    ? replayStringField(peerSource.atributo || peerSkill.atributo || "for", attrOps, probeRollData).value
    : (peerSource.atributo || peerSkill.atributo || "for");
  const attrKey = ABILITY_SET.has(rawAttrKey) ? rawAttrKey : "for";
  const attrVal = simCtx?.simPreFinalRd && simCtx.simPreFinalRd[attrKey] !== undefined
    ? toFiniteNumber(simCtx.simPreFinalRd[attrKey], 0)
    : toFiniteNumber(skillSim.preFinalScalars?.[attrKey] ?? actor?.system?.atributos?.[attrKey]?.value, 0);

  const outrosOps = (opsByKey.get(`system.pericias.${peerKey}.outros`) ?? []).filter((o) => o.ch.phase !== "final" && filterOp(o));
  const outrosVal = replayNumericSkillField(toFiniteNumber(peerSource.outros, 0), outrosOps, probeRollData, localize).value;

  const pdaToggleOps = (opsByKey.get(`system.pericias.${peerKey}.pda`) ?? []).filter((o) => o.ch.phase !== "final" && filterOp(o));
  const peerUsesPda = pdaToggleOps.length > 0
    ? replayBooleanField(Boolean(peerSource.pda ?? peerSkill.pda), pdaToggleOps, probeRollData).value
    : Boolean(peerSource.pda ?? peerSkill.pda);
  const pdaVal = peerUsesPda
    ? -Math.abs(toFiniteNumber(simCtx?.simPostEquipPda ?? simCtx?.simPreFinalRd?.pda ?? skillSim.postEquipPda, 0))
    : 0;

  const sizeToggleOps = (opsByKey.get(`system.pericias.${peerKey}.size`) ?? []).filter((o) => o.ch.phase !== "final" && filterOp(o));
  const peerUsesSize = sizeToggleOps.length > 0
    ? replayBooleanField(Boolean(peerSource.size ?? peerSkill.size), sizeToggleOps, probeRollData).value
    : Boolean(peerSource.size ?? peerSkill.size);
  const sizeVal = peerUsesSize
    ? toFiniteNumber(simCtx?.simSizeMod ?? skillSim.sizeReplay?.mod ?? skillSim.initialSizeMod, 0)
    : 0;

  let globalSum = 0;
  if (simCtx?.evalPool) {
    globalSum += simCtx.evalPool("geral");
    const resPool = SAVE_SKILL_SET.has(peerKey) ? simCtx.evalPoolRes() : null;
    if (resPool && resPool.count > 0) {
      globalSum += resPool.sum;
    } else if (ATTACK_SKILL_SET.has(peerKey)) {
      globalSum += simCtx.evalPool("ataque");
    } else {
      globalSum += simCtx.evalPool("semataque");
    }
    if (preFinalGlobalPools.atr[attrKey]) globalSum += simCtx.evalPool("atr", attrKey);
  } else {
    globalSum = preFinalGlobalPools.geral.sum;
    if (SAVE_SKILL_SET.has(peerKey) && preFinalGlobalPools.resistencia.count > 0) {
      globalSum += preFinalGlobalPools.resistencia.sum;
    } else if (ATTACK_SKILL_SET.has(peerKey)) {
      globalSum += preFinalGlobalPools.ataque.sum;
    } else {
      globalSum += preFinalGlobalPools.semataque.sum;
    }
    if (preFinalGlobalPools.atr[attrKey]) globalSum += preFinalGlobalPools.atr[attrKey].sum;
  }

  const bonusOps = [
    ...(opsByKey.get(`system.pericias.${peerKey}.bonus`) ?? []),
    ...(opsByKey.get("system.pericias.*.bonus") ?? []),
  ].filter((o) => o.ch.phase !== "final" && filterOp(o));
  const bonusItems = replaySkillBonusArray(peerSource.bonus, bonusOps, probeRollData, peerSkill.bonus, Boolean(keep));
  let bonusSum = 0;
  for (const it of bonusItems) {
    const rd = it.op ? withEffectReplacementData(evalRd, it.op.ef) : evalRd;
    const ev = evaluateDeterministicFormula(it.term, rd, { missingAsZero: true });
    if (ev.deterministic) bonusSum += ev.value;
  }

  const condiOps = [
    ...(opsByKey.get(`system.pericias.${peerKey}.condi`) ?? []),
    ...(opsByKey.get("system.pericias.*.condi") ?? []),
  ].filter((o) => o.ch.phase !== "final" && filterOp(o));
  const condiVal = replayNumericSkillField(toFiniteNumber(peerSource.condi, 0), condiOps, probeRollData, localize).value;

  const peerBonusPath = `system.pericias.${peerKey}.bonus`;
  let peerPostTruncContrib = 0;
  for (const c of skillSim.applied?.contributions ?? []) {
    if (c?.path === peerBonusPath && c?.target === "skill-value" && Number.isFinite(Number(c.value))) {
      peerPostTruncContrib = zeroNoise(peerPostTruncContrib + Number(c.value));
    }
  }

  return zeroNoise(Math.trunc(zeroNoise(halfLevel + treinoVal + attrVal + outrosVal + pdaVal + sizeVal + globalSum + bonusSum + condiVal)) + peerPostTruncContrib);
}

function collectFinalPeerFields(actor, selfSkillKey, selfField, finalOps, skillSim, localize, ownCondiPreFinal, keep, simCtx = null) {
  if (!finalOps || finalOps.length === 0) return null;
  const { opsByKey, probeRollData } = skillSim;
  const filterOp = typeof keep === "function" ? keep : () => true;
  const visited = new Set([`${selfSkillKey}.${selfField}`]);
  const queue = [...finalOps];
  const peerFields = [];

  while (queue.length > 0) {
    const op = queue.shift();
    const raw = String(op.ch?.value ?? "");
    if (!raw.includes("pericias.")) continue;
    PEER_SKILL_FIELD_REF_RX.lastIndex = 0;
    let m;
    while ((m = PEER_SKILL_FIELD_REF_RX.exec(raw)) !== null) {
      const k = m[1];
      const field = m[2];
      const id = `${k}.${field}`;
      if (visited.has(id)) continue;
      visited.add(id);
      // Never seed nonexistent skills — leave absent paths unresolved so Foundry skips the change
      if (!actor?.system?.pericias?.[k]) continue;

      let allPeerFinalOps;
      if (field === "condi") {
        allPeerFinalOps = [
          ...(opsByKey.get(`system.pericias.${k}.condi`) ?? []),
          ...(opsByKey.get("system.pericias.*.condi") ?? []),
        ].filter((o) => o.ch.phase === "final");
      } else {
        allPeerFinalOps = (opsByKey.get(`system.pericias.${k}.value`) ?? [])
          .filter((o) => o.ch.phase === "final");
      }
      const isCounterfactual = typeof keep === "function";
      // In live mode, skip peers that have no final ops (rollData already holds their final value).
      // In counterfactual mode, always seed referenced peers so excluded effects don't leak live values.
      if (allPeerFinalOps.length === 0 && !isCounterfactual) continue;
      const peerFinalOps = isCounterfactual ? allPeerFinalOps.filter(filterOp) : allPeerFinalOps;

      let startVal;
      if (field === "condi") {
        if (k === selfSkillKey) {
          startVal = ownCondiPreFinal;
        } else {
          const peerSource = actor?._source?.system?.pericias?.[k] ?? {};
          const peerCondiInitOps = [
            ...(opsByKey.get(`system.pericias.${k}.condi`) ?? []),
            ...(opsByKey.get("system.pericias.*.condi") ?? []),
          ].filter((o) => o.ch.phase !== "final" && filterOp(o));
          startVal = replayNumericSkillField(toFiniteNumber(peerSource.condi, 0), peerCondiInitOps, probeRollData, localize).value;
        }
      } else {
        startVal = computePeerSkillPreFinal(actor, k, skillSim, localize, keep, simCtx);
      }

      peerFields.push({
        skillKey: k,
        field,
        startVal,
        ops: peerFinalOps,
        min: field === "value" ? 0 : null,
      });
      for (const pop of peerFinalOps) queue.push(pop);
    }
  }

  return peerFields.length > 0 ? peerFields : null;
}

function substituteNativeStringRefs(rawStr, rollData) {
  let missingPath = false;
  const resolved = String(rawStr ?? "").replace(FOUNDRY_DATA_REF_RX, (match, braced, bare) => {
    const path = braced ?? bare;
    const val = lookupPath(rollData, path);
    if (val === undefined || val === null) {
      missingPath = true;
      return match;
    }
    return String(val);
  });
  return { resolved, missingPath };
}

function replayBooleanField(sourceBool, ops, evalRollDataBase) {
  let cur = Boolean(sourceBool);
  let lastToggleOp = null;
  for (const op of sortOpsByPriority(ops)) {
    const raw = op.ch.value;
    let castBool;
    if (typeof raw === "string") {
      // Foundry v14 DataField._castChangeDelta substitutes @refs as native strings (skipping if unresolved),
      // then BooleanField._cast returns `value === "true"` (exact match).
      const rd = withEffectReplacementData(evalRollDataBase, op.ef);
      const sub = substituteNativeStringRefs(raw, rd);
      if (sub.missingPath) continue;
      castBool = sub.resolved === "true";
    } else {
      castBool = Boolean(raw);
    }
    let next = cur;
    if (op.ch.mode === "override") next = castBool;
    else if (op.ch.mode === "add" || op.ch.mode === "upgrade") next = cur || castBool;
    else if (op.ch.mode === "subtract") next = cur !== castBool;
    else if (op.ch.mode === "multiply" || op.ch.mode === "downgrade") next = cur && castBool;
    if (next !== cur) lastToggleOp = op;
    cur = next;
  }
  return { value: cur, lastToggleOp };
}

function replayStringField(sourceStr, ops, evalRollDataBase) {
  let cur = String(sourceStr ?? "");
  let lastOp = null;
  for (const op of sortOpsByPriority(ops)) {
    const raw = op.ch.value;
    const rd = withEffectReplacementData(evalRollDataBase, op.ef);
    const sub = substituteNativeStringRefs(String(raw ?? ""), rd);
    if (sub.missingPath) continue;
    const val = sub.resolved.trim();
    let next = cur;
    if (op.ch.mode === "override") next = val;
    else if (op.ch.mode === "add") next = cur + val;
    if (next !== cur) lastOp = op;
    cur = next;
  }
  return { value: cur, lastOp };
}

function replaySkillBonusArray(sourceArr, initOps, probeRollData, finalArr, hasFinalOps) {
  const items = (Array.isArray(sourceArr) ? sourceArr : [])
    .map((s) => String(s ?? "").trim())
    .filter(Boolean)
    .map((term) => ({ term, op: null }));

  for (const op of sortOpsByPriority(initOps)) {
    const rd = withEffectReplacementData(probeRollData, op.ef);
    const rawStr = String(op.ch.value ?? "").trim();
    if (!rawStr) continue;
    const sub = substituteNativeStringRefs(rawStr, rd);
    if (sub.missingPath) continue;
    const term = sub.resolved.trim();
    if (!term) continue;
    if (op.ch.mode === "add") {
      items.push({ term, op });
    } else if (op.ch.mode === "subtract") {
      const idx = items.findIndex((it) => it.term === term);
      if (idx !== -1) items.splice(idx, 1);
    } else if (op.ch.mode === "override") {
      items.length = 0;
      items.push({ term, op });
    }
  }

  // If no final-phase ops mutated the array, preserve any extra terms present in actor's prepared array
  // that did not come from _source or initial AEs (e.g. system-injected bonuses or test fixtures).
  if (!hasFinalOps && Array.isArray(finalArr)) {
    const remaining = items.map((it) => it.term);
    for (const raw of finalArr) {
      const s = String(raw ?? "").trim();
      if (!s) continue;
      const idx = remaining.indexOf(s);
      if (idx !== -1) {
        remaining.splice(idx, 1);
      } else {
        items.push({ term: s, op: null });
      }
    }
  }

  return items;
}

function getSkillSimCache(ctx) {
  const { actor, settings, rollData, sourceSystem, effects, localize, options } = ctx;
  const cache = options?._renderCache;
  if (cache?.skillSim) return cache.skillSim;

  const abilitySim = getAbilitySimulationContext(ctx);
  const meta = abilitySim.full._meta ?? {};
  const castAttrKey = ABILITY_SET.has(String(actor?.system?.attributes?.conjuracao ?? "").trim())
    ? String(actor.system.attributes.conjuracao).trim()
    : "";

  const preBonusScalars = meta.preBonusScalars ?? {};
  const preFinalScalars = meta.preFinalScalars ?? {};
  const liveAtributos = {};
  for (const k of ABILITY_KEYS) {
    liveAtributos[k] = { ...(actor?.system?.atributos?.[k] ?? {}), value: preFinalScalars[k] ?? toFiniteNumber(actor?.system?.atributos?.[k]?.value, 0) };
  }
  const preBonusAtributos = {};
  for (const k of ABILITY_KEYS) {
    preBonusAtributos[k] = { ...(actor?.system?.atributos?.[k] ?? {}), value: preBonusScalars[k] ?? toFiniteNumber(actor?.system?.atributos?.[k]?.value, 0) };
  }

  const rawProbeRollData = abilitySim.plan?.probeRollData ?? rollData;
  const nivelForTreino = toFiniteNumber(actor?.system?.attributes?.nivel?.value, 0);
  const levelDerivedTreino = nivelForTreino >= 15 ? 6 : nivelForTreino >= 7 ? 4 : 2;
  const withTreinoRollData = (rd, treinoVal) => ({
    ...rd,
    treino: treinoVal,
    attributes: rd?.attributes ? { ...rd.attributes, treino: treinoVal } : { treino: treinoVal },
  });

  // Preliminary probe with level-derived treino & base size if any AE mutates them (prevents final override leaks)
  const hasAnyTreinoOp = effects.some((ef) =>
    collectEffectChanges(ef, rawProbeRollData, { deferEligibility: true }).some((ch) => ch.key === "system.attributes.treino"),
  );
  const hasAnySizeOp = effects.some((ef) =>
    collectEffectChanges(ef, rawProbeRollData, { deferEligibility: true }).some((ch) => ch.key === "system.tracos.tamanho"),
  );
  const sizeModMap = globalThis.CONFIG?.T20?.sizeModifiers ?? T20_SIZE_MODIFIERS;
  const sizeKeyToMod = (k) => toFiniteNumber(sizeModMap?.[k], 0);
  const sizeSourceKey = sourceSystem?.tracos?.tamanho ?? actor?.system?.tracos?.tamanho ?? "med";
  const baseSizeMod = sizeKeyToMod(sizeSourceKey);
  const treinoBase = hasAnyTreinoOp
    ? levelDerivedTreino
    : toFiniteNumber(actor?.system?.attributes?.treino, toFiniteNumber(rollData?.treino, levelDerivedTreino));
  let probeRollData = hasAnyTreinoOp ? withTreinoRollData(rawProbeRollData, treinoBase) : rawProbeRollData;
  if (hasAnySizeOp) {
    probeRollData = { ...probeRollData, tamanho: baseSizeMod };
  }

  const basePreBonusRollData = buildPhaseRollData(rollData, preBonusScalars, preBonusAtributos, castAttrKey);
  const rawBasePreFinalRollData = buildPhaseRollData(rollData, preFinalScalars, liveAtributos, castAttrKey);
  // T20 1.6.7 refreshes individual ability scalars before prepareSkill, but leaves @atributoChave at its pre-bonus
  // value until the next getRollData() call (final-phase AEs).
  const basePreFinalRollData = (castAttrKey && preBonusScalars[castAttrKey] !== rawBasePreFinalRollData?.atributoChave)
    ? { ...rawBasePreFinalRollData, atributoChave: preBonusScalars[castAttrKey] }
    : rawBasePreFinalRollData;

  // Single pass over all Active Effects (phase-accurate eligibility, 1 shouldApplyChange call per (change, phase) per render)
  const opsByKey = new Map();
  const pushOp = (k, op) => {
    let arr = opsByKey.get(k);
    if (!arr) {
      arr = [];
      opsByKey.set(k, arr);
    }
    arr.push(op);
  };

  const eligCache = cache ? (cache._extEligCache ??= new Map()) : null;
  let order = 0;
  for (const ef of effects) {
    const isTemp = isEffectTemporary(ef);
    const isCond = isEffectCondition(ef);
    const efName = ef.name || localize("PARAGON.Breakdown.EffectFallback");
    const hasEligibility = typeof ef?.shouldApplyChange === "function";
    for (const ch of collectEffectChanges(ef, probeRollData, { deferEligibility: true })) {
      const k = ch.key;
      if (
        k.startsWith("system.pericias.")
        || k.startsWith("system.modificadores.pericias.")
        || k === "system.attributes.defesa.pda"
        || k === "system.tracos.tamanho"
        || k === "system.attributes.treino"
      ) {
        if (hasEligibility) {
          const phaseBase = ch.phase === "final" ? basePreFinalRollData : probeRollData;
          const phaseRepl = withEffectReplacementData(phaseBase, ef);
          if (!checkCachedEligibility(ef, ch.rawChange, ch.phase, phaseRepl, eligCache)) continue;
        }
        const priority = Number.isFinite(Number(ch.priority)) ? Number(ch.priority) : (DEFAULT_MODE_PRIORITY[ch.mode] ?? 20);
        pushOp(k, { ef, efName, isTemp, isCond, ch, priority, order: order++ });
      }
    }
  }

  // Equipment + PenaltyField PDA computed once per render (initial-phase AEs evaluate against probeRollData)
  const equipItems = getActorItemsByType(actor, "equipamento")
    .filter((item) => isEquipmentItemEquipped(item, settings.equipmentSlots));
  const armorItem = equipItems.find((i) => ["leve", "pesada"].includes(i.system?.tipo)) ?? null;
  const shieldItem = equipItems.find((i) => i.system?.tipo === "escudo") ?? null;
  const accessoryItems = equipItems.filter((i) => !["leve", "pesada", "escudo"].includes(i.system?.tipo));

  const applied = ctx.t20cp?.applied ?? null;
  const suppressedPdaReasons = new Set(["redirected", "folded", "not-stacking"]);
  const suppressedPdaPool = (applied?.suppressed ?? [])
    .filter((s) => s?.key === "system.attributes.defesa.pda" && suppressedPdaReasons.has(s?.reason) && (s?.effectUuid || s?.effectId));
  const pdaNotStacking = (applied?.suppressed ?? [])
    .filter((s) => s?.key === "system.attributes.defesa.pda" && s?.reason === "not-stacking");
  const suppressedPdaAccessoryIds = new Set(
    pdaNotStacking
      .filter((s) => !s?.effectId && (s?.item?.id || s?.sourceItemId))
      .map((s) => s.item?.id ?? s.sourceItemId),
  );
  const pdaContributions = (applied?.contributions ?? [])
    .filter((c) => c?.path === "system.attributes.defesa.pda" && Number.isFinite(Number(c?.value)) && Number(c.value) !== 0);
  const pdaContributionsSum = zeroNoise(pdaContributions.reduce((acc, c) => acc + Number(c.value), 0));

  const pdaInitialOps = (opsByKey.get("system.attributes.defesa.pda") ?? [])
    .filter((op) => op.ch.phase !== "final" && !consumeT20CPChangeMatch(suppressedPdaPool, op.ef, op.ch));
  const pdaSource = toFiniteNumber(sourceSystem?.attributes?.defesa?.pda, 0);
  const pdaReplay = replayPenaltyField(pdaSource, pdaInitialOps, probeRollData, localize);
  const pdaItemsPenalty = zeroNoise(
    (armorItem ? toFiniteNumber(armorItem.system?.armadura?.penalidade, 0) : 0)
    + (shieldItem ? toFiniteNumber(shieldItem.system?.armadura?.penalidade, 0) : 0)
    + accessoryItems
      .filter((it) => !(it.id && suppressedPdaAccessoryIds.has(it.id)))
      .reduce((acc, it) => acc + toFiniteNumber(it.system?.armadura?.penalidade, 0), 0),
  );
  const preEquipPda = pdaReplay.value;
  const postEquipPda = zeroNoise(preEquipPda + pdaItemsPenalty + pdaContributionsSum);

  // Training bonus (attributes.treino) base from level + initial-phase AEs (final-phase treino does not affect prepareSkill)
  const treinoInitOps = (opsByKey.get("system.attributes.treino") ?? []).filter((op) => op.ch.phase !== "final");
  const treinoReplay = replayNumericSkillField(treinoBase, treinoInitOps, probeRollData, localize, {
    detailPrefix: localize("PARAGON.Breakdown.Training"),
  });
  const treinoPermReplay = replayNumericSkillField(
    treinoBase,
    treinoInitOps.filter((o) => !o.isTemp),
    probeRollData,
    localize,
    { detailPrefix: localize("PARAGON.Breakdown.Training") },
  );

  // Actor size (system.tracos.tamanho) initial-phase replay (final-phase size does not affect prepareSkill)
  const sizeInitOps = (opsByKey.get("system.tracos.tamanho") ?? []).filter((o) => o.ch.phase !== "final");
  const sizeReplay = replayStringField(sizeSourceKey, sizeInitOps, probeRollData);
  const initialSizeMod = hasAnySizeOp
    ? sizeKeyToMod(sizeReplay.value)
    : toFiniteNumber(rollData?.tamanho, sizeKeyToMod(actor?.system?.tracos?.tamanho));

  const withPdaRollData = (rd, pdaVal) => {
    if (!rd) return rd;
    const nestedSame = rd.attributes?.defesa?.pda === pdaVal;
    if (rd.pda === pdaVal && nestedSame) return rd;
    return {
      ...rd,
      pda: pdaVal,
      attributes: {
        ...(rd.attributes ?? {}),
        defesa: {
          ...(rd.attributes?.defesa ?? {}),
          pda: pdaVal,
        },
      },
    };
  };

  let preBonusRollData = hasAnyTreinoOp ? withTreinoRollData(basePreBonusRollData, treinoReplay.value) : basePreBonusRollData;
  let preFinalRollData = hasAnyTreinoOp ? withTreinoRollData(basePreFinalRollData, treinoReplay.value) : basePreFinalRollData;
  if (hasAnySizeOp) {
    preBonusRollData = { ...preBonusRollData, tamanho: initialSizeMod };
    preFinalRollData = { ...preFinalRollData, tamanho: initialSizeMod };
  }
  // T20 evaluates global skill pools before equipment PDA is applied, and atr.*/skill.bonus[] after equipment PDA
  preBonusRollData = withPdaRollData(preBonusRollData, preEquipPda);
  preFinalRollData = withPdaRollData(preFinalRollData, postEquipPda);

  // Unified source + initial-phase reconstruction for global modificadores.pericias.* pools
  // (shared across receipt rendering and O(1) additive counterfactuals; immune to final overrides/subtractions)
  const globalMods = actor?.system?.modificadores?.pericias ?? {};
  const srcGlobalMods = sourceSystem?.modificadores?.pericias ?? {};
  const buildGlobalPoolSummary = (poolKey, srcArr, finalArr, evalRd) => {
    const allOps = opsByKey.get(poolKey) ?? [];
    const initOps = allOps.filter((o) => o.ch.phase !== "final");
    const hasFinalOps = allOps.some((o) => o.ch.phase === "final");
    const hasNonAddInitOp = initOps.some((o) => o.ch.mode !== "add");
    const rawItems = replaySkillBonusArray(srcArr, initOps, probeRollData, finalArr, hasFinalOps);
    let sum = 0;
    let permSum = 0;
    let permCount = 0;
    let uncertain = false;
    const tempEffectDelta = new Map();
    const tempEffectCount = new Map();
    const items = [];
    for (const it of rawItems) {
      const rd = it.op ? withEffectReplacementData(evalRd, it.op.ef) : evalRd;
      const ev = evaluateDeterministicFormula(it.term, rd, { missingAsZero: true });
      const val = ev.deterministic ? zeroNoise(ev.value) : null;
      if (ev.deterministic) {
        sum += val;
        if (!it.op?.isTemp) permSum += val;
      } else {
        uncertain = true;
      }
      if (!it.op?.isTemp) {
        permCount++;
      } else {
        tempEffectCount.set(it.op.ef, (tempEffectCount.get(it.op.ef) ?? 0) + 1);
        if (ev.deterministic) {
          tempEffectDelta.set(it.op.ef, zeroNoise((tempEffectDelta.get(it.op.ef) ?? 0) + val));
        }
      }
      items.push({ term: it.term, op: it.op, deterministic: ev.deterministic, value: val });
    }
    let hasFormulaRef = false;
    let refsTamanho = false;
    let refsPda = false;
    const referencedAliases = new Set();
    const referencedPaths = new Set();
    const scanStr = (s, recordEvalPaths = false) => {
      if (typeof s !== "string" || !s.includes("@")) return;
      if (recordEvalPaths) hasFormulaRef = true;
      if (!refsTamanho && /@(?:\{tamanho\}|tamanho\b)/i.test(s)) refsTamanho = true;
      if (!refsPda && /@(?:\{(?:pda|attributes\.defesa\.pda)\}|(?:pda|attributes\.defesa\.pda)\b)/i.test(s)) refsPda = true;
      for (const m of s.matchAll(FOUNDRY_DATA_REF_RX)) {
        const ref = m[1] ?? m[2];
        if (!ref) continue;
        if (recordEvalPaths) referencedPaths.add(ref);
        const low = ref.toLowerCase();
        if (low === "pericia" || low === "resistencia" || low === "semataque" || low === "ataque") {
          referencedAliases.add(low);
        }
      }
    };
    if (Array.isArray(srcArr)) for (const t of srcArr) scanStr(t, false);
    for (const op of initOps) scanStr(op.ch.value, false);
    // Only post-replay evaluated terms determine whether rollData changes can affect pool evaluation
    for (const it of rawItems) scanStr(it.term, true);
    const srcLen = Array.isArray(srcArr) ? srcArr.length : 0;
    const hasResidualFinalItems = rawItems.some((it, idx) => !it.op && idx >= srcLen);
    return {
      key: poolKey,
      srcArr,
      finalArr,
      initOps,
      hasFinalOps,
      hasNonAddInitOp,
      hasResidualFinalItems,
      evalRd,
      items,
      sum: zeroNoise(sum),
      count: items.length,
      permSum: zeroNoise(permSum),
      permCount,
      uncertain,
      tempEffectDelta,
      tempEffectCount,
      hasFormulaRef,
      refsTamanho,
      refsPda,
      referencedAliases,
      referencedPaths,
      refsGlobalAlias: referencedAliases.size > 0,
    };
  };

  // Evaluate global skill pools sequentially in native T20 1.6.7 order:
  // geral (@pericia) -> semataque (@semataque) -> ataque (@ataque) -> resistencia (@resistencia)
  // Unpublished aliases default to 0 (Foundry Roll.replaceFormulaData semantics) so arithmetic like "@ataque + 2" resolves to 2.
  const stripUnpublishedAliases = (rd) => {
    if (!rd || (rd.pericia === 0 && rd.semataque === 0 && rd.ataque === 0 && rd.resistencia === 0)) {
      return rd;
    }
    return { ...rd, pericia: 0, semataque: 0, ataque: 0, resistencia: 0 };
  };
  const withAlias = (rd, alias, val) => (rd?.[alias] === val ? rd : { ...rd, [alias]: val });
  const rdBeforeGeral = stripUnpublishedAliases(preBonusRollData);
  const geralPool = buildGlobalPoolSummary("system.modificadores.pericias.geral", srcGlobalMods.geral, globalMods.geral, rdBeforeGeral);
  const rdAfterGeral = withAlias(rdBeforeGeral, "pericia", geralPool.sum);
  const semataquePool = buildGlobalPoolSummary("system.modificadores.pericias.semataque", srcGlobalMods.semataque, globalMods.semataque, rdAfterGeral);
  const rdAfterSem = withAlias(rdAfterGeral, "semataque", semataquePool.sum);
  const ataquePool = buildGlobalPoolSummary("system.modificadores.pericias.ataque", srcGlobalMods.ataque, globalMods.ataque, rdAfterSem);
  const rdAfterAtk = withAlias(rdAfterSem, "ataque", ataquePool.sum);
  const resistenciaPool = buildGlobalPoolSummary("system.modificadores.pericias.resistencia", srcGlobalMods.resistencia, globalMods.resistencia, rdAfterAtk);

  // Always install phase-correct global aliases onto effectivePreFinalRollData before atr.* pools and skill.bonus[]
  // (preserves preFinalRollData identity when all four alias values already match)
  const aliasesDifferFromPreFinal =
    preFinalRollData?.pericia !== geralPool.sum
    || preFinalRollData?.semataque !== semataquePool.sum
    || preFinalRollData?.ataque !== ataquePool.sum
    || preFinalRollData?.resistencia !== resistenciaPool.sum;
  const effectivePreFinalRollData = aliasesDifferFromPreFinal
    ? {
      ...preFinalRollData,
      pericia: geralPool.sum,
      semataque: semataquePool.sum,
      ataque: ataquePool.sum,
      resistencia: resistenciaPool.sum,
    }
    : preFinalRollData;

  // Final-phase AEs run after prepareDerivedData, where Foundry calls getRollData() again with post-equipment PDA
  // and post-bonus ability scalars. Re-evaluate global aliases against preFinalRollData only when pools contain @-refs.
  const evalPoolSumWithRd = (pool, rd) => {
    if (!pool.hasFormulaRef) return pool.sum;
    let s = 0;
    for (const it of pool.items) {
      const itemRd = it.op ? withEffectReplacementData(rd, it.op.ef) : rd;
      const ev = evaluateDeterministicFormula(it.term, itemRd, { missingAsZero: true });
      if (ev.deterministic) s += zeroNoise(ev.value);
    }
    return zeroNoise(s);
  };
  let finalPhaseRollData = (castAttrKey && preFinalScalars[castAttrKey] !== effectivePreFinalRollData?.atributoChave)
    ? { ...effectivePreFinalRollData, atributoChave: preFinalScalars[castAttrKey] }
    : effectivePreFinalRollData;
  if (geralPool.hasFormulaRef || semataquePool.hasFormulaRef || ataquePool.hasFormulaRef || resistenciaPool.hasFormulaRef) {
    const fRd0 = stripUnpublishedAliases(finalPhaseRollData);
    const fGeral = evalPoolSumWithRd(geralPool, fRd0);
    const fRd1 = withAlias(fRd0, "pericia", fGeral);
    const fSem = evalPoolSumWithRd(semataquePool, fRd1);
    const fRd2 = withAlias(fRd1, "semataque", fSem);
    const fAtk = evalPoolSumWithRd(ataquePool, fRd2);
    const fRd3 = withAlias(fRd2, "ataque", fAtk);
    const fRes = evalPoolSumWithRd(resistenciaPool, fRd3);
    if (
      finalPhaseRollData?.pericia !== fGeral
      || finalPhaseRollData?.semataque !== fSem
      || finalPhaseRollData?.ataque !== fAtk
      || finalPhaseRollData?.resistencia !== fRes
    ) {
      finalPhaseRollData = {
        ...finalPhaseRollData,
        pericia: fGeral,
        semataque: fSem,
        ataque: fAtk,
        resistencia: fRes,
      };
    }
  }

  const preFinalGlobalPools = {
    geral: geralPool,
    resistencia: resistenciaPool,
    semataque: semataquePool,
    ataque: ataquePool,
    atr: Object.fromEntries(
      ABILITY_KEYS.map((ak) => [
        ak,
        buildGlobalPoolSummary(`system.modificadores.pericias.atr.${ak}`, srcGlobalMods.atr?.[ak], globalMods.atr?.[ak], effectivePreFinalRollData),
      ]),
    ),
  };

  // Pre-evaluate wildcard system.pericias.*.bonus once per render (avoids quadratic work across 35+ skills)
  const wildcardBonusInitOps = (opsByKey.get("system.pericias.*.bonus") ?? []).filter((o) => o.ch.phase !== "final");
  const wildcardBonusAllAdd = wildcardBonusInitOps.every((o) => o.ch.mode === "add");
  const wildcardBonusEvaluated = wildcardBonusAllAdd
    ? replaySkillBonusArray([], wildcardBonusInitOps, probeRollData, null, true).map((it) => {
      const rd = it.op ? withEffectReplacementData(effectivePreFinalRollData, it.op.ef) : effectivePreFinalRollData;
      const ev = evaluateDeterministicFormula(it.term, rd, { missingAsZero: true });
      return { term: it.term, op: it.op, deterministic: ev.deterministic, value: ev.deterministic ? zeroNoise(ev.value) : null };
    })
    : null;

  // Pre-evaluate additive wildcard system.pericias.*.condi once per render (O(1) LOO across 35+ skills)
  const wildcardCondiInitOps = (opsByKey.get("system.pericias.*.condi") ?? []).filter((o) => o.ch.phase !== "final");
  const wildcardCondiAllAdditive = wildcardCondiInitOps.length > 0
    && wildcardCondiInitOps.every((o) => o.ch.mode === "add" || o.ch.mode === "subtract");
  let wildcardCondiSummary = null;
  if (wildcardCondiAllAdditive) {
    const replay = replayNumericSkillField(0, wildcardCondiInitOps, probeRollData, localize);
    const tempDelta = new Map();
    let permSum = 0;
    for (const rec of replay.records) {
      if (typeof rec.delta !== "number" || rec.delta === 0) continue;
      if (rec.isTemp && rec.ef) {
        tempDelta.set(rec.ef, zeroNoise((tempDelta.get(rec.ef) ?? 0) + rec.delta));
      } else if (!rec.isTemp) {
        permSum = zeroNoise(permSum + rec.delta);
      }
    }
    wildcardCondiSummary = { replay, permSum, tempDelta };
  }

  const skillSim = {
    abilitySim,
    rollData,
    castAttrKey,
    preBonusScalars,
    preFinalScalars,
    probeRollData,
    preBonusRollData,
    preFinalRollData: effectivePreFinalRollData,
    finalPhaseRollData,
    hasAnyTreinoOp,
    hasAnySizeOp,
    aliasesDifferFromPreFinal,
    stripUnpublishedAliases,
    withPdaRollData,
    preEquipPda,
    postEquipPda,
    withTreinoRollData,
    opsByKey,
    armorItem,
    shieldItem,
    accessoryItems,
    pdaSource,
    pdaInitialOps,
    pdaReplay,
    pdaItemsPenalty,
    pdaContributions,
    pdaContributionsSum,
    pdaNotStacking,
    suppressedPdaAccessoryIds,
    applied,
    treinoBase,
    treinoInitOps,
    treinoReplay,
    treinoPermReplay,
    sizeSourceKey,
    sizeKeyToMod,
    initialSizeMod,
    sizeInitOps,
    sizeReplay,
    wildcardBonusEvaluated,
    wildcardCondiSummary,
    preFinalGlobalPools,
    breakdowns: new Map(),
  };
  if (cache && typeof cache === "object") cache.skillSim = skillSim;
  return skillSim;
}

function createSkillDescriptor(skillKey) {
  return Object.freeze({
    key: `skill:${skillKey}`,
    scope: "actor",
    polarity: "higher-is-better",
    collect(ctx) {
      const { actor, rollData, sourceSystem, localize } = ctx;
      const system = actor?.system ?? {};
      const skill = system.pericias?.[skillKey];
      if (!skill || skillKey === "ofic") return null;

      const skillSim = getSkillSimCache(ctx);
      if (skillSim.breakdowns.has(skillKey)) {
        return skillSim.breakdowns.get(skillKey);
      }

      const sourceSkill = sourceSystem?.pericias?.[skillKey] ?? {};
      const { opsByKey, probeRollData, preBonusRollData, preFinalRollData, preFinalGlobalPools } = skillSim;
      const cfgLabel = globalThis.CONFIG?.T20?.pericias?.[skillKey]?.label;
      const label = skill.label || (cfgLabel ? localize(cfgLabel) : skillKey.toUpperCase());

      // Pre-final structural fields (T20 1.6.7 prepareSkill reads source + initial-phase AEs; final-phase mutations do not affect skill.value)
      const attrAllOps = opsByKey.get(`system.pericias.${skillKey}.atributo`) ?? [];
      const attrInitOps = attrAllOps.filter((o) => o.ch.phase !== "final");
      const sourceAttrKey = sourceSkill.atributo ?? skill.atributo ?? "for";
      const rawAttrKey = attrAllOps.length > 0
        ? replayStringField(sourceAttrKey, attrInitOps, probeRollData).value
        : (skill.atributo ?? "for");
      const attrKey = ABILITY_SET.has(rawAttrKey) ? rawAttrKey : "for";
      const attrAbbr = ABILITY_LABELS[attrKey]?.abbr ?? attrKey.toUpperCase();

      const treinadoAllOps = opsByKey.get(`system.pericias.${skillKey}.treinado`) ?? [];
      const treinadoInitOps = treinadoAllOps.filter((o) => o.ch.phase !== "final");
      const sourceTrained = Boolean(sourceSkill.treinado);
      const trained = treinadoAllOps.length > 0
        ? replayBooleanField(sourceTrained, treinadoInitOps, probeRollData).value
        : Boolean(skill.treinado);

      const pdaToggleAllOps = opsByKey.get(`system.pericias.${skillKey}.pda`) ?? [];
      const pdaToggleInitOps = pdaToggleAllOps.filter((o) => o.ch.phase !== "final");
      const sourceUsesPda = Boolean(sourceSkill.pda);
      const usesPda = pdaToggleAllOps.length > 0
        ? replayBooleanField(sourceUsesPda, pdaToggleInitOps, probeRollData).value
        : Boolean(skill.pda);

      const sizeToggleAllOps = opsByKey.get(`system.pericias.${skillKey}.size`) ?? [];
      const sizeToggleInitOps = sizeToggleAllOps.filter((o) => o.ch.phase !== "final");
      const sourceUsesSize = Boolean(sourceSkill.size);
      const usesSize = sizeToggleAllOps.length > 0
        ? replayBooleanField(sourceUsesSize, sizeToggleInitOps, probeRollData).value
        : Boolean(skill.size);

      const total = toFiniteNumber(skill.value, 0);
      const nivel = toFiniteNumber(system.attributes?.nivel?.value, 0);
      const halfLevel = Number.isFinite(Number(rollData?.meionivel))
        ? Math.trunc(Number(rollData.meionivel))
        : Math.floor(nivel / 2);
      const { treinoBase, treinoInitOps, treinoReplay } = skillSim;
      const trainingVal = trained ? treinoReplay.value : 0;

      const sizeKeyForMod = skillSim.sizeKeyToMod;
      const sizeDerivedVal = skillSim.initialSizeMod;
      const sizeSourceVal = skillSim.hasAnySizeOp ? sizeKeyForMod(skillSim.sizeSourceKey) : sizeDerivedVal;
      const sizeVal = usesSize ? sizeDerivedVal : 0;

      // Indirect pre-final ability value & surviving pre-final temporary effects from abilitySim
      const attrSim = skillSim.abilitySim.full[attrKey];
      const baseAttrSim = skillSim.abilitySim.withoutTemp?.[attrKey];
      const skillAttrVal = attrSim
        ? attrSim.preFinalVal
        : toFiniteNumber(system.atributos?.[attrKey]?.value, 0);

      // Exact Tormenta20 1.6.7 prepareSkill global routing:
      // if (resistencias.includes(id) && resistencia.length) -> resistencia
      // else if (!["luta","pont"].includes(id) && semataque.length) -> semataque
      // else if (["luta","pont"].includes(id) && ataque.length) -> ataque
      const isSave = SAVE_SKILL_SET.has(skillKey);
      const isAttack = ATTACK_SKILL_SET.has(skillKey);
      let activeCategoryPoolKey = null;
      if (isSave && preFinalGlobalPools.resistencia.count > 0) {
        activeCategoryPoolKey = "system.modificadores.pericias.resistencia";
      } else if (!isAttack && preFinalGlobalPools.semataque.count > 0) {
        activeCategoryPoolKey = "system.modificadores.pericias.semataque";
      } else if (isAttack && preFinalGlobalPools.ataque.count > 0) {
        activeCategoryPoolKey = "system.modificadores.pericias.ataque";
      }

      const globalAtrKey = `system.modificadores.pericias.atr.${attrKey}`;

      const permanentEntries = [];
      const effectEntries = [];
      const notes = [];
      const preFinalTempDeltas = [];
      let indeterminateTemp = Boolean(attrSim?.preFinalUncertain);
      let hasNonDeterministicTerm = false;

      // 1. Base: Half Level
      permanentEntries.push({
        label: localize("PARAGON.Breakdown.HalfLevel"),
        valueText: formatSigned(halfLevel),
        numeric: halfLevel,
        kind: "additive",
      });

      // 2. Key Ability (+ surviving pre-final AE details, cross-ability upstream temp deps & individual temp deltas)
      const attrDetails = [];
      let directAttrTempSum = 0;
      if (attrSim?.preFinalRecords?.length) {
        for (const rec of attrSim.preFinalRecords) {
          const isOverrideKind = rec.kind === "override-value" || rec.kind === "override";
          if (rec.uncertain) {
            if (rec.valueText) attrDetails.push(`${rec.label} (${rec.valueText})`);
            if (rec.isTemporary) indeterminateTemp = true;
          } else if (isOverrideKind) {
            attrDetails.push(`${rec.label} (${rec.valueText})`);
            if (rec.isTemporary && typeof rec.delta === "number" && rec.delta !== 0) {
              preFinalTempDeltas.push(rec.delta);
              directAttrTempSum += rec.delta;
            }
          } else if (typeof rec.delta === "number" && rec.delta !== 0) {
            attrDetails.push(`${rec.label} ${formatSigned(rec.delta)}`);
            if (rec.isTemporary) {
              preFinalTempDeltas.push(rec.delta);
              directAttrTempSum += rec.delta;
            }
          } else if (rec.valueText) {
            attrDetails.push(`${rec.label} (${rec.valueText})`);
            if (rec.isTemporary && rec.delta === undefined) indeterminateTemp = true;
          }
        }
      }
      if (attrSim?.preFinalUpstreamTempLabels?.length) {
        const uniqLabels = [...new Set(attrSim.preFinalUpstreamTempLabels)];
        for (const lbl of uniqLabels) {
          if (!attrDetails.some((d) => d.startsWith(lbl))) attrDetails.push(lbl);
        }
        if (baseAttrSim && !baseAttrSim.preFinalUncertain) {
          const totalAttrTempDelta = zeroNoise(attrSim.preFinalVal - baseAttrSim.preFinalVal);
          const upstreamDelta = zeroNoise(totalAttrTempDelta - directAttrTempSum);
          if (upstreamDelta !== 0) preFinalTempDeltas.push(upstreamDelta);
        } else {
          indeterminateTemp = true;
        }
      }
      permanentEntries.push({
        label: `${localize("PARAGON.Breakdown.Ability")} (${attrAbbr})`,
        detail: attrDetails.length ? attrDetails.join(", ") : undefined,
        valueText: formatSigned(skillAttrVal),
        numeric: skillAttrVal,
        kind: "additive",
      });

      // 3. Training (Foundry BooleanField replay for .treinado + initial-phase attributes.treino replay)
      const fullTrain = treinadoInitOps.length > 0
        ? replayBooleanField(sourceTrained, treinadoInitOps, probeRollData)
        : { value: trained, lastToggleOp: null };
      const permTrain = treinadoInitOps.length > 0
        ? replayBooleanField(sourceTrained, treinadoInitOps.filter((o) => !o.isTemp), probeRollData)
        : { value: trained, lastToggleOp: null };
      const effectiveTrained = treinadoInitOps.length > 0 ? fullTrain.value : trained;

      if (effectiveTrained) {
        if (treinoReplay.uncertain) hasNonDeterministicTerm = true;
        if (!permTrain.value && fullTrain.lastToggleOp) {
          // Granted solely by a temporary effect
          effectEntries.push({
            label: fullTrain.lastToggleOp.efName,
            detail: localize("PARAGON.Breakdown.Training"),
            valueText: formatSigned(trainingVal),
            numeric: trainingVal,
            kind: "additive",
            isTemporary: fullTrain.lastToggleOp.isTemp,
            isCondition: fullTrain.lastToggleOp.isCond,
          });
          if (fullTrain.lastToggleOp.isTemp && trainingVal !== 0) preFinalTempDeltas.push(trainingVal);
        } else if (!sourceTrained && permTrain.value && permTrain.lastToggleOp) {
          // Granted by a permanent effect (ignore any redundant temporary no-op)
          effectEntries.push({
            label: permTrain.lastToggleOp.efName,
            detail: localize("PARAGON.Breakdown.Training"),
            valueText: formatSigned(treinoReplay.hadOverride ? 0 : treinoBase),
            numeric: treinoReplay.hadOverride ? null : treinoBase,
            kind: "additive",
            superseded: treinoReplay.hadOverride,
            isTemporary: false,
            isCondition: permTrain.lastToggleOp.isCond,
          });
          for (const rec of treinoReplay.records) {
            effectEntries.push({ ...rec.entry });
            if (!rec.superseded && rec.indeterminate) indeterminateTemp = true;
          }
        } else {
          permanentEntries.push({
            label: localize("PARAGON.Breakdown.Training"),
            detail: treinoReplay.hadOverride ? localize("PARAGON.Breakdown.Superseded") : undefined,
            valueText: formatSigned(treinoBase),
            numeric: treinoReplay.hadOverride ? null : treinoBase,
            kind: "additive",
            superseded: treinoReplay.hadOverride,
          });
          for (const rec of treinoReplay.records) {
            effectEntries.push({ ...rec.entry });
            if (!rec.superseded) {
              if (rec.indeterminate) indeterminateTemp = true;
              else if (rec.isTemp && rec.delta !== 0) preFinalTempDeltas.push(rec.delta);
            }
          }
        }
      } else if (permTrain.value && !fullTrain.value && fullTrain.lastToggleOp?.isTemp && skillSim.treinoPermReplay.value !== 0) {
        // Temporary effect removed training from a trained skill -> show base +training and temp -training (net 0, debuffed)
        const lostTraining = skillSim.treinoPermReplay.value;
        permanentEntries.push({
          label: localize("PARAGON.Breakdown.Training"),
          valueText: formatSigned(lostTraining),
          numeric: lostTraining,
          kind: "additive",
        });
        effectEntries.push({
          label: fullTrain.lastToggleOp.efName,
          detail: localize("PARAGON.Breakdown.Training"),
          valueText: formatSigned(-lostTraining),
          numeric: -lostTraining,
          kind: "additive",
          isTemporary: true,
          isCondition: fullTrain.lastToggleOp.isCond,
        });
        preFinalTempDeltas.push(-lostTraining);
      }

      // 4. Size modifier (e.g. Furtividade; replays initial-phase system.tracos.tamanho from source)
      if (usesSize) {
        if (sizeSourceVal !== 0) {
          permanentEntries.push({
            label: localize("PARAGON.Breakdown.Size"),
            valueText: formatSigned(sizeSourceVal),
            numeric: sizeSourceVal,
            kind: "additive",
          });
        }
        const sizeDelta = zeroNoise(sizeDerivedVal - sizeSourceVal);
        if (sizeDelta !== 0 && skillSim.sizeReplay.lastOp) {
          effectEntries.push({
            label: skillSim.sizeReplay.lastOp.efName,
            detail: localize("PARAGON.Breakdown.Size"),
            valueText: formatSigned(sizeDelta),
            numeric: sizeDelta,
            kind: "additive",
            isTemporary: skillSim.sizeReplay.lastOp.isTemp,
            isCondition: skillSim.sizeReplay.lastOp.isCond,
          });
          if (skillSim.sizeReplay.lastOp.isTemp) preFinalTempDeltas.push(sizeDelta);
        }
      }

      // 5. Armor Penalty (@pda) from equipped armor/shield/accessories + PenaltyField AE replay
      if (usesPda) {
        const { armorItem, shieldItem, accessoryItems, pdaSource, pdaReplay } = skillSim;
        if (pdaSource !== 0 && !pdaReplay.hadOverride) {
          const castSource = -Math.abs(pdaSource);
          permanentEntries.push({
            label: localize("PARAGON.Breakdown.ArmorPenaltyBase"),
            valueText: formatSigned(castSource),
            numeric: castSource,
            kind: "additive",
          });
        }
        if (armorItem) {
          const pen = toFiniteNumber(armorItem.system?.armadura?.penalidade, 0);
          if (pen !== 0) {
            permanentEntries.push({
              label: armorItem.name || localize("PARAGON.PaperDoll.Armor"),
              detail: localize("PARAGON.Breakdown.ArmorPenalty"),
              valueText: formatSigned(pen),
              numeric: pen,
              kind: "additive",
            });
          }
        }
        if (shieldItem) {
          const pen = toFiniteNumber(shieldItem.system?.armadura?.penalidade, 0);
          if (pen !== 0) {
            permanentEntries.push({
              label: shieldItem.name || localize("PARAGON.PaperDoll.OffHand"),
              detail: localize("PARAGON.Breakdown.ArmorPenalty"),
              valueText: formatSigned(pen),
              numeric: pen,
              kind: "additive",
            });
          }
        }
        for (const acc of accessoryItems) {
          if (acc.id && skillSim.suppressedPdaAccessoryIds?.has(acc.id)) continue;
          const pen = toFiniteNumber(acc.system?.armadura?.penalidade, 0);
          if (pen !== 0) {
            permanentEntries.push({
              label: acc.name || localize("PARAGON.Breakdown.Accessory"),
              detail: localize("PARAGON.Breakdown.ArmorPenalty"),
              valueText: formatSigned(pen),
              numeric: pen,
              kind: "additive",
            });
          }
        }
        for (const rec of pdaReplay.records) {
          effectEntries.push({ ...rec.entry });
          if (!rec.superseded) {
            if (rec.indeterminate) indeterminateTemp = true;
            else if (rec.isTemp && rec.delta !== 0) preFinalTempDeltas.push(rec.delta);
          }
        }
        for (const contrib of skillSim.pdaContributions ?? []) {
          const val = Number(contrib.value);
          effectEntries.push({
            label: contrib.target === "actor-pda"
              ? localize("PARAGON.Breakdown.ArmorPenaltyReduction")
              : (contrib.label || localize("PARAGON.Breakdown.ArmorPenaltyReduction")),
            detail: contrib.target === "actor-pda" ? undefined : localize("PARAGON.Breakdown.ArmorPenaltyReduction"),
            valueText: formatSigned(val),
            numeric: val,
            kind: "additive",
            isTemporary: false,
            isCondition: false,
          });
        }
        for (const sup of skillSim.pdaNotStacking ?? []) {
          effectEntries.push({
            label: sup.label || localize("PARAGON.Breakdown.EffectFallback"),
            detail: localize("PARAGON.Breakdown.NotStacking"),
            valueText: formatSuppressedValue(sup.value),
            numeric: null,
            kind: "note",
            superseded: true,
            isTemporary: false,
            isCondition: false,
          });
        }
        if (pdaReplay.uncertain) hasNonDeterministicTerm = true;
      }

      // 6. Manual "Outros" + initial-phase AEs on outros (priority replay against probeRollData)
      const outrosOps = (opsByKey.get(`system.pericias.${skillKey}.outros`) ?? []).filter((o) => o.ch.phase !== "final");
      const outrosSource = toFiniteNumber(sourceSkill.outros, toFiniteNumber(skill.outros, 0));
      const outrosReplay = replayNumericSkillField(outrosSource, outrosOps, probeRollData, localize);
      if (outrosSource !== 0) {
        permanentEntries.push({
          label: localize("PARAGON.Breakdown.ManualOther"),
          detail: outrosReplay.hadOverride ? localize("PARAGON.Breakdown.Superseded") : undefined,
          valueText: formatSigned(outrosSource),
          numeric: outrosReplay.hadOverride ? null : outrosSource,
          kind: "additive",
          superseded: outrosReplay.hadOverride,
        });
      }
      for (const rec of outrosReplay.records) {
        effectEntries.push(rec.entry);
        if (!rec.superseded) {
          if (rec.indeterminate) indeterminateTemp = true;
          else if (rec.isTemp && rec.delta !== 0) preFinalTempDeltas.push(rec.delta);
        }
      }
      if (outrosReplay.uncertain) hasNonDeterministicTerm = true;

      // 7. Initial-phase AEs on atributo (informational note; deterministic swaps are simulated in counterfactuals)
      for (const op of attrInitOps) {
        effectEntries.push({
          label: op.efName,
          detail: localize("PARAGON.Breakdown.ChangesSkillAbility"),
          valueText: String(op.ch.value ?? "").toUpperCase() || "—",
          numeric: null,
          kind: "note",
          isTemporary: op.isTemp,
          isCondition: op.isCond,
        });
      }

      // 8. skill.bonus[] pool (reconstructed from _source + initial-phase AEs with probeRollData substitution;
      //    evaluated with preFinalRollData as prepareSkill does; reuses pre-evaluated wildcard pool when additive)
      const skillDirectBonusOps = opsByKey.get(`system.pericias.${skillKey}.bonus`) ?? [];
      const wildcardBonusOps = opsByKey.get("system.pericias.*.bonus") ?? [];
      const directBonusOps = [...skillDirectBonusOps, ...wildcardBonusOps];
      const directBonusInitOps = directBonusOps.filter((o) => o.ch.phase !== "final");
      const hasDirectBonusFinalOps = directBonusOps.some((o) => o.ch.phase === "final");
      const hasNonAddDirectBonus = directBonusInitOps.some((o) => o.ch.mode !== "add");

      const directBonusTempDelta = new Map();
      let directBonusSum = 0;
      let directBonusPermSum = 0;
      let directBonusUncertain = false;

      let evaluatedDirectBonusItems;
      if (
        !hasNonAddDirectBonus
        && wildcardBonusOps.length > 0
        && skillSim.wildcardBonusEvaluated
        && skillDirectBonusOps.length === 0
        && !hasDirectBonusFinalOps
        && (!Array.isArray(sourceSkill.bonus) || sourceSkill.bonus.length === 0)
        && (!Array.isArray(skill.bonus) || skill.bonus.length <= skillSim.wildcardBonusEvaluated.length)
      ) {
        // O(1) fast path: pure wildcard additive bonus pool already evaluated once in getSkillSimCache
        evaluatedDirectBonusItems = skillSim.wildcardBonusEvaluated;
      } else {
        const preFinalSkillBonusItems = replaySkillBonusArray(
          sourceSkill.bonus,
          directBonusInitOps,
          probeRollData,
          skill.bonus,
          hasDirectBonusFinalOps,
        );
        evaluatedDirectBonusItems = preFinalSkillBonusItems.map((item) => {
          const rd = item.op ? withEffectReplacementData(preFinalRollData, item.op.ef) : preFinalRollData;
          const ev = evaluateDeterministicFormula(item.term, rd, { missingAsZero: true });
          return { term: item.term, op: item.op, deterministic: ev.deterministic, value: ev.deterministic ? zeroNoise(ev.value) : null };
        });
      }

      for (const item of evaluatedDirectBonusItems) {
        if (item.deterministic) {
          const num = item.value;
          directBonusSum += num;
          if (!item.op?.isTemp) directBonusPermSum += num;
          else directBonusTempDelta.set(item.op.ef, zeroNoise((directBonusTempDelta.get(item.op.ef) ?? 0) + num));
          if (num !== 0) {
            effectEntries.push({
              label: item.op ? item.op.efName : localize("PARAGON.Breakdown.SkillBonusEntry"),
              valueText: formatSigned(num),
              numeric: num,
              kind: "additive",
              isTemporary: Boolean(item.op?.isTemp),
              isCondition: Boolean(item.op?.isCond),
            });
            if (item.op?.isTemp) preFinalTempDeltas.push(num);
          }
        } else {
          directBonusUncertain = true;
          hasNonDeterministicTerm = true;
          effectEntries.push({
            label: item.op ? item.op.efName : localize("PARAGON.Breakdown.SkillBonusEntry"),
            detail: localize("PARAGON.Breakdown.NonDeterministic"),
            valueText: item.term || "—",
            numeric: null,
            kind: "note",
            isTemporary: Boolean(item.op?.isTemp),
            isCondition: Boolean(item.op?.isCond),
          });
          if (item.op?.isTemp) indeterminateTemp = true;
        }
      }
      directBonusSum = zeroNoise(directBonusSum);
      directBonusPermSum = zeroNoise(directBonusPermSum);

      // 9. Global modificadores.pericias.* pools (unified source + initial-phase reconstruction from getSkillSimCache)
      const globalPoolSpecs = [
        {
          pool: preFinalGlobalPools.geral,
          detail: localize("PARAGON.Breakdown.GlobalSkillBonus"),
        },
        ...(activeCategoryPoolKey
          ? [{
            pool: preFinalGlobalPools[activeCategoryPoolKey.split(".").pop()],
            detail: activeCategoryPoolKey.endsWith(".resistencia")
              ? localize("PARAGON.Breakdown.GlobalSaveBonus")
              : activeCategoryPoolKey.endsWith(".ataque")
                ? localize("PARAGON.Breakdown.GlobalAttackSkillBonus")
                : localize("PARAGON.Breakdown.GlobalNonAttackSkillBonus"),
          }]
          : []),
        {
          pool: preFinalGlobalPools.atr[attrKey],
          detail: localize("PARAGON.Breakdown.GlobalAbilitySkillBonus").replace("{ability}", attrAbbr),
        },
      ];

      for (const spec of globalPoolSpecs) {
        if (!spec.pool) continue;
        for (const item of spec.pool.items) {
          if (item.deterministic) {
            if (item.value !== 0) {
              effectEntries.push({
                label: item.op ? item.op.efName : spec.detail,
                detail: item.op ? spec.detail : undefined,
                valueText: formatSigned(item.value),
                numeric: item.value,
                kind: "additive",
                isTemporary: Boolean(item.op?.isTemp),
                isCondition: Boolean(item.op?.isCond),
              });
              if (item.op?.isTemp) preFinalTempDeltas.push(item.value);
            }
          } else {
            hasNonDeterministicTerm = true;
            effectEntries.push({
              label: item.op ? item.op.efName : spec.detail,
              detail: item.op
                ? `${spec.detail} · ${localize("PARAGON.Breakdown.NonDeterministic")}`
                : localize("PARAGON.Breakdown.NonDeterministic"),
              valueText: item.term || "—",
              numeric: null,
              kind: "note",
              isTemporary: Boolean(item.op?.isTemp),
              isCondition: Boolean(item.op?.isCond),
            });
            if (item.op?.isTemp) indeterminateTemp = true;
          }
        }
      }

      // 10. Initial-phase condi (direct + wildcard system.pericias.*.condi) via priority replay (with O(1) additive cache)
      const directCondiOps = opsByKey.get(`system.pericias.${skillKey}.condi`) ?? [];
      const wildcardCondiOps = opsByKey.get("system.pericias.*.condi") ?? [];
      const allCondiOps = directCondiOps.length === 0
        ? wildcardCondiOps
        : (wildcardCondiOps.length === 0 ? directCondiOps : [...directCondiOps, ...wildcardCondiOps]);
      const condiInitOps = allCondiOps.filter((o) => o.ch.phase !== "final");
      const finalCondiOps = allCondiOps.filter((o) => o.ch.phase === "final");
      const condiSource = toFiniteNumber(sourceSkill.condi, 0);
      const hasNonAddCondi = condiInitOps.some((o) => o.ch.mode !== "add" && o.ch.mode !== "subtract");
      const canUseWildcardCondiCache =
        directCondiOps.length === 0 && condiSource === 0 && Boolean(skillSim.wildcardCondiSummary);
      const condiReplay = canUseWildcardCondiCache
        ? skillSim.wildcardCondiSummary.replay
        : replayNumericSkillField(condiSource, condiInitOps, probeRollData, localize);
      let finalCondiDelta = 0;
      let hasFinalNonAdditiveCondi = false;
      if (finalCondiOps.length > 0) {
        const condiPeerFields = collectFinalPeerFields(actor, skillKey, "condi", finalCondiOps, skillSim, localize, condiReplay.value, null);
        const finalCondiReplay = replayNumericSkillField(condiReplay.value, finalCondiOps, skillSim.finalPhaseRollData, localize, {
          selfRefSkillKey: skillKey,
          selfRefField: "condi",
          peerFields: condiPeerFields,
        });
        finalCondiDelta = zeroNoise(finalCondiReplay.value - condiReplay.value);
        hasFinalNonAdditiveCondi = finalCondiReplay.hadOverride
          || finalCondiReplay.uncertain
          || finalCondiOps.some((o) => o.ch.mode !== "add" && o.ch.mode !== "subtract");
      }
      let condiPermSum = condiSource;
      let condiTempDelta = null;
      if (canUseWildcardCondiCache) {
        condiPermSum = skillSim.wildcardCondiSummary.permSum;
        condiTempDelta = skillSim.wildcardCondiSummary.tempDelta;
      } else if (!hasNonAddCondi && condiInitOps.length > 0) {
        condiTempDelta = new Map();
        for (const rec of condiReplay.records) {
          if (typeof rec.delta !== "number" || rec.delta === 0) continue;
          if (rec.isTemp && rec.ef) {
            condiTempDelta.set(rec.ef, zeroNoise((condiTempDelta.get(rec.ef) ?? 0) + rec.delta));
          } else if (!rec.isTemp) {
            condiPermSum = zeroNoise(condiPermSum + rec.delta);
          }
        }
      }
      for (const rec of condiReplay.records) {
        effectEntries.push({ ...rec.entry });
        if (!rec.superseded) {
          if (rec.indeterminate) indeterminateTemp = true;
          else if (rec.isTemp && rec.delta !== 0) preFinalTempDeltas.push(rec.delta);
        }
      }
      if (condiReplay.uncertain) hasNonDeterministicTerm = true;

      // T20CP skill-level contributions (e.g. `non-proficiency` penalties with target: "skill-value")
      const applied = ctx.t20cp?.applied ?? null;
      const skillBonusKey = `system.pericias.${skillKey}.bonus`;
      const skillContributions = (applied?.contributions ?? [])
        .filter((c) => c?.path === skillBonusKey && Number.isFinite(Number(c?.value)) && Number(c.value) !== 0);
      let skillPreTruncContribSum = 0;
      let skillPostTruncContribSum = 0;
      const postTruncContribEntries = [];
      for (const contrib of skillContributions) {
        const val = Number(contrib.value);
        const entry = {
          label: contrib.label || localize("PARAGON.Breakdown.SkillBonusEntry"),
          valueText: formatSigned(val),
          numeric: val,
          kind: "additive",
          isTemporary: false,
          isCondition: false,
        };
        if (contrib.target === "skill-value") {
          skillPostTruncContribSum = zeroNoise(skillPostTruncContribSum + val);
          postTruncContribEntries.push(entry);
        } else {
          skillPreTruncContribSum = zeroNoise(skillPreTruncContribSum + val);
          effectEntries.push(entry);
        }
      }

      // Only attribute residual condi when neither initial override nor final non-additive change replaced the field
      if (!condiReplay.hadOverride && !hasFinalNonAdditiveCondi) {
        const condiTotal = zeroNoise(toFiniteNumber(skill.condi, 0) - finalCondiDelta);
        const residualCondi = zeroNoise(condiTotal - condiReplay.value);
        if (residualCondi !== 0) {
          const syntheticCondi = (applied?.changes ?? [])
            .filter((c) => c?.key === `system.pericias.${skillKey}.condi` && c?.syntheticBy === "condition-skill-lists");
          const matchingSynthetic = syntheticCondi.find((c) => Number(c.value) === condiTotal) ?? syntheticCondi[0];
          effectEntries.push({
            label: matchingSynthetic?.label || localize("PARAGON.Breakdown.TagCondition"),
            valueText: formatSigned(residualCondi),
            numeric: residualCondi,
            kind: "additive",
            isTemporary: true,
            isCondition: true,
          });
          preFinalTempDeltas.push(residualCondi);
        }
      }

      // Compute exact pre-final sum (preserving fractional contributions like +0.5 + +0.5 = +1 before T20 parseInt),
      // then add post-truncation `skill-value` contributions (e.g. T20CP `non-proficiency`) before final-phase ops.
      const preFinalExactSum = zeroNoise(
        [...permanentEntries, ...effectEntries]
          .filter((e) => e.kind === "additive" && typeof e.numeric === "number")
          .reduce((acc, e) => acc + e.numeric, 0),
      );
      for (const entry of postTruncContribEntries) effectEntries.push(entry);
      const preFinalTruncated = zeroNoise(Math.trunc(preFinalExactSum) + skillPostTruncContribSum);

      // 11. Final-phase AEs on system.pericias.<skillKey>.value (priority replay using finalPhaseRollData;
      //     selfRefSkillKey + peerFields replay referenced @pericias.<k>.<field> ops in shared Foundry priority order;
      //     SkillData.value is NumberField({ min: 0 }) in T20 1.6.7, clamping only when an op changes the value)
      const finalValueOps = (opsByKey.get(`system.pericias.${skillKey}.value`) ?? []).filter((o) => o.ch.phase === "final");
      const finalValuePeerFields = finalValueOps.length > 0
        ? collectFinalPeerFields(actor, skillKey, "value", finalValueOps, skillSim, localize, condiReplay.value, null)
        : null;
      const finalReplay = replayNumericSkillField(preFinalTruncated, finalValueOps, skillSim.finalPhaseRollData, localize, {
        min: 0,
        selfRefSkillKey: skillKey,
        selfRefField: "value",
        peerFields: finalValuePeerFields,
      });

      if (finalReplay.hadOverride) {
        // Pre-final rows are superseded by the final override on .value
        for (const e of permanentEntries) {
          e.superseded = true;
          e.numeric = null;
          e.detail = e.detail ? `${e.detail} · ${localize("PARAGON.Breakdown.Superseded")}` : localize("PARAGON.Breakdown.Superseded");
        }
        for (const e of effectEntries) {
          e.superseded = true;
          e.numeric = null;
          e.detail = localize("PARAGON.Breakdown.Superseded");
        }
        // Re-evaluate indeterminate solely from final-phase ops
        indeterminateTemp = false;
        hasNonDeterministicTerm = Boolean(finalReplay.uncertain);
      } else if (finalReplay.uncertain) {
        hasNonDeterministicTerm = true;
      }

      for (const rec of finalReplay.records) {
        effectEntries.push(rec.entry);
        if (!rec.superseded && rec.indeterminate) indeterminateTemp = true;
      }

      // If any unresolved/non-deterministic term (e.g. `1d4`) could shift parseInt(), stay conservatively neutral
      if (hasNonDeterministicTerm) {
        indeterminateTemp = true;
      }

      const groups = [
        {
          id: "permanent",
          label: usesPda ? localize("PARAGON.Breakdown.GroupPermanent") : localize("PARAGON.Breakdown.GroupBase"),
          entries: permanentEntries,
        },
      ];
      if (effectEntries.length) {
        groups.push({
          id: "effects",
          label: localize("PARAGON.Breakdown.GroupEffects"),
          entries: effectEntries,
        });
      }

      const attributedSum = finalValueOps.length > 0
        ? finalReplay.value
        : preFinalTruncated;

      const diff = zeroNoise(total - attributedSum);
      if (diff !== 0) {
        groups.push({
          id: "unattributed",
          label: localize("PARAGON.Breakdown.GroupUnattributed"),
          entries: [
            {
              label: localize("PARAGON.Breakdown.Unattributed"),
              valueText: formatSigned(diff),
              numeric: diff,
              kind: "additive",
            },
          ],
        });
      }

      // Exact counterfactual state classification:
      // Replay the full skill pipeline (pre-final inputs -> Math.trunc -> final .value with min: 0)
      // comparing full vs permanent-only and leave-one-out per temporary effect.
      const RESIDUAL_CONDI_TOKEN = Symbol("residualCondi");
      const residualCondiVal = (!condiReplay.hadOverride && !hasFinalNonAdditiveCondi)
        ? zeroNoise(zeroNoise(toFiniteNumber(skill.condi, 0) - finalCondiDelta) - condiReplay.value)
        : 0;

      // Collect all reachable governing abilities (supports literal and @-referenced temporary .atributo swaps)
      const reachableAttrKeys = new Set([attrKey]);
      if (attrInitOps.length > 0) {
        if (ABILITY_SET.has(sourceAttrKey)) reachableAttrKeys.add(sourceAttrKey);
        for (const op of attrInitOps) {
          const rawCand = String(op.ch.value ?? "").trim();
          if (ABILITY_SET.has(rawCand)) {
            reachableAttrKeys.add(rawCand);
          } else if (rawCand.includes("@")) {
            const sub = substituteNativeStringRefs(rawCand, withEffectReplacementData(probeRollData, op.ef));
            const resCand = !sub.missingPath ? sub.resolved.trim() : "";
            if (ABILITY_SET.has(resCand)) reachableAttrKeys.add(resCand);
          }
        }
      }

      // Detect direct and transitive @tamanho, @pda, and global alias references across skill & reachable pools
      let referencesTamanho = false;
      let referencesPda = false;
      const referencedGlobalAliases = new Set();
      const scanFormulaRefs = (str) => {
        if (typeof str !== "string" || !str.includes("@")) return;
        if (!referencesTamanho && /@(?:\{tamanho\}|tamanho\b)/i.test(str)) referencesTamanho = true;
        if (!referencesPda && /@(?:\{(?:pda|attributes\.defesa\.pda)\}|(?:pda|attributes\.defesa\.pda)\b)/i.test(str)) referencesPda = true;
        for (const m of str.matchAll(/@(?:\{(pericia|resistencia|semataque|ataque)\}|(pericia|resistencia|semataque|ataque)\b)/gi)) {
          referencedGlobalAliases.add((m[1] ?? m[2]).toLowerCase());
        }
      };
      const visitedPools = new Set();
      const scanPoolRefs = (pool) => {
        if (!pool || visitedPools.has(pool)) return;
        visitedPools.add(pool);
        if (pool.refsTamanho) referencesTamanho = true;
        if (pool.refsPda) referencesPda = true;
        for (const al of pool.referencedAliases) referencedGlobalAliases.add(al);
      };
      if (Array.isArray(sourceSkill.bonus)) for (const t of sourceSkill.bonus) scanFormulaRefs(t);
      for (const op of directBonusInitOps) scanFormulaRefs(op.ch.value);
      for (const op of outrosOps) scanFormulaRefs(op.ch.value);
      for (const op of condiInitOps) scanFormulaRefs(op.ch.value);
      for (const op of finalValueOps) scanFormulaRefs(op.ch.value);
      scanPoolRefs(preFinalGlobalPools.geral);
      if (isSave) scanPoolRefs(preFinalGlobalPools.resistencia);
      if (!isAttack) scanPoolRefs(preFinalGlobalPools.semataque);
      if (isAttack) scanPoolRefs(preFinalGlobalPools.ataque);
      for (const ak of reachableAttrKeys) scanPoolRefs(preFinalGlobalPools.atr[ak]);

      // Transitive closure over global alias pools (at most 4 pools: pericia/resistencia/semataque/ataque)
      const aliasToPool = {
        pericia: preFinalGlobalPools.geral,
        resistencia: preFinalGlobalPools.resistencia,
        semataque: preFinalGlobalPools.semataque,
        ataque: preFinalGlobalPools.ataque,
      };
      let prevAliasCount = -1;
      while (referencedGlobalAliases.size > prevAliasCount) {
        prevAliasCount = referencedGlobalAliases.size;
        for (const al of [...referencedGlobalAliases]) {
          scanPoolRefs(aliasToPool[al]);
        }
      }
      const referencesGlobalAlias = referencedGlobalAliases.size > 0;

      const globalPoolKeysToCheck = ["system.modificadores.pericias.geral"];
      for (const ak of reachableAttrKeys) globalPoolKeysToCheck.push(`system.modificadores.pericias.atr.${ak}`);
      if (isSave || referencedGlobalAliases.has("resistencia")) globalPoolKeysToCheck.push("system.modificadores.pericias.resistencia");
      if (!isAttack || referencedGlobalAliases.has("semataque")) globalPoolKeysToCheck.push("system.modificadores.pericias.semataque");
      if (isAttack || referencedGlobalAliases.has("ataque")) globalPoolKeysToCheck.push("system.modificadores.pericias.ataque");

      const skillTempEffects = new Set();
      const tempKeysByEffect = new Map();
      const recordTempOp = (ef, keyTag) => {
        skillTempEffects.add(ef);
        let ks = tempKeysByEffect.get(ef);
        if (!ks) {
          ks = new Set();
          tempKeysByEffect.set(ef, ks);
        }
        ks.add(keyTag);
      };
      for (const ef of skillSim.abilitySim.plan.abilityTempEffects) {
        let recordedSpecific = false;
        for (const ch of collectEffectChanges(ef, probeRollData, { deferEligibility: true })) {
          const parsed = parseAbilityChangeKey(ch.key);
          if (parsed) {
            for (const tk of parsed.targetKeys) {
              recordTempOp(ef, `ability:${tk}:${parsed.field}`);
            }
            recordedSpecific = true;
          }
        }
        if (!recordedSpecific) recordTempOp(ef, "ability");
      }
      const collectTempOps = (opsList, keyTag) => {
        for (const op of opsList) {
          if (op.isTemp) recordTempOp(op.ef, keyTag ?? op.ch.key);
        }
      };
      collectTempOps(attrInitOps, "atributo");
      collectTempOps(treinadoInitOps, "treinado");
      collectTempOps(treinoInitOps, "treino");
      collectTempOps(pdaToggleInitOps, "pdaToggle");
      collectTempOps(sizeToggleInitOps, "sizeToggle");
      if (usesSize || sizeToggleInitOps.length > 0 || referencesTamanho) collectTempOps(skillSim.sizeInitOps, "tamanho");
      if (usesPda || pdaToggleInitOps.length > 0 || referencesPda) collectTempOps(skillSim.pdaInitialOps, "pda");
      collectTempOps(outrosOps, "outros");
      collectTempOps(directBonusInitOps, "bonus");
      collectTempOps(condiInitOps, "condi");
      collectTempOps(finalValueOps, "finalValue");
      let hasFinalPeerRefs = false;
      if (finalValueOps.length > 0) {
        // Also collect temporary effects affecting any @pericias.<peer>.(value|condi) referenced by finalValueOps
        const peerRefVisited = new Set([skillKey]);
        const peerRefQueue = [...finalValueOps];
        while (peerRefQueue.length > 0) {
          const op = peerRefQueue.shift();
          const raw = String(op.ch?.value ?? "");
          if (!raw.includes("pericias.")) continue;
          PEER_SKILL_FIELD_REF_RX.lastIndex = 0;
          let m;
          while ((m = PEER_SKILL_FIELD_REF_RX.exec(raw)) !== null) {
            const pk = m[1];
            const pField = m[2];
            if (!actor?.system?.pericias?.[pk]) continue;
            hasFinalPeerRefs = true;
            if (pField === "condi") {
              collectTempOps(opsByKey.get("system.pericias.*.condi") ?? [], "peer:wildcard:condi");
            }
            if (peerRefVisited.has(pk)) continue;
            peerRefVisited.add(pk);
            const peerSkillObj = actor.system.pericias[pk];
            const peerAttr = peerSkillObj?.atributo;
            if (peerAttr && ABILITY_SET.has(peerAttr)) {
              for (const ef of skillSim.abilitySim.plan.abilityTempEffects) {
                for (const ch of collectEffectChanges(ef, probeRollData, { deferEligibility: true })) {
                  const parsed = parseAbilityChangeKey(ch.key);
                  if (parsed?.targetKeys?.includes(peerAttr)) {
                    recordTempOp(ef, `peer:${pk}:ability:${peerAttr}`);
                  }
                }
              }
              collectTempOps(opsByKey.get(`system.modificadores.pericias.atr.${peerAttr}`) ?? [], `peer:${pk}:atr`);
            }
            collectTempOps(opsByKey.get("system.pericias.*.bonus") ?? [], "peer:wildcard:bonus");
            collectTempOps(opsByKey.get("system.pericias.*.condi") ?? [], "peer:wildcard:condi");
            for (const gKey of [
              "system.modificadores.pericias.geral",
              "system.modificadores.pericias.resistencia",
              "system.modificadores.pericias.ataque",
              "system.modificadores.pericias.semataque",
            ]) {
              collectTempOps((opsByKey.get(gKey) ?? []).filter((o) => o.ch.phase !== "final"), `peer:${pk}:${gKey}`);
            }
            for (const subField of ["value", "condi", "outros", "bonus", "treinado", "atributo", "pda", "size"]) {
              const pOps = opsByKey.get(`system.pericias.${pk}.${subField}`) ?? [];
              collectTempOps(pOps, `peer:${pk}:${subField}`);
              if (subField === "value" || subField === "condi") {
                for (const po of pOps) {
                  if (po.ch.phase === "final") peerRefQueue.push(po);
                }
              }
            }
          }
        }
        if (hasFinalPeerRefs) {
          collectTempOps(skillSim.treinoInitOps, "peer:treino");
          collectTempOps(skillSim.pdaInitialOps, "peer:pda");
          collectTempOps(skillSim.sizeInitOps, "peer:size");
        }
      }
      for (const pk of globalPoolKeysToCheck) {
        collectTempOps((opsByKey.get(pk) ?? []).filter((o) => o.ch.phase !== "final"), pk);
      }
      if (residualCondiVal !== 0) recordTempOp(RESIDUAL_CONDI_TOKEN, "condi");

      const pdaItemsPenalty = skillSim.pdaItemsPenalty;

      const abilityTempSet = new Set(skillSim.abilitySim.plan.abilityTempEffects);
      const treinoTempSet = new Set(treinoInitOps.filter((o) => o.isTemp).map((o) => o.ef));

      const evalGlobalPoolSum = (pool, evalRd, excludeSet, isAllTemp) => {
        // O(1) fast path when pool has only additive initial ops and every @path it actually reads is unchanged
        const hasExcl = Boolean(excludeSet && excludeSet.size > 0);
        const fastEligible = !pool.hasNonAddInitOp && (!hasExcl || !pool.hasResidualFinalItems);
        let canUseFastPath = fastEligible && (evalRd === pool.evalRd || pool.referencedPaths.size === 0);
        if (!canUseFastPath && fastEligible) {
          canUseFastPath = true;
          for (const p of pool.referencedPaths) {
            if (lookupPath(evalRd, p) !== lookupPath(pool.evalRd, p)) {
              canUseFastPath = false;
              break;
            }
          }
        }
        if (canUseFastPath) {
          if (!excludeSet || excludeSet.size === 0) {
            return { sum: pool.sum, count: pool.count, uncertain: pool.uncertain };
          }
          if (isAllTemp) {
            return { sum: pool.permSum, count: pool.permCount, uncertain: pool.uncertain };
          }
          if (excludeSet.size === 1) {
            const ef = excludeSet.values().next().value;
            const d = pool.tempEffectDelta.get(ef) ?? 0;
            const c = pool.tempEffectCount.get(ef) ?? 0;
            return { sum: zeroNoise(pool.sum - d), count: pool.count - c, uncertain: pool.uncertain };
          }
          let subSum = 0;
          let subCount = 0;
          for (const ef of excludeSet) {
            const c = pool.tempEffectCount.get(ef);
            if (c) {
              subCount += c;
              subSum += pool.tempEffectDelta.get(ef) ?? 0;
            }
          }
          return { sum: zeroNoise(pool.sum - subSum), count: pool.count - subCount, uncertain: pool.uncertain };
        }

        // Exact fallback when ability/treino rollData changed or pool has subtract/override initial ops
        const initPoolOps = excludeSet
          ? pool.initOps.filter((o) => !excludeSet.has(o.ef))
          : pool.initOps;
        const items = replaySkillBonusArray(
          pool.srcArr,
          initPoolOps,
          probeRollData,
          pool.finalArr,
          pool.hasFinalOps || Boolean(excludeSet),
        );
        let sum = 0;
        let uncertain = false;
        for (const it of items) {
          const rd = it.op ? withEffectReplacementData(evalRd, it.op.ef) : evalRd;
          const ev = evaluateDeterministicFormula(it.term, rd, { missingAsZero: true });
          if (ev.deterministic) sum += ev.value;
          else uncertain = true;
        }
        return { sum: zeroNoise(sum), count: items.length, uncertain };
      };

      const buildExcludedRollData = (excludeSet, simTreinoVal, simSizeMod) => {
        let hasAbilExcl = false;
        let hasTreinoExcl = false;
        if (excludeSet && excludeSet.size > 0) {
          for (const ef of excludeSet) {
            if (abilityTempSet.has(ef)) hasAbilExcl = true;
            if (treinoTempSet.has(ef)) hasTreinoExcl = true;
            if (hasAbilExcl && hasTreinoExcl) break;
          }
        }
        let simPreBonusRd = preBonusRollData;
        let simPreFinalRd = preFinalRollData;
        let groupSnap = null;
        if (hasAbilExcl) {
          groupSnap = runCachedGroupReplay(skillSim.abilitySim, excludeSet);
          const simPreBonusScalars = {};
          const simPreBonusAtributos = {};
          const simPreFinalScalars = {};
          const simPreFinalAtributos = {};
          for (const k of ABILITY_KEYS) {
            const pbv = groupSnap?.[k]?.preBonusVal ?? skillSim.preBonusScalars[k] ?? toFiniteNumber(system.atributos?.[k]?.value, 0);
            const pfv = groupSnap?.[k]?.preFinalVal ?? skillSim.preFinalScalars[k] ?? toFiniteNumber(system.atributos?.[k]?.value, 0);
            simPreBonusScalars[k] = pbv;
            simPreBonusAtributos[k] = { ...(system.atributos?.[k] ?? {}), value: pbv };
            simPreFinalScalars[k] = pfv;
            simPreFinalAtributos[k] = { ...(system.atributos?.[k] ?? {}), value: pfv };
          }
          simPreBonusRd = buildPhaseRollData(skillSim.rollData, simPreBonusScalars, simPreBonusAtributos, skillSim.castAttrKey);
          simPreFinalRd = buildPhaseRollData(skillSim.rollData, simPreFinalScalars, simPreFinalAtributos, skillSim.castAttrKey);
          if (skillSim.castAttrKey && simPreBonusScalars[skillSim.castAttrKey] !== simPreFinalRd?.atributoChave) {
            simPreFinalRd = { ...simPreFinalRd, atributoChave: simPreBonusScalars[skillSim.castAttrKey] };
          }
          if (skillSim.hasAnyTreinoOp) {
            simPreBonusRd = skillSim.withTreinoRollData(simPreBonusRd, simTreinoVal);
            simPreFinalRd = skillSim.withTreinoRollData(simPreFinalRd, simTreinoVal);
          }
          if (skillSim.hasAnySizeOp) {
            simPreBonusRd = { ...simPreBonusRd, tamanho: simSizeMod };
            simPreFinalRd = { ...simPreFinalRd, tamanho: simSizeMod };
          }
          simPreBonusRd = skillSim.withPdaRollData(simPreBonusRd, skillSim.preEquipPda);
          simPreFinalRd = skillSim.withPdaRollData(simPreFinalRd, skillSim.postEquipPda);
          if (skillSim.aliasesDifferFromPreFinal) {
            simPreFinalRd = {
              ...simPreFinalRd,
              pericia: preFinalGlobalPools.geral.sum,
              resistencia: preFinalGlobalPools.resistencia.sum,
              semataque: preFinalGlobalPools.semataque.sum,
              ataque: preFinalGlobalPools.ataque.sum,
            };
          }
        } else {
          if (hasTreinoExcl) {
            simPreBonusRd = skillSim.withTreinoRollData(simPreBonusRd, simTreinoVal);
            simPreFinalRd = skillSim.withTreinoRollData(simPreFinalRd, simTreinoVal);
          }
          if (skillSim.hasAnySizeOp && simSizeMod !== skillSim.initialSizeMod) {
            simPreBonusRd = { ...simPreBonusRd, tamanho: simSizeMod };
            simPreFinalRd = { ...simPreFinalRd, tamanho: simSizeMod };
          }
        }
        return { groupSnap, simPreBonusRd, simPreFinalRd };
      };

      const simulateSkillTotal = (excludeSet, isAllTemp = false) => {
        const keep = (op) => !excludeSet || !excludeSet.has(op.ef);
        let simUncertain = false;

        // Structural governing ability (.atributo)
        let simAttrKey = attrKey;
        if (attrInitOps.length > 0) {
          const rawSimAttr = replayStringField(sourceAttrKey, attrInitOps.filter(keep), probeRollData).value;
          simAttrKey = ABILITY_SET.has(rawSimAttr) ? rawSimAttr : "for";
        }

        // Training (.treinado + attributes.treino)
        const simTrained = treinadoInitOps.length > 0
          ? replayBooleanField(sourceTrained, treinadoInitOps.filter(keep), probeRollData).value
          : trained;
        const tr = treinoInitOps.length > 0
          ? replayNumericSkillField(treinoBase, treinoInitOps.filter(keep), probeRollData, localize)
          : { value: treinoReplay.value, uncertain: false };
        if (simTrained && tr.uncertain) simUncertain = true;
        const simTreino = simTrained ? tr.value : 0;

        // Structural toggles (.pda, .size) + initial-phase actor size (system.tracos.tamanho)
        const simUsesPda = pdaToggleInitOps.length > 0
          ? replayBooleanField(sourceUsesPda, pdaToggleInitOps.filter(keep), probeRollData).value
          : usesPda;
        const simUsesSize = sizeToggleInitOps.length > 0
          ? replayBooleanField(sourceUsesSize, sizeToggleInitOps.filter(keep), probeRollData).value
          : usesSize;
        const simSizeMod = skillSim.sizeInitOps.length > 0
          ? sizeKeyForMod(replayStringField(skillSim.sizeSourceKey, skillSim.sizeInitOps.filter(keep), probeRollData).value)
          : sizeDerivedVal;
        const simSizeVal = simUsesSize ? simSizeMod : 0;

        // Rebuild rollData when temporary ability, training, or size effects are excluded
        let { groupSnap, simPreBonusRd, simPreFinalRd } = buildExcludedRollData(excludeSet, tr.value, simSizeMod);
        const simAttrSnap = groupSnap?.[simAttrKey] ?? skillSim.abilitySim.full[simAttrKey];
        if (simAttrSnap?.preFinalUncertain) simUncertain = true;
        const simAttrVal = simAttrSnap
          ? simAttrSnap.preFinalVal
          : (simAttrKey === attrKey
            ? skillAttrVal
            : toFiniteNumber(system.atributos?.[simAttrKey]?.value, 0));

        // Armor penalty (@pda) — T20 evaluates global pools with pre-equipment PDA and skill formulas with post-equipment PDA
        let simPda = 0;
        let simPostEquipPdaVal = skillSim.postEquipPda;
        if (simUsesPda || referencesPda || hasFinalPeerRefs) {
          const pr = skillSim.pdaInitialOps.length > 0
            ? replayPenaltyField(skillSim.pdaSource, skillSim.pdaInitialOps.filter(keep), probeRollData, localize)
            : { value: -Math.abs(skillSim.pdaSource), uncertain: false };
          const simPreEquipPda = pr.value;
          const simPostEquipPda = zeroNoise(simPreEquipPda + pdaItemsPenalty + (skillSim.pdaContributionsSum ?? 0));
          simPostEquipPdaVal = simPostEquipPda;
          if (simUsesPda) simPda = simPostEquipPda;
          if (pr.uncertain) simUncertain = true;
          if (referencesPda || hasFinalPeerRefs) {
            simPreBonusRd = skillSim.withPdaRollData(simPreBonusRd, simPreEquipPda);
            simPreFinalRd = skillSim.withPdaRollData(simPreFinalRd, simPostEquipPda);
          }
        }

        // Outros
        const or = outrosOps.length > 0
          ? replayNumericSkillField(outrosSource, outrosOps.filter(keep), probeRollData, localize)
          : { value: outrosSource, uncertain: false };
        if (or.uncertain) simUncertain = true;

        // Global pools evaluated sequentially in native T20 1.6.7 order:
        // geral (@pericia) -> semataque (@semataque) -> ataque (@ataque) -> resistencia (@resistencia)
        // Unpublished aliases are cleared before geral, and O(1) fast paths skip re-evaluating pools whose referenced inputs didn't change.
        const baseBonusUnchanged = simPreBonusRd === preBonusRollData;
        const simBonusRd0 = baseBonusUnchanged
          ? preFinalGlobalPools.geral.evalRd
          : skillSim.stripUnpublishedAliases(simPreBonusRd);
        const gGeral = evalGlobalPoolSum(preFinalGlobalPools.geral, simBonusRd0, excludeSet, isAllTemp, baseBonusUnchanged);
        if (gGeral.uncertain) simUncertain = true;
        let simGlobal = gGeral.sum;

        const simBonusRd1 = (simBonusRd0 === preFinalGlobalPools.geral.evalRd && gGeral.sum === preFinalGlobalPools.geral.sum)
          ? preFinalGlobalPools.semataque.evalRd
          : { ...simBonusRd0, pericia: gGeral.sum };

        let gSem = null;
        if (!isAttack || referencedGlobalAliases.has("semataque") || hasFinalPeerRefs) {
          gSem = evalGlobalPoolSum(preFinalGlobalPools.semataque, simBonusRd1, excludeSet, isAllTemp, baseBonusUnchanged);
          if (!isSave && !isAttack) {
            simGlobal += gSem.sum;
            if (gSem.uncertain) simUncertain = true;
          }
        }

        const simBonusRd2 = (simBonusRd1 === preFinalGlobalPools.semataque.evalRd && (!gSem || gSem.sum === preFinalGlobalPools.semataque.sum))
          ? preFinalGlobalPools.ataque.evalRd
          : (gSem ? { ...simBonusRd1, semataque: gSem.sum } : simBonusRd1);

        let gAtk = null;
        if (isAttack || referencedGlobalAliases.has("ataque") || hasFinalPeerRefs) {
          gAtk = evalGlobalPoolSum(preFinalGlobalPools.ataque, simBonusRd2, excludeSet, isAllTemp, baseBonusUnchanged);
          if (isAttack) {
            simGlobal += gAtk.sum;
            if (gAtk.uncertain) simUncertain = true;
          }
        }

        const simBonusRd3 = (simBonusRd2 === preFinalGlobalPools.ataque.evalRd && (!gAtk || gAtk.sum === preFinalGlobalPools.ataque.sum))
          ? preFinalGlobalPools.resistencia.evalRd
          : (gAtk ? { ...simBonusRd2, ataque: gAtk.sum } : simBonusRd2);

        let gRes = null;
        if (isSave || referencedGlobalAliases.has("resistencia") || hasFinalPeerRefs) {
          gRes = evalGlobalPoolSum(preFinalGlobalPools.resistencia, simBonusRd3, excludeSet, isAllTemp, baseBonusUnchanged);
          if (isSave) {
            if (gRes.count > 0) {
              simGlobal += gRes.sum;
              if (gRes.uncertain) simUncertain = true;
            } else if (gSem) {
              simGlobal += gSem.sum;
              if (gSem.uncertain) simUncertain = true;
            }
          }
        }

        const baseFinalUnchanged = simPreFinalRd === preFinalRollData;
        if ((referencesGlobalAlias || hasFinalPeerRefs) && excludeSet && excludeSet.size > 0) {
          const nextPericia = gGeral.sum;
          const nextSem = gSem ? gSem.sum : preFinalGlobalPools.semataque.sum;
          const nextAtk = gAtk ? gAtk.sum : preFinalGlobalPools.ataque.sum;
          const nextRes = gRes ? gRes.sum : preFinalGlobalPools.resistencia.sum;
          // Only clone simPreFinalRd when an alias value actually changed (preserves O(1) bonus fast path)
          if (
            simPreFinalRd?.pericia !== nextPericia
            || simPreFinalRd?.semataque !== nextSem
            || simPreFinalRd?.ataque !== nextAtk
            || simPreFinalRd?.resistencia !== nextRes
          ) {
            simPreFinalRd = {
              ...simPreFinalRd,
              pericia: nextPericia,
              semataque: nextSem,
              ataque: nextAtk,
              resistencia: nextRes,
            };
          }
        }

        const gAtr = evalGlobalPoolSum(preFinalGlobalPools.atr[simAttrKey], simPreFinalRd, excludeSet, isAllTemp, baseFinalUnchanged);
        if (gAtr.uncertain) simUncertain = true;
        simGlobal += gAtr.sum;

        // skill.bonus[] (O(1) fast path when rollData unchanged & additive; exact fallback otherwise)
        let simBonus = 0;
        if (simPreFinalRd === preFinalRollData && !hasNonAddDirectBonus) {
          if (directBonusUncertain) simUncertain = true;
          if (!excludeSet || excludeSet.size === 0) {
            simBonus = directBonusSum;
          } else if (isAllTemp) {
            simBonus = directBonusPermSum;
          } else if (excludeSet.size === 1) {
            const ef = excludeSet.values().next().value;
            simBonus = zeroNoise(directBonusSum - (directBonusTempDelta.get(ef) ?? 0));
          } else {
            let sub = 0;
            for (const ef of excludeSet) sub += directBonusTempDelta.get(ef) ?? 0;
            simBonus = zeroNoise(directBonusSum - sub);
          }
        } else {
          const bonusItems = replaySkillBonusArray(
            sourceSkill.bonus,
            directBonusInitOps.filter(keep),
            probeRollData,
            skill.bonus,
            hasDirectBonusFinalOps || Boolean(excludeSet),
          );
          for (const it of bonusItems) {
            const rd = it.op ? withEffectReplacementData(simPreFinalRd, it.op.ef) : simPreFinalRd;
            const ev = evaluateDeterministicFormula(it.term, rd, { missingAsZero: true });
            if (ev.deterministic) simBonus += ev.value;
            else simUncertain = true;
          }
        }

        // Condi (O(1) fast path when additive; exact priority replay otherwise)
        let simCondi = condiSource;
        if (condiInitOps.length > 0) {
          if (!hasNonAddCondi && condiTempDelta) {
            if (condiReplay.uncertain) simUncertain = true;
            if (!excludeSet || excludeSet.size === 0) {
              simCondi = condiReplay.value;
            } else if (isAllTemp) {
              simCondi = condiPermSum;
            } else if (excludeSet.size === 1) {
              const ef = excludeSet.values().next().value;
              simCondi = zeroNoise(condiReplay.value - (condiTempDelta.get(ef) ?? 0));
            } else {
              let sub = 0;
              for (const ef of excludeSet) sub += condiTempDelta.get(ef) ?? 0;
              simCondi = zeroNoise(condiReplay.value - sub);
            }
          } else {
            const cr = replayNumericSkillField(condiSource, condiInitOps.filter(keep), probeRollData, localize);
            simCondi = cr.value;
            if (cr.uncertain) simUncertain = true;
          }
        }
        const simResidualCondi = (!excludeSet || !excludeSet.has(RESIDUAL_CONDI_TOKEN)) ? residualCondiVal : 0;

        const simPreFinalExact = zeroNoise(
          halfLevel + simAttrVal + simTreino + simSizeVal + simPda + or.value + simBonus + simGlobal + simCondi + simResidualCondi + skillPreTruncContribSum,
        );
        const simPreFinalTrunc = zeroNoise(Math.trunc(simPreFinalExact) + skillPostTruncContribSum);

        let simFinalPhaseRd = simPreFinalRd;
        if (finalValueOps.length > 0) {
          if (simPreFinalRd === preFinalRollData && (!excludeSet || excludeSet.size === 0)) {
            simFinalPhaseRd = skillSim.finalPhaseRollData;
          } else {
            if (skillSim.castAttrKey) {
              const simCastFinalVal = groupSnap?.[skillSim.castAttrKey]?.preFinalVal ?? skillSim.preFinalScalars[skillSim.castAttrKey];
              if (simFinalPhaseRd?.atributoChave !== simCastFinalVal) {
                simFinalPhaseRd = { ...simFinalPhaseRd, atributoChave: simCastFinalVal };
              }
            }
            if (referencesGlobalAlias) {
              const fRd0 = skillSim.stripUnpublishedAliases(simFinalPhaseRd);
              const fGeral = evalGlobalPoolSum(preFinalGlobalPools.geral, fRd0, excludeSet, isAllTemp);
              const fRd1 = { ...fRd0, pericia: fGeral.sum };
              const fSem = evalGlobalPoolSum(preFinalGlobalPools.semataque, fRd1, excludeSet, isAllTemp);
              const fRd2 = { ...fRd1, semataque: fSem.sum };
              const fAtk = evalGlobalPoolSum(preFinalGlobalPools.ataque, fRd2, excludeSet, isAllTemp);
              const fRd3 = { ...fRd2, ataque: fAtk.sum };
              const fRes = evalGlobalPoolSum(preFinalGlobalPools.resistencia, fRd3, excludeSet, isAllTemp);
              if (
                simFinalPhaseRd?.pericia !== fGeral.sum
                || simFinalPhaseRd?.semataque !== fSem.sum
                || simFinalPhaseRd?.ataque !== fAtk.sum
                || simFinalPhaseRd?.resistencia !== fRes.sum
              ) {
                simFinalPhaseRd = {
                  ...simFinalPhaseRd,
                  pericia: fGeral.sum,
                  semataque: fSem.sum,
                  ataque: fAtk.sum,
                  resistencia: fRes.sum,
                };
              }
            }
          }
        }

        const simFinalValueOps = finalValueOps.filter(keep);
        const simPeerCtx = simFinalValueOps.length > 0 ? {
          simPreFinalRd,
          simPostEquipPda: simPostEquipPdaVal,
          simSizeMod,
          evalPoolRes: () => gRes ?? evalGlobalPoolSum(preFinalGlobalPools.resistencia, simBonusRd3, excludeSet, isAllTemp, baseBonusUnchanged),
          evalPool: (name, atrKey = null) => {
            if (name === "geral") return gGeral.sum;
            if (name === "semataque") {
              return gSem ? gSem.sum : evalGlobalPoolSum(preFinalGlobalPools.semataque, simBonusRd1, excludeSet, isAllTemp, baseBonusUnchanged).sum;
            }
            if (name === "ataque") {
              return gAtk ? gAtk.sum : evalGlobalPoolSum(preFinalGlobalPools.ataque, simBonusRd2, excludeSet, isAllTemp, baseBonusUnchanged).sum;
            }
            if (name === "resistencia") {
              return gRes ? gRes.sum : evalGlobalPoolSum(preFinalGlobalPools.resistencia, simBonusRd3, excludeSet, isAllTemp, baseBonusUnchanged).sum;
            }
            if (name === "atr" && atrKey && preFinalGlobalPools.atr[atrKey]) {
              return evalGlobalPoolSum(preFinalGlobalPools.atr[atrKey], simPreFinalRd, excludeSet, isAllTemp, baseFinalUnchanged).sum;
            }
            return 0;
          },
        } : null;
        const simFinalPeerFields = simFinalValueOps.length > 0
          ? collectFinalPeerFields(actor, skillKey, "value", simFinalValueOps, skillSim, localize, simCondi, keep, simPeerCtx)
          : null;
        const fr = simFinalValueOps.length > 0
          ? replayNumericSkillField(simPreFinalTrunc, simFinalValueOps, simFinalPhaseRd, localize, {
            min: 0,
            selfRefSkillKey: skillKey,
            selfRefField: "value",
            peerFields: simFinalPeerFields,
          })
          : { value: simPreFinalTrunc, uncertain: false };
        if (fr.uncertain) simUncertain = true;

        return { total: fr.value, uncertain: simUncertain };
      };

      let state = "neutral";
      if (!indeterminateTemp && skillTempEffects.size > 0) {
        const fullSim = simulateSkillTotal(null, false);
        if (!fullSim.uncertain && Math.abs(fullSim.total - total) < 1e-6) {
          const permOnlySim = simulateSkillTotal(skillTempEffects, true);
          if (!permOnlySim.uncertain) {
            const netTempDelta = zeroNoise(fullSim.total - permOnlySim.total);
            if (skillTempEffects.size === 1) {
              if (netTempDelta > 0) state = "buffed";
              else if (netTempDelta < 0) state = "debuffed";
            } else {
              let hasPos = false;
              let hasNeg = false;
              let looUncertain = false;
              const zeroMarginalEffects = [];
              for (const ef of skillTempEffects) {
                const withoutEf = simulateSkillTotal(new Set([ef]), false);
                if (withoutEf.uncertain) {
                  looUncertain = true;
                  break;
                }
                const efDelta = zeroNoise(fullSim.total - withoutEf.total);
                if (efDelta > 0) hasPos = true;
                else if (efDelta < 0) hasNeg = true;
                else zeroMarginalEffects.push(ef);
              }
              // Check redundant opposing groups (e.g. 2x upgrade +2 on outros + 2x downgrade -2 on condi)
              // by grouping zero-marginal temporary effects by target field key.
              if (!looUncertain && !(hasPos && hasNeg) && zeroMarginalEffects.length >= 2) {
                const groupsByKey = new Map();
                for (const ef of zeroMarginalEffects) {
                  for (const kt of tempKeysByEffect.get(ef) ?? []) {
                    let grp = groupsByKey.get(kt);
                    if (!grp) {
                      grp = new Set();
                      groupsByKey.set(kt, grp);
                    }
                    grp.add(ef);
                  }
                }
                for (const grp of groupsByKey.values()) {
                  if (grp.size < 2) continue;
                  const withoutGrp = simulateSkillTotal(grp, false);
                  if (withoutGrp.uncertain) {
                    looUncertain = true;
                    break;
                  }
                  const grpDelta = zeroNoise(fullSim.total - withoutGrp.total);
                  if (grpDelta > 0) hasPos = true;
                  else if (grpDelta < 0) hasNeg = true;
                  if (hasPos && hasNeg) break;
                }
              }
              if (!looUncertain) {
                if (hasPos && hasNeg) state = "mixed";
                else if (netTempDelta > 0) state = "buffed";
                else if (netTempDelta < 0) state = "debuffed";
              }
            }
          }
        } else {
          // Fallback when unattributed/external residuals prevent exact total match
          const activeTempDeltas = [
            ...(finalReplay.hadOverride ? [] : preFinalTempDeltas),
            ...finalReplay.records
              .filter((r) => !r.superseded && r.isTemp && r.delta !== 0)
              .map((r) => r.delta),
          ];
          state = computeStateFromTempDeltas(activeTempDeltas, {
            indeterminate: false,
            polarity: "higher-is-better",
          });
        }
      }

      const subtitleParts = [
        attrAbbr,
        trained ? localize("PARAGON.Breakdown.SkillTrained") : localize("PARAGON.Breakdown.SkillUntrained"),
      ];
      if (skill.st) subtitleParts.push(localize("PARAGON.Breakdown.SkillTrainedOnlyTag"));
      if (usesPda) subtitleParts.push(localize("PARAGON.Breakdown.SkillArmorPenaltyTag"));

      const result = {
        key: `skill:${skillKey}`,
        title: label,
        subtitle: subtitleParts.join(" · "),
        total,
        totalText: formatSigned(total),
        state,
        stateLabel: stateLabelFor(state, localize),
        pinHintKey: "PARAGON.Breakdown.PinHintRoll",
        groups,
        notes,
        meta: {
          skillKey,
          attrKey,
          trained,
          outrosSource,
          outrosDerived: toFiniteNumber(skill.outros, outrosSource),
        },
      };
      skillSim.breakdowns.set(skillKey, result);
      return result;
    },
  });
}

const STAT_DESCRIPTORS = new Map([
  [DEFENSE_DESCRIPTOR.key, DEFENSE_DESCRIPTOR],
  [SPELL_DC_DESCRIPTOR.key, SPELL_DC_DESCRIPTOR],
  ...ABILITY_KEYS.map((k) => [ABILITY_DESCRIPTORS[k].key, ABILITY_DESCRIPTORS[k]]),
]);

/**
 * Resolve a stat breakdown using its registered descriptor.
 * All external Foundry dependencies are injectable for pure Node unit testing.
 */
export function resolveStatBreakdown(statKey, actor, options = {}) {
  let descriptor = typeof statKey === "string" ? STAT_DESCRIPTORS.get(statKey) : statKey;
  if (!descriptor && typeof statKey === "string" && statKey.startsWith("skill:")) {
    const skillKey = statKey.slice("skill:".length);
    if (skillKey && skillKey !== "ofic") {
      descriptor = createSkillDescriptor(skillKey);
    }
  }
  if (!descriptor || typeof descriptor.collect !== "function") return null;

  const renderCache = options?._renderCache;
  const settings = {
    progressiveDefense: options.settings?.progressiveDefense ?? defaultGetSetting("progressiveDefense", false),
    equipmentSlots: options.settings?.equipmentSlots ?? defaultGetSetting("equipmentSlots", false),
  };
  const rollData = options.rollData ?? (renderCache ? (renderCache._rollData ??= defaultRollData(actor)) : defaultRollData(actor));
  const sourceSystem = options.sourceSystem ?? actor?._source?.system ?? actor?.system ?? {};
  let effects;
  if (renderCache) {
    const cacheKey = options.effects ?? "__actor_default__";
    const byInput = (renderCache._effectsByInput ??= new Map());
    if (byInput.has(cacheKey)) {
      effects = byInput.get(cacheKey);
    } else {
      effects = getApplicableEffects(actor, options.effects);
      byInput.set(cacheKey, effects);
    }
  } else {
    effects = getApplicableEffects(actor, options.effects);
  }
  const localize = options.localize ?? defaultLocalize;
  const resolveT20CP = () => {
    const injected = options.t20cp;
    if (injected) {
      return {
        isActive: (id) => (typeof injected.isActive === "function" ? Boolean(injected.isActive(id)) : false),
        applied: injected.applied !== undefined
          ? injected.applied
          : (typeof injected.appliedChanges === "function" ? injected.appliedChanges(actor) : null),
      };
    }
    const api = getT20CPApi();
    return {
      isActive: (id) => isT20CPFeatureActive(id, { api }),
      applied: getT20CPAppliedChanges(actor, { api }),
    };
  };
  const t20cp = renderCache ? (renderCache._t20cp ??= resolveT20CP()) : resolveT20CP();

  return descriptor.collect({
    actor,
    settings,
    rollData,
    sourceSystem,
    effects,
    localize,
    options,
    t20cp,
  });
}

export function buildDefenseBreakdown(actor, options = {}) {
  return resolveStatBreakdown(DEFENSE_DESCRIPTOR, actor, options);
}

export function buildSpellDCBreakdown(actor, options = {}) {
  return resolveStatBreakdown(SPELL_DC_DESCRIPTOR, actor, options);
}

export function buildAbilityBreakdown(actor, attrKey, options = {}) {
  const descriptor = ABILITY_DESCRIPTORS[attrKey];
  if (!descriptor) return null;
  return resolveStatBreakdown(descriptor, actor, options);
}

export function buildSkillBreakdown(actor, skillKey, options = {}) {
  if (!skillKey || skillKey === "ofic") return null;
  return resolveStatBreakdown(createSkillDescriptor(skillKey), actor, options);
}

/**
 * Certainty-bearing snapshot of the Defense attribute selector and its value at
 * the pre-`final` phase boundary (when T20 `prepareDefense` runs).
 * Returns `{ attrKey, attrValue, certain }`.
 */
export function getPreFinalDefenseAttrSnapshot(actor, options = {}) {
  const system = actor?.system ?? {};
  const defesa = system.attributes?.defesa ?? {};
  const attrKey = ABILITY_SET.has(defesa.atributo) ? defesa.atributo : "des";
  const rollData = options.rollData ?? defaultRollData(actor);
  const sourceSystem = options.sourceSystem ?? actor?._source?.system ?? actor?.system ?? {};
  const effects = getApplicableEffects(actor, options.effects);
  const localize = options.localize ?? defaultLocalize;

  for (const ef of effects) {
    for (const ch of collectEffectChanges(ef, rollData)) {
      if (ch.key === "system.attributes.defesa.atributo" && ch.phase === "final") {
        return { attrKey, attrValue: null, certain: false };
      }
    }
  }

  const attrObj = system.atributos?.[attrKey];
  if (!attrObj || !Number.isFinite(Number(attrObj.value))) {
    return { attrKey, attrValue: null, certain: false };
  }

  const plan = prepareAbilitySimulationPlan(actor, effects, rollData, sourceSystem, localize);
  const full = simulateAllAbilitiesPass(plan, { excludeTemporary: false, numericOnly: true });
  const sim = full?.[attrKey];
  if (!sim || sim.preFinalUncertain || !Number.isFinite(sim.preFinalVal)) {
    return { attrKey, attrValue: null, certain: false };
  }

  const rawTotal = Number(attrObj.value);
  if (!sim.uncertain && Math.abs(rawTotal - sim.endVal) >= 1e-6) {
    return { attrKey, attrValue: null, certain: false };
  }

  return { attrKey, attrValue: sim.preFinalVal, certain: true };
}
