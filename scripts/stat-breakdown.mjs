import { ABILITY_KEYS, ABILITY_LABELS } from "./constants.mjs";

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

function substituteRollDataPaths(str, rollData) {
  let missingPath = false;
  const resolved = str.replace(FOUNDRY_DATA_REF_RX, (_, braced, bare) => {
    const path = braced ?? bare;
    const val = lookupPath(rollData, path);
    const num = toFiniteNumber(val, NaN);
    if (!Number.isFinite(num)) {
      missingPath = true;
      return "NaN";
    }
    return num < 0 ? `(${num})` : String(num);
  });
  return { resolved, missingPath };
}

/**
 * Evaluate a T20 numeric or `@path` arithmetic expression deterministically without rolling dice.
 */
export function evaluateDeterministicFormula(raw, rollData = {}) {
  if (typeof raw === "number") {
    return Number.isFinite(raw) ? { value: raw, deterministic: true } : { value: null, deterministic: false };
  }
  const str = String(raw ?? "").trim();
  if (!str) return { value: null, deterministic: false };

  const { resolved, missingPath } = substituteRollDataPaths(str, rollData);
  if (missingPath) return { value: null, deterministic: false };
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

function collectEffectChanges(ef, rollData = {}, { deferEligibility = false } = {}) {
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
    if (hasEligibility && !ef.shouldApplyChange(ch, { phase, replacementData })) continue;
    const priority = ch.priority !== null && ch.priority !== undefined && ch.priority !== "" && Number.isFinite(Number(ch.priority))
      ? Number(ch.priority)
      : (DEFAULT_MODE_PRIORITY[mode] ?? 20);
    const value = ch.value ?? "";
    out.push({ key: String(ch.key), mode, phase, priority, value, rawChange: ch });
  }
  return out;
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
    const baseNonAddOverrides = [];
    const outrosNonAddOverrides = [];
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
            activeDefenseChanges.push({ efName, isTemp, isCond, ch });
          }
          continue;
        }
        if (!DEFENSE_AE_KEYS.has(ch.key)) continue;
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
        activeDefenseChanges.push({ efName, isTemp, isCond, ch });
        if (ch.key === "system.attributes.defesa.base" && ch.mode !== "add" && ch.mode !== "subtract") {
          baseNonAddOverrides.push(`${efName} ${formatNonAdditiveValue(ch.mode, ch.value)}`);
        }
        if (ch.key === "system.attributes.defesa.outros" && ch.mode !== "add" && ch.mode !== "subtract") {
          outrosNonAddOverrides.push(`${efName} ${formatNonAdditiveValue(ch.mode, ch.value)}`);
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

    // 5. Manual "Outros" from _source (or effective derived if overridden by an AE)
    const outrosSource = toFiniteNumber(sourceDefesa.outros, toFiniteNumber(defesa.outros, 0));
    const outrosDerived = toFiniteNumber(defesa.outros, outrosSource);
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
    const { actor, rollData, effects, localize } = ctx;
    const system = actor?.system ?? {};

    const baseVal = 10;
    const nivel = toFiniteNumber(system.attributes?.nivel?.value, 0);
    const halfLevel = Math.floor(nivel / 2);
    const rawCastKey = String(system.attributes?.conjuracao ?? "").trim();
    const castAttrKey = ABILITY_SET.has(rawCastKey) ? rawCastKey : "";
    const castAttrAbbr = castAttrKey ? (ABILITY_LABELS[castAttrKey]?.abbr ?? castAttrKey.toUpperCase()) : "—";
    const castAttrMod = castAttrKey ? toFiniteNumber(system.atributos?.[castAttrKey]?.value, 0) : 0;

    // Faithful to T20 1.6.7 spell prepareFinalAttributes: 10 + floor(nivel/2) + mod(conjuracao)
    const total = baseVal + halfLevel + castAttrMod;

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

    // Active effects targeting system.attributes.cd — informational note (T20 ignores attributes.cd on character spells)
    let hasGlobalCdEffect = false;
    for (const ef of effects) {
      const isTemp = isEffectTemporary(ef);
      const isCond = isEffectCondition(ef);
      const efName = ef.name || localize("PARAGON.Breakdown.EffectFallback");
      for (const ch of collectEffectChanges(ef, rollData)) {
        if (!SPELL_DC_AE_KEYS.has(ch.key)) continue;
        hasGlobalCdEffect = true;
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

    if (hasGlobalCdEffect) {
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

function prepareAbilitySimulationPlan(actor, effects, rollData, sourceSystem, localize) {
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
        if (hasEligibility) {
          const extRepl = hasReplacement ? ef.getReplacementData(probeRollData) : probeRollData;
          if (!ef.shouldApplyChange(ch.rawChange, { phase: ch.phase, replacementData: extRepl })) continue;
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
  const preFinalScalars = {};
  const finalScalarUncertain = {};
  const finalScalarDeps = numericOnly ? null : {};
  for (const k of ABILITY_KEYS) {
    const st = state[k];
    st.cur.value = zeroNoise(st.cur.value + st.cur.bonus);
    st.uncertain.value = st.uncertain.value || st.uncertain.bonus;
    if (!numericOnly) {
      for (const d of st.deps.bonus) st.deps.value.add(d);
      for (const d of st.directAdditive.bonus) st.directAdditive.value.add(d);
      finalScalarDeps[k] = new Set(st.deps.value);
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
      compact[k] = { endVal: state[k].cur.value, uncertain: state[k].uncertain.value };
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
      endVal: st.cur.value,
      uncertain: st.uncertain.value,
    };
  }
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

  const plan = prepareAbilitySimulationPlan(actor, effects, rollData, sourceSystem, localize);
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
  const descriptor = typeof statKey === "string" ? STAT_DESCRIPTORS.get(statKey) : statKey;
  if (!descriptor || typeof descriptor.collect !== "function") return null;

  const settings = {
    progressiveDefense: options.settings?.progressiveDefense ?? defaultGetSetting("progressiveDefense", false),
    equipmentSlots: options.settings?.equipmentSlots ?? defaultGetSetting("equipmentSlots", false),
  };
  const rollData = options.rollData ?? defaultRollData(actor);
  const sourceSystem = options.sourceSystem ?? actor?._source?.system ?? actor?.system ?? {};
  const effects = getApplicableEffects(actor, options.effects);
  const localize = options.localize ?? defaultLocalize;

  return descriptor.collect({
    actor,
    settings,
    rollData,
    sourceSystem,
    effects,
    localize,
    options,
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
