const esc = (str) => (typeof foundry?.utils?.escapeHTML === "function"
  ? foundry.utils.escapeHTML(String(str ?? ""))
  : String(str ?? ""));

const ABILITY_SHORT = Object.freeze({
  for: "FOR",
  des: "DES",
  con: "CON",
  int: "INT",
  sab: "SAB",
  car: "CAR",
});

const MOVEMENT_LABELS = Object.freeze({
  walk: "Desl.",
  fly: "Voo",
  swim: "Natação",
  climb: "Escalada",
  burrow: "Escavação",
});

function toNonNegativeNumber(val) {
  if (val === null || val === undefined || val === "") return null;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

function toPositiveNumber(val) {
  const n = toNonNegativeNumber(val);
  return n !== null && n > 0 ? n : null;
}

function formatTimedDuration(amount, unitKind, rawLabel) {
  if (amount <= 0) {
    return {
      label: rawLabel || "0",
      shortBadge: "0",
      isSceneEnd: false,
      isSustained: false,
      remaining: 0,
      isTimed: true,
      sortOrder: 99,
    };
  }
  const toSortOrder = (equivSeconds) => 100 + Math.min(1_000_000_000, Math.max(0.001, equivSeconds));
  if (unitKind === "seconds") {
    const secs = Math.max(1, Math.ceil(amount));
    const badge = secs >= 3600
      ? `${Math.ceil(secs / 3600)}h`
      : secs >= 60
        ? `${Math.ceil(secs / 60)}m`
        : `${secs}s`;
    return {
      label: rawLabel || badge,
      shortBadge: badge,
      isSceneEnd: false,
      isSustained: false,
      remaining: amount,
      isTimed: true,
      sortOrder: toSortOrder(amount),
    };
  }
  if (unitKind === "minutes") {
    const mins = Math.max(1, Math.ceil(amount));
    const badge = `${mins}m`;
    return {
      label: rawLabel || badge,
      shortBadge: badge,
      isSceneEnd: false,
      isSustained: false,
      remaining: amount * 60,
      isTimed: true,
      sortOrder: toSortOrder(amount * 60),
    };
  }
  if (unitKind === "hours") {
    const hrs = Math.max(1, Math.ceil(amount));
    const badge = `${hrs}h`;
    return {
      label: rawLabel || badge,
      shortBadge: badge,
      isSceneEnd: false,
      isSustained: false,
      remaining: amount * 3600,
      isTimed: true,
      sortOrder: toSortOrder(amount * 3600),
    };
  }
  const rounds = Math.max(1, Math.ceil(amount));
  return {
    label: rawLabel || `${rounds}`,
    shortBadge: rounds > 99 ? "99+" : String(rounds),
    isSceneEnd: false,
    isSustained: false,
    remaining: amount * 6,
    isTimed: true,
    sortOrder: toSortOrder(amount * 6),
  };
}

/**
 * Classify an ActiveEffect using Tormenta20 1.6.7's exact prepareActiveEffectCategories precedence:
 * suppressed -> onuseTemp -> onuse -> inactive -> temporary -> passive.
 */
export function classifyT20Effect(ef) {
  if (ef.isSuppressed) return "suppressed";
  if (ef.system?.onuse && ef.isTemporary) return "onuseTemp";
  if (ef.system?.onuse) return "onuse";
  if (ef.disabled) return "inactive";
  if (ef.isTemporary) return "temporary";
  return "passive";
}

/**
 * Extract ONLY explicit structured duration data (never infer Cena/Sustentada from prose or missing rounds).
 * Preserves live remaining === 0 and normalizes seconds/minutes/hours/rounds for badges and sorting.
 */
export function extractExplicitDuration(ef) {
  const dur = ef.duration ?? {};
  const expiry = String(dur.expiry ?? "");
  const units = String(dur.units ?? "");
  const durType = String(dur.type ?? "");
  const rawLabel = typeof dur.label === "string" && dur.label !== "None" ? dur.label.trim() : "";

  const isSustained = units === "sust" || expiry === "sustained" || Boolean(ef.flags?.tormenta20?.sustained);
  const isSceneEnd = !isSustained && (expiry === "sceneEnd" || units === "scene");

  const liveRemaining = toNonNegativeNumber(dur.remaining);

  if (isSustained) {
    return {
      label: rawLabel || game.i18n.localize("PARAGON.Effects.DurationSustained"),
      shortBadge: "S",
      isSceneEnd: false,
      isSustained: true,
      remaining: liveRemaining,
      isTimed: liveRemaining !== null,
      sortOrder: 2_000_000_000,
    };
  }

  if (isSceneEnd) {
    return {
      label: rawLabel || game.i18n.localize("PARAGON.Effects.DurationScene"),
      shortBadge: "C",
      isSceneEnd: true,
      isSustained: false,
      remaining: null,
      isTimed: false,
      sortOrder: 3_000_000_000,
    };
  }

  if (liveRemaining !== null) {
    const unitKind = durType === "seconds" || units === "seconds"
      ? "seconds"
      : units === "minutes" || units === "hours"
        ? units
        : "rounds";
    return formatTimedDuration(liveRemaining, unitKind, rawLabel);
  }

  const fallbackRounds = toPositiveNumber(dur.rounds) ?? toPositiveNumber(dur.turns);
  if (fallbackRounds !== null) {
    return formatTimedDuration(fallbackRounds, "rounds", rawLabel);
  }

  const fallbackSeconds = toPositiveNumber(dur.seconds);
  if (fallbackSeconds !== null) {
    return formatTimedDuration(fallbackSeconds, "seconds", rawLabel);
  }

  const fallbackValue = toPositiveNumber(dur.value);
  if (fallbackValue !== null && units) {
    const unitKind = units === "seconds" || units === "minutes" || units === "hours" ? units : "rounds";
    return formatTimedDuration(fallbackValue, unitKind, rawLabel);
  }

  return {
    label: rawLabel,
    shortBadge: "",
    isSceneEnd: false,
    isSustained: false,
    remaining: null,
    isTimed: false,
    sortOrder: 4_000_000_000,
  };
}

/**
 * Single eligibility predicate for "Fim de Cena" removal — shared by preview and confirmation.
 */
export function isSceneEndActorEffect(ef, actor) {
  if (!ef || !actor) return false;
  if (ef.parent?.uuid !== actor.uuid || !ef.parent?.isOwner) return false;
  if (ef.isSuppressed || ef.system?.onuse) return false;
  return extractExplicitDuration(ef).isSceneEnd;
}

export const ONUSE_KEY_LABELS = Object.freeze({
  dano: "Dano",
  ataque: "Ataque",
  criticoM: "Margem Crít.",
  criticoX: "Mult. Crít.",
  cd: "CD",
  custo: "Custo PM",
  alcance: "Alcance",
  area: "Área",
  alvo: "Alvo",
  duracao: "Duração",
  execucao: "Execução",
  resistencia: "Resistência",
  passos: "Passos de Dano",
  roll: "Rolagem",
  ignoraRD: "Ignora RD do alvo",
  efeito: "Aplica efeito",
});

const MODIFIER_KEY_LABELS = Object.freeze({
  "system.modificadores.custoPM": "Custo PM",
  "system.modificadores.dano.geral": "Dano",
  "system.modificadores.dano.cac": "Dano CaC",
  "system.modificadores.dano.ad": "Dano Dist.",
  "system.modificadores.dano.mag": "Dano Magia",
  "system.modificadores.dano.alq": "Dano Alq.",
  "system.modificadores.cura.geral": "Cura",
  "system.modificadores.cura.alq": "Cura Alq.",
  "system.modificadores.ataque.geral": "Ataque",
  "system.modificadores.ataque.cac": "Ataque CaC",
  "system.modificadores.ataque.ad": "Ataque Dist.",
  "system.modificadores.pericias.geral": "Perícias",
  "system.modificadores.pericias.resistencia": "Resistências",
  "system.modificadores.pericias.ataque": "Perícias de Ataque",
  "system.modificadores.pericias.semataque": "Perícias",
  "system.modificadores.atributos.geral": "Testes de Atributo",
  "system.modificadores.atributos.fisicos": "Atributos Físicos",
  "system.modificadores.atributos.mentais": "Atributos Mentais",
});

const DAMAGE_TAG_FALLBACK = Object.freeze({
  aci: "Ácido",
  cor: "Corte",
  dano: "Dano",
  ele: "Eletricidade",
  ess: "Essência",
  fog: "Fogo",
  fri: "Frio",
  imp: "Impacto",
  luz: "Luz",
  magia: "Magia",
  per: "Perfuração",
  psi: "Psíquico",
  tre: "Trevas",
  ven: "Veneno",
});

const DEFAULT_HUMANIZE_FALLBACK = Object.freeze({
  "PARAGON.Header.Defense": "Defesa",
  "PARAGON.Header.PV": "PV",
  "PARAGON.Header.PM": "PM",
  "PARAGON.Tooltip.ArmorPenalty": "Penalidade",
  "PARAGON.Skills.Trained": "Treinado",
  "PARAGON.HeroSummary.Attack": "Ataque",
  "PARAGON.HeroSummary.BaseDamage": "Dano",
});

function defaultHumanizeLocalize(key) {
  const fn = globalThis.game?.i18n?.localize;
  if (typeof fn === "function") return fn.call(globalThis.game.i18n, key);
  return Object.hasOwn(DEFAULT_HUMANIZE_FALLBACK, key) ? DEFAULT_HUMANIZE_FALLBACK[key] : key;
}

export function humanizeChangeKey(key, { localize, skillLabels, damageTypeLabels } = {}) {
  const loc = typeof localize === "function" ? localize : defaultHumanizeLocalize;
  const k = String(key ?? "").trim();
  if (!k) return "";
  if (Object.hasOwn(ONUSE_KEY_LABELS, k)) return ONUSE_KEY_LABELS[k];
  if (Object.hasOwn(MODIFIER_KEY_LABELS, k)) return MODIFIER_KEY_LABELS[k];

  if (k === "system.attributes.defesa.pda" || k === "pda") {
    return loc("PARAGON.Tooltip.ArmorPenalty");
  }
  if (k.startsWith("system.attributes.defesa") || k === "defesa") {
    return loc("PARAGON.Header.Defense");
  }
  if (k.startsWith("system.attributes.pv")) return loc("PARAGON.Header.PV");
  if (k.startsWith("system.attributes.pm")) return loc("PARAGON.Header.PM");
  if (k.startsWith("system.attributes.cd")) return "CD";
  if (k.startsWith("system.attributes.carga") || k === "carga" || k.startsWith("carga.")) return "Carga";
  if (k.startsWith("system.attributes.iniciativa") || k === "iniciativa") return "Iniciativa";
  if (k.startsWith("system.attributes.conjuracao")) return "CD Magia";
  if (k === "system.attributes.treino") return "Bônus de Treino";
  if (k === "system.tracos.tamanho") return "Tamanho";
  if (k.startsWith("system.tracos.sentidos")) return "Sentidos";
  if (k.startsWith("system.tracos.ic")) return "Imunidade a Condições";
  if (k.startsWith("system.tracos.idiomas")) return "Idiomas";
  if (k === "system.detalhes.deslocamento") return "Deslocamento";

  const modAttrMatch = k.match(/^system\.modificadores\.atributos\.([a-z]+)$/);
  if (modAttrMatch) {
    const code = modAttrMatch[1];
    return `Testes ${Object.hasOwn(ABILITY_SHORT, code) ? ABILITY_SHORT[code] : code.toUpperCase()}`;
  }

  const modSkillAttrMatch = k.match(/^system\.modificadores\.pericias\.atr\.([a-z]+)$/);
  if (modSkillAttrMatch) {
    const code = modSkillAttrMatch[1];
    return `Perícias (${Object.hasOwn(ABILITY_SHORT, code) ? ABILITY_SHORT[code] : code.toUpperCase()})`;
  }

  const moveMatch = k.match(/^system\.attributes\.movement\.([a-z]+)/);
  if (moveMatch) {
    const code = moveMatch[1];
    return Object.hasOwn(MOVEMENT_LABELS, code) ? MOVEMENT_LABELS[code] : code;
  }

  const attrMatch = k.match(/^(?:system\.)?atributos\.([a-z]+)/);
  if (attrMatch) {
    const code = attrMatch[1];
    return Object.hasOwn(ABILITY_SHORT, code) ? ABILITY_SHORT[code] : code.toUpperCase();
  }

  const skillMatch = k.match(/^(?:system\.)?pericias\.([a-z0-9_]+)(?:\.([a-z]+))?/);
  if (skillMatch) {
    const skKey = skillMatch[1];
    const periciasCfg = skillLabels ?? globalThis.CONFIG?.T20?.pericias;
    const cfgEntry = periciasCfg && Object.hasOwn(periciasCfg, skKey) ? periciasCfg[skKey] : null;
    const cfgLabel = typeof cfgEntry === "string" ? cfgEntry : cfgEntry?.label ?? null;
    const skName = typeof cfgLabel === "string" ? loc(cfgLabel) : skKey.toUpperCase();
    if (skillMatch[2] === "treinado") return `${skName} (${loc("PARAGON.Skills.Trained")})`;
    return skName;
  }

  const resMatch = k.match(/^system\.tracos\.resistencias\.([a-z]+)/);
  if (resMatch) {
    const code = resMatch[1];
    const dmgTypes = damageTypeLabels ?? globalThis.CONFIG?.T20?.damageTypes;
    const dmgCfg = dmgTypes && Object.hasOwn(dmgTypes, code) ? dmgTypes[code] : null;
    const dmgLabel = typeof dmgCfg === "string"
      ? loc(dmgCfg)
      : (Object.hasOwn(DAMAGE_TAG_FALLBACK, code) ? DAMAGE_TAG_FALLBACK[code] : code);
    return code === "dano" ? "RD" : `RD ${dmgLabel}`;
  }

  if (k.startsWith("system.modificadores.ataque")) return loc("PARAGON.HeroSummary.Attack");
  if (k.startsWith("system.modificadores.dano")) return loc("PARAGON.HeroSummary.BaseDamage");

  const parts = k.split(".");
  return parts.slice(-2).join(".");
}

function humanizeDamageTags(raw) {
  return raw.replace(/\s*\[([a-z]+)\]/gi, (_, code) => {
    const lower = code.toLowerCase();
    const dmgTypes = CONFIG.T20?.damageTypes;
    const cfg = dmgTypes && Object.hasOwn(dmgTypes, lower) ? dmgTypes[lower] : null;
    const name = typeof cfg === "string"
      ? game.i18n.localize(cfg)
      : (Object.hasOwn(DAMAGE_TAG_FALLBACK, lower) ? DAMAGE_TAG_FALLBACK[lower] : null);
    return name ? ` (${name})` : ` [${code}]`;
  }).trim();
}

function formatChangeValue(change) {
  const raw = String(change?.value ?? "").trim();
  if (!raw) return "";
  const formatted = humanizeDamageTags(raw);
  const mode = change?.mode ?? change?.type;
  const num = Number(raw);
  const isAdd = mode === CONST.ACTIVE_EFFECT_MODES?.ADD || mode === "add" || mode === 2;
  const isMul = mode === CONST.ACTIVE_EFFECT_MODES?.MULTIPLY || mode === "multiply" || mode === 1;
  const isOverride = mode === CONST.ACTIVE_EFFECT_MODES?.OVERRIDE || mode === "override" || mode === 5;

  if (isAdd) {
    if (Number.isFinite(num)) {
      if (num === 0) return "";
      return num > 0 ? `+${num}` : `${num}`;
    }
    return formatted.startsWith("+") || formatted.startsWith("-") ? formatted : `+${formatted}`;
  }
  if (isMul) return `×${formatted}`;
  if (isOverride) {
    if (raw === "true") return "✓";
    if (raw === "false") return "✕";
    return `=${formatted}`;
  }
  return formatted;
}

/**
 * Format an effect's mechanical changes (reading both Foundry `changes` and T20 `system.changes`).
 */
export function formatEffectChanges(ef) {
  const rawChanges = [
    ...(Array.isArray(ef?.changes) ? ef.changes : []),
    ...(Array.isArray(ef?.system?.changes) ? ef.system.changes : []),
  ];
  const seen = new Set();
  const out = [];
  for (const ch of rawChanges) {
    const dedupe = `${ch?.key ?? ""}|${ch?.mode ?? ch?.type ?? ""}|${ch?.value ?? ""}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    const label = humanizeChangeKey(ch?.key);
    const val = formatChangeValue(ch);
    if (!label || !val) continue;
    const isMove = String(ch?.key ?? "").startsWith("system.attributes.movement.");
    const mode = ch?.mode ?? ch?.type;
    const isMul = mode === CONST.ACTIVE_EFFECT_MODES?.MULTIPLY || mode === "multiply" || mode === 1;
    const suffix = isMove && !isMul && Number.isFinite(Number(ch?.value)) ? "m" : "";
    out.push(`${label} ${val}${suffix}`.trim());
  }
  return out;
}

function resolveEffectSourceName(ef, actor) {
  if (ef.parent?.documentName === "Item") return ef.parent.name || "";
  if (typeof ef.sourceName === "string" && ef.sourceName && ef.sourceName !== "None") {
    return ef.sourceName;
  }
  if (ef.parent?.uuid === actor?.uuid) return actor.name || "";
  return "";
}

function resolveOnUseCost(ef) {
  const costLabel = ef.system?.abilityUse?.costLabel;
  if (typeof costLabel === "string" && costLabel.trim()) return costLabel.trim();
  const rawCost = ef.system?.abilityUse?.custo ?? ef.system?.custo ?? ef.flags?.tormenta20?.custo;
  if (rawCost === null || rawCost === undefined || rawCost === "") return "";
  const cost = Number(rawCost);
  if (Number.isFinite(cost) && cost !== 0) {
    return cost > 0 ? `+${cost} PM` : `${cost} PM`;
  }
  return "";
}

/**
 * Build the single shared read model for Token Stage (Glance), Combat (Act), and Effects Tab (Manage).
 * Reads actor.allApplicableEffects() (preserving parent, UUID, and synthetic token actor identity)
 * and classifies strictly by Tormenta20 1.6.7's prepareActiveEffectCategories precedence.
 */
export function buildEffectsModel(actor, { editable = true } = {}) {
  const seen = new Set();
  const entries = [];

  for (const ef of actor.allApplicableEffects()) {
    if (!ef || !ef.uuid || seen.has(ef.uuid)) continue;
    seen.add(ef.uuid);

    const t20Category = classifyT20Effect(ef);
    const duration = extractExplicitDuration(ef);
    const isFromItem = ef.parent?.documentName === "Item";
    const isDirectActor = ef.parent?.uuid === actor.uuid;
    const parentWritable = Boolean(editable && ef.parent?.isOwner);
    const statuses = ef.statuses instanceof Set ? [...ef.statuses] : [];
    const isOverburdenedOnly = statuses.length === 1 && statuses[0] === "sobrecarregado";
    if (isOverburdenedOnly) continue;

    const isCondition = statuses.length > 0;
    const isOnUse = t20Category === "onuse" || t20Category === "onuseTemp";
    const visualSection = t20Category === "temporary"
      ? "active"
      : isOnUse
        ? "onuse"
        : t20Category === "passive"
          ? "passive"
          : "inactive";

    const changes = formatEffectChanges(ef);
    const sourceName = resolveEffectSourceName(ef, actor);
    const pmCost = isOnUse ? resolveOnUseCost(ef) : "";
    const name = String(ef.name || game.i18n.localize("PARAGON.Effects.Unnamed")).trim();

    entries.push({
      id: ef.id,
      uuid: ef.uuid,
      name,
      img: ef.img || (isOnUse ? "icons/svg/upgrade.svg" : "icons/svg/aura.svg"),
      t20Category,
      visualSection,
      disabled: Boolean(ef.disabled),
      suppressed: Boolean(ef.isSuppressed),
      isTemporary: Boolean(ef.isTemporary),
      isOnUse,
      isOnUseTemp: t20Category === "onuseTemp",
      alwaysApply: isOnUse && !ef.disabled && Boolean(ef.system?.abilityUse?.automatic),
      isCondition,
      statuses,
      isFromItem,
      isDirectActor,
      parentUuid: ef.parent?.uuid || "",
      sourceName,
      duration,
      pmCost,
      changes,
      changesPreview: changes.slice(0, 3),
      extraChangesCount: Math.max(0, changes.length - 3),
      canToggle: !ef.isSuppressed && parentWritable,
      canEdit: parentWritable,
      canDelete: isDirectActor && parentWritable,
      canOpenSource: isFromItem && Boolean(ef.parent),
      _sceneEndActor: isSceneEndActorEffect(ef, actor),
    });
  }

  const sortAlpha = (a, b) => a.name.localeCompare(b.name, "pt-BR") || a.uuid.localeCompare(b.uuid);
  const sortActive = (a, b) => (
    Number(b.isCondition) - Number(a.isCondition)
    || a.duration.sortOrder - b.duration.sortOrder
    || sortAlpha(a, b)
  );

  const active = entries.filter((e) => e.visualSection === "active").sort(sortActive);
  const onuse = entries.filter((e) => e.visualSection === "onuse").sort(
    (a, b) => Number(b.isOnUseTemp) - Number(a.isOnUseTemp) || Number(b.alwaysApply) - Number(a.alwaysApply) || sortAlpha(a, b),
  );
  const passive = entries.filter((e) => e.visualSection === "passive").sort(sortAlpha);
  const inactive = entries.filter((e) => e.visualSection === "inactive").sort(
    (a, b) => Number(a.suppressed) - Number(b.suppressed) || sortAlpha(a, b),
  );

  const sustainedEffects = active.filter((e) => e.duration.isSustained);
  const hasSustainingStatus = Boolean(actor.statuses?.has("sustentando"));
  const sustainedCount = Math.max(sustainedEffects.length, hasSustainingStatus ? 1 : 0);
  const sceneEndActorEffects = entries.filter((e) => e._sceneEndActor && e.canDelete);
  const sceneEndItemEffectCount = entries.filter((e) => e.isFromItem && !e.suppressed && !e.isOnUse && e.duration.isSceneEnd).length;
  const hasTimedEffects = active.some((e) => e.duration.isTimed);

  return {
    all: entries,
    sections: {
      active,
      onuse,
      passive,
      inactive,
    },
    counts: {
      total: entries.length,
      active: active.length,
      onuse: onuse.length,
      passive: passive.length,
      inactive: inactive.length,
    },
    sustainedEffects,
    sustainedCount,
    hasSustainedReminder: sustainedCount > 0,
    hasTimedEffects,
    sceneEndActorEffects,
    sceneEndItemEffectCount,
    hasSceneEndEffects: sceneEndActorEffects.length > 0,
  };
}

/**
 * Project the Token Stage Glance rail directly from the shared effects model + actor.statuses.
 * Urgency order: conditions first (angular frame) -> active temporary effects by soonest expiry
 * -> Sustained -> Scene -> other, with deterministic name + uuid tiebreak.
 */
export function buildStageGlanceEntries(actor, effectsModel) {
  const statuses = actor.statuses ?? new Set();
  const statusList = Array.isArray(CONFIG.statusEffects)
    ? CONFIG.statusEffects
    : Object.values(CONFIG.statusEffects ?? {});
  const statusMap = new Map();
  for (const st of statusList) {
    if (st?.id) statusMap.set(st.id, st);
  }

  const conditionIcons = [];
  const seenStatusIds = new Set();
  for (const id of statuses) {
    if (id === "sobrecarregado") continue;
    const cfg = statusMap.get(id);
    if (!cfg) continue;
    seenStatusIds.add(id);
    const label = game.i18n.localize(cfg.name || cfg.label || id);
    const matchingEff = effectsModel.sections.active.find((e) => e.statuses.includes(id));
    conditionIcons.push({
      id,
      uuid: matchingEff?.uuid || `status:${id}`,
      navType: "status",
      navId: id,
      effectUuid: matchingEff?.uuid || "",
      label,
      tooltip: esc(matchingEff?.duration?.label ? `${label} (${matchingEff.duration.label})` : label),
      shortBadge: matchingEff?.duration?.shortBadge || "",
      img: cfg.img || cfg.icon || "icons/svg/aura.svg",
      isCondition: true,
      isEffect: false,
      sortOrder: 0,
    });
  }
  conditionIcons.sort((a, b) => a.label.localeCompare(b.label, "pt-BR") || a.uuid.localeCompare(b.uuid));

  const effectIcons = [];
  for (const entry of effectsModel.sections.active) {
    if (entry.statuses.length > 0 && entry.statuses.every((id) => id === "sobrecarregado" || seenStatusIds.has(id))) {
      continue;
    }
    const fullLabel = entry.duration.label ? `${entry.name} (${entry.duration.label})` : entry.name;
    effectIcons.push({
      id: entry.id,
      uuid: entry.uuid,
      navType: "effect",
      navId: entry.uuid,
      effectUuid: entry.uuid,
      label: fullLabel,
      tooltip: esc(fullLabel),
      shortBadge: entry.duration.shortBadge,
      img: entry.img,
      isCondition: false,
      isEffect: true,
      sortOrder: entry.duration.sortOrder,
    });
  }
  effectIcons.sort((a, b) => (
    a.sortOrder - b.sortOrder
    || a.label.localeCompare(b.label, "pt-BR")
    || a.uuid.localeCompare(b.uuid)
  ));

  const combined = [...conditionIcons, ...effectIcons];
  const MAX_STAGE_ICONS = 6;
  const statusIcons = combined.slice(0, MAX_STAGE_ICONS);
  const extraEntries = combined.slice(MAX_STAGE_ICONS);
  const extraStatusCount = extraEntries.length;
  const extraStatusLabel = extraEntries.map((st) => st.label).join(", ");
  const extraStatusTooltip = esc(extraStatusLabel);
  const extraHasEffects = extraEntries.some((st) => st.navType === "effect" || Boolean(st.effectUuid));
  const extraNavTarget = extraHasEffects ? "effects" : "combat";

  return {
    statusIcons,
    extraStatusCount,
    extraStatusLabel,
    extraStatusTooltip,
    extraNavTarget,
  };
}

/**
 * Build a rich Clay & Ember pinnable/scrollable tooltip HTML card for an ActiveEffect
 * using Paragon's canonical `.pg-tt-*` tooltip classes.
 */
export async function buildEffectTooltipHTML(effect, actor, { sheetId = "" } = {}) {
  const t20Cat = classifyT20Effect(effect);
  const duration = extractExplicitDuration(effect);
  const sourceName = resolveEffectSourceName(effect, actor);
  const changes = formatEffectChanges(effect);
  const isOnUse = t20Cat === "onuse" || t20Cat === "onuseTemp";
  const pmCost = isOnUse ? resolveOnUseCost(effect) : "";

  const categoryLabels = {
    temporary: "PARAGON.Effects.Category.temporary",
    onuse: "PARAGON.Effects.Category.onuse",
    onuseTemp: "PARAGON.Effects.Category.onuseTemp",
    passive: "PARAGON.Effects.Category.passive",
    inactive: "PARAGON.Effects.Category.inactive",
    suppressed: "PARAGON.Effects.Category.suppressed",
  };
  const catLabel = game.i18n.localize(categoryLabels[t20Cat] || "PARAGON.Effects.Category.passive");
  const subtitleParts = [catLabel];
  if (sourceName && sourceName !== actor?.name) subtitleParts.push(sourceName);
  if (pmCost) subtitleParts.push(pmCost);

  const metrics = [];
  if (duration.label) {
    metrics.push({ label: game.i18n.localize("PARAGON.Tooltip.Duration"), value: duration.label });
  }
  if (effect.isSuppressed) {
    metrics.push({
      label: game.i18n.localize("PARAGON.Effects.StatusLabel"),
      value: game.i18n.localize("PARAGON.Effects.Category.suppressed"),
    });
  } else if (isOnUse) {
    metrics.push({
      label: game.i18n.localize("PARAGON.Effects.AlwaysApply"),
      value: !effect.disabled && effect.system?.abilityUse?.automatic
        ? game.i18n.localize("Yes")
        : game.i18n.localize("No"),
    });
  }

  let descHTML = "";
  const rawDesc = typeof effect.description === "string" ? effect.description : "";
  if (rawDesc.trim()) {
    const TextEditorImpl = foundry.applications?.ux?.TextEditor?.implementation ?? globalThis.TextEditor;
    if (TextEditorImpl?.enrichHTML) {
      try {
        descHTML = await TextEditorImpl.enrichHTML(rawDesc, {
          async: true,
          relativeTo: effect,
          secrets: Boolean(actor?.isOwner),
        });
      } catch {
        descHTML = "";
      }
    }
  }

  const metricsHTML = metrics.length
    ? `<div class="pg-tt-metrics">${metrics
      .map((m) => `<div class="pg-tt-metric"><small>${esc(m.label)}</small><strong>${esc(m.value)}</strong></div>`)
      .join("")}</div>`
    : "";

  const tagsHTML = changes.length
    ? `<div class="pg-tt-tags">${changes.map((ch) => `<span class="pg-tt-tag">${esc(ch)}</span>`).join("")}</div>`
    : "";

  const bodyHTML = descHTML
    ? `<div class="pg-tt-desc-wrap">
        <div class="pg-tt-desc">${descHTML}</div>
      </div>`
    : "";

  const sheetAttr = sheetId ? ` data-paragon-sheet="${esc(sheetId)}"` : "";
  const pinHint = game.i18n.localize("PARAGON.Effects.TooltipPinHint");

  return `<div class="pg-tt-card"${sheetAttr}>
    <header class="pg-tt-head">
      <img class="pg-tt-icon" src="${esc(effect.img || "icons/svg/aura.svg")}" alt="" />
      <div class="pg-tt-titles">
        <div class="pg-tt-name-row">
          <strong class="pg-tt-name">${esc(effect.name)}</strong>
        </div>
        <span class="pg-tt-sub">${esc(subtitleParts.join(" · "))}</span>
      </div>
    </header>
    ${metricsHTML}
    ${tagsHTML}
    ${bodyHTML}
    <footer class="pg-tt-foot">${esc(pinHint)}</footer>
  </div>`;
}

/**
 * Create a new ActiveEffect on the actor via Tormenta20's native ActiveEffectWizard
 * (or directly via native sheet when directSheet=true or wizard is unavailable).
 */
export async function openActiveEffectWizard(actor, sectionType = "temporary", { directSheet = false } = {}) {
  const isOnUse = sectionType === "onuse" || sectionType === "onuseTemp";
  const isTemp = sectionType === "temporary" || sectionType === "onuseTemp";

  const effectData = {
    name: game.i18n.localize("PARAGON.Effects.NewName"),
    img: isOnUse ? "icons/svg/upgrade.svg" : "icons/svg/aura.svg",
    origin: actor.uuid,
    tint: "#FFFFFF",
    transfer: false,
    system: {
      onuse: isOnUse,
    },
    duration: {
      units: isTemp ? "rounds" : null,
      expiry: isTemp ? "sceneEnd" : null,
    },
    disabled: sectionType === "inactive",
  };

  const WizardCls = globalThis.tormenta20?.applications?.ActiveEffectWizard
    ?? game.tormenta20?.applications?.ActiveEffectWizard;

  if (!directSheet && typeof WizardCls === "function") {
    try {
      return await new WizardCls(actor, effectData).render({ force: true });
    } catch (err) {
      ui.notifications?.error(err?.message || String(err));
      return null;
    }
  }

  return actor.createEmbeddedDocuments("ActiveEffect", [effectData], { renderSheet: true });
}
