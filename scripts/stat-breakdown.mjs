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

function substituteRollDataPaths(str, rollData) {
  let missingPath = false;
  const resolved = str.replace(/@([a-zA-Z0-9_.]+)/g, (_, path) => {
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

function collectEffectChanges(ef, rollData = {}) {
  // Foundry v14 canonical source is `system.changes`; fall back to legacy `changes` only when absent.
  // Never deduplicate identical entries within the same list (two +2 changes are both applied by Foundry).
  const rawChanges = Array.isArray(ef?.system?.changes) && ef.system.changes.length > 0
    ? ef.system.changes
    : Array.isArray(ef?.changes)
      ? ef.changes
      : [];
  const out = [];
  const hasEligibility = typeof ef?.shouldApplyChange === "function";
  const replacementData = hasEligibility
    ? (typeof ef.getReplacementData === "function" ? ef.getReplacementData(rollData) : rollData)
    : rollData;
  for (const ch of rawChanges) {
    if (!ch?.key) continue;
    const mode = normalizeChangeMode(ch);
    const phase = typeof ch.phase === "string" && ch.phase.trim() ? ch.phase.trim().toLowerCase() : "initial";
    if (hasEligibility && !ef.shouldApplyChange(ch, { phase, replacementData })) continue;
    const value = ch.value ?? "";
    out.push({ key: String(ch.key), mode, phase, value });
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
  if (ef?.statuses instanceof Set) return ef.statuses.size > 0;
  if (Array.isArray(ef?.statuses)) return ef.statuses.length > 0;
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

const STAT_DESCRIPTORS = new Map([
  [DEFENSE_DESCRIPTOR.key, DEFENSE_DESCRIPTOR],
  [SPELL_DC_DESCRIPTOR.key, SPELL_DC_DESCRIPTOR],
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
  });
}

export function buildDefenseBreakdown(actor, options = {}) {
  return resolveStatBreakdown(DEFENSE_DESCRIPTOR, actor, options);
}

export function buildSpellDCBreakdown(actor, options = {}) {
  return resolveStatBreakdown(SPELL_DC_DESCRIPTOR, actor, options);
}
