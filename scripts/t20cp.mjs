/**
 * Defensive read-only adapter for `t20-community-patches` (T20CP).
 *
 * Prefers the versioned public inspection API (`apiVersion >= 1`: `isActive`,
 * `setting`, `appliedChanges`) and falls back gracefully when T20CP is absent,
 * inactive, or on an older release without `apiVersion`.
 */

export const T20CP_MODULE_ID = "t20-community-patches";

const LEGACY_ACTIVE_STATES = new Set([
  "applied",
  "applied-unverified",
  "applied-guarded",
  "applied-suspect-fixed",
  "forced",
  "installed",
]);

/**
 * Returns the active T20CP module API object, or `null` when unavailable.
 * @param {Map<string, object>|object|null} [modules]
 * @returns {object|null}
 */
export function getT20CPApi(modules = globalThis.game?.modules) {
  const mod = typeof modules?.get === "function" ? modules.get(T20CP_MODULE_ID) : null;
  if (!mod?.active || !mod.api || typeof mod.api !== "object") return null;
  return mod.api;
}

/**
 * Whether a T20CP patch or optional rule is currently active.
 * @param {string} id
 * @param {{ api?: object|null, modules?: Map<string, object>|object|null }} [options]
 * @returns {boolean}
 */
export function isT20CPFeatureActive(id, { api, modules } = {}) {
  if (typeof id !== "string" || !id) return false;
  const resolved = api !== undefined ? api : getT20CPApi(modules);
  if (!resolved) return false;
  if (Number(resolved.apiVersion) >= 1 && typeof resolved.isActive === "function") {
    try {
      return Boolean(resolved.isActive(id));
    } catch {
      return false;
    }
  }
  if (Array.isArray(resolved.status)) {
    const entry = resolved.status.find((s) => s?.id === id);
    return Boolean(entry && LEGACY_ACTIVE_STATES.has(entry.state));
  }
  return false;
}

/**
 * Reads a T20CP feature setting when `apiVersion >= 1` is available.
 * @param {string} id
 * @param {string} key
 * @param {{ api?: object|null, modules?: Map<string, object>|object|null }} [options]
 * @returns {unknown}
 */
export function getT20CPSetting(id, key, { api, modules } = {}) {
  if (typeof id !== "string" || !id || typeof key !== "string" || !key) return undefined;
  const resolved = api !== undefined ? api : getT20CPApi(modules);
  if (!resolved || Number(resolved.apiVersion) < 1 || typeof resolved.setting !== "function") return undefined;
  try {
    return resolved.setting(id, key);
  } catch {
    return undefined;
  }
}

/**
 * Reads the frozen applied-changes snapshot for `actor` when `apiVersion >= 1` is available.
 * @param {object|null|undefined} actor
 * @param {{ api?: object|null, modules?: Map<string, object>|object|null }} [options]
 * @returns {{ changes: readonly object[], suppressed: readonly object[], contributions: readonly object[] }|null}
 */
export function getT20CPAppliedChanges(actor, { api, modules } = {}) {
  if (!actor || typeof actor !== "object") return null;
  const resolved = api !== undefined ? api : getT20CPApi(modules);
  if (!resolved || Number(resolved.apiVersion) < 1 || typeof resolved.appliedChanges !== "function") return null;
  try {
    const snap = resolved.appliedChanges(actor);
    if (!snap || typeof snap !== "object") return null;
    return snap;
  } catch {
    return null;
  }
}

const T20CP_PICKER_PACK_PREFIX = "Compendium.tormenta20.poderes.Item.";
const T20CP_PICKER_IDS = new Set([
  "Vt6W9YWlxtGrZlUH", // Treinamento em Perícia
  "9QQnUgUh5ThF96Cd", // Versátil
  "9LjWgSEYKGmd0ix9", // Híbrido
  "Wj1J9EBK9tOe2hkz", // Memória Póstuma
  "jjQgutXSxMtBrMWA", // Conhecimento Enciclopédico
  "QXK4T9fN4SGYyRph", // Educação Privilegiada
]);
const T20CP_PICKER_NAMES = new Set([
  "treinamento em pericia",
  "versatil",
  "hibrido",
  "memoria postuma",
  "conhecimento enciclopedico",
  "educacao privilegiada",
]);

function normalizePowerName(name) {
  return String(name ?? "").normalize("NFD").replace(/\p{Diacritic}/gu, "").trim().toLowerCase();
}

/**
 * Whether `itemData` is one of the official powers handled by T20CP's `skill-picker`.
 * Custom homebrew powers tagged with `pericia` are not recognized by T20CP and keep Paragon's fallback.
 * @param {object|null|undefined} itemData
 * @returns {boolean}
 */
export function isT20CPSkillPickerPower(itemData) {
  if (itemData?.type !== "poder") return false;
  const source = String(itemData._stats?.compendiumSource ?? itemData.flags?.core?.sourceId ?? "");
  if (source.startsWith(T20CP_PICKER_PACK_PREFIX) && T20CP_PICKER_IDS.has(source.slice(T20CP_PICKER_PACK_PREFIX.length))) {
    return true;
  }
  if (itemData._id && T20CP_PICKER_IDS.has(itemData._id)) return true;
  return T20CP_PICKER_NAMES.has(normalizePowerName(itemData.name));
}
