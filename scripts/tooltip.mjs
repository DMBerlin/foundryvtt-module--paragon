import { MODULE_ID } from "./constants.mjs";
import { buildItemBreakdownModel, SUPPORTED_BREAKDOWN_ITEM_TYPES } from "./item-breakdown.mjs";

const esc = (str) => foundry.utils.escapeHTML(String(str ?? ""));

function localizeConfig(map, key) {
  if (!key) return "";
  const entry = map?.[key];
  if (typeof entry === "string") return game.i18n.localize(entry);
  if (entry?.label) return game.i18n.localize(entry.label);
  return String(key);
}

function getItemSubtitle(item) {
  const t20 = CONFIG.T20 ?? {};
  const sys = item.system ?? {};
  const labels = item.labels ?? {};
  const parts = [];

  if (item.type === "arma") {
    parts.push(game.i18n.localize("PARAGON.Tooltip.Types.arma"));
    if (sys.empunhadura) parts.push(localizeConfig(t20.weaponWieldingTypes, sys.empunhadura));
    if (sys.proposito) parts.push(localizeConfig(t20.weaponPurposeTypes, sys.proposito));
  } else if (item.type === "equipamento") {
    parts.push(game.i18n.localize("PARAGON.Tooltip.Types.equipamento"));
    if (sys.tipo) parts.push(localizeConfig(t20.armorTypes, sys.tipo));
  } else if (item.type === "consumivel") {
    parts.push(game.i18n.localize("PARAGON.Tooltip.Types.consumivel"));
    const tipoChoices = item.system?.schema?.fields?.tipo?.choices;
    if (sys.tipo) parts.push(localizeConfig(tipoChoices ?? {}, sys.tipo));
    if (typeof sys.subtipo === "string" && sys.subtipo.trim()) parts.push(sys.subtipo.trim());
  } else if (item.type === "tesouro") {
    parts.push(game.i18n.localize("PARAGON.Tooltip.Types.tesouro"));
  } else if (item.type === "poder") {
    parts.push(game.i18n.localize("PARAGON.Tooltip.Types.poder"));
    if (labels.tipo) parts.push(labels.tipo);
    if (labels.subtipo) parts.push(labels.subtipo);
  } else if (item.type === "magia") {
    const circle = Number(sys.circulo) || 1;
    parts.push(`${circle}º ${game.i18n.localize("PARAGON.Spells.Circle")}`);
    if (labels.escola) parts.push(labels.escola);
    else if (sys.escola) parts.push(localizeConfig(t20.spellSchools, sys.escola));
    if (labels.tipo) parts.push(labels.tipo);
  } else {
    parts.push(item.type);
  }

  return parts.filter(Boolean).join(" · ");
}

function getItemMetrics(item, { stackSpaces, weaponStats }) {
  const t20 = CONFIG.T20 ?? {};
  const sys = item.system ?? {};
  const labels = item.labels ?? {};
  const metrics = [];

  if (item.type === "arma") {
    if (weaponStats?.attackBonus && weaponStats.attackBonus !== "—") {
      metrics.push({ label: game.i18n.localize("PARAGON.HeroSummary.AttackBonus"), value: weaponStats.attackBonus });
    }
    if (weaponStats?.damage && weaponStats.damage !== "—") {
      metrics.push({ label: game.i18n.localize("PARAGON.HeroSummary.BaseDamage"), value: weaponStats.damage });
    }
    if (weaponStats?.critical) {
      metrics.push({ label: game.i18n.localize("PARAGON.HeroSummary.Critical"), value: weaponStats.critical });
    }
    if (labels.range) {
      metrics.push({ label: game.i18n.localize("PARAGON.Tooltip.Range"), value: labels.range });
    } else if (sys.alcance && sys.alcance !== "none") {
      metrics.push({ label: game.i18n.localize("PARAGON.Tooltip.Range"), value: localizeConfig(t20.distanceUnits, sys.alcance) });
    }
  } else if (item.type === "equipamento") {
    const defVal = Number(sys.armadura?.value) || 0;
    const penVal = Number(sys.armadura?.penalidade) || 0;
    if (defVal > 0) {
      metrics.push({ label: game.i18n.localize("PARAGON.Header.Defense"), value: `+${defVal}` });
    }
    if (penVal !== 0) {
      metrics.push({ label: game.i18n.localize("PARAGON.Tooltip.ArmorPenalty"), value: `${penVal}` });
    }
  } else if (item.type === "consumivel" || item.type === "poder" || item.type === "magia") {
    const execText = labels.ativacao
      || (sys.ativacao?.execucao ? localizeConfig(t20.abilityActivationTypes, sys.ativacao.execucao) : "");
    if (execText) {
      metrics.push({ label: game.i18n.localize("PARAGON.Tooltip.Execution"), value: execText });
    }
    const cost = Number(sys.ativacao?.custo) || 0;
    if (cost > 0) {
      metrics.push({ label: game.i18n.localize("PARAGON.Header.PM"), value: `${cost} PM` });
    }
    const rangeText = labels.range
      || (sys.alcance && sys.alcance !== "none" ? localizeConfig(t20.distanceUnits, sys.alcance) : "");
    if (rangeText) {
      metrics.push({ label: game.i18n.localize("PARAGON.Tooltip.Range"), value: rangeText });
    }
    const durText = labels.duration
      || (sys.duracao?.units && sys.duracao.units !== "none"
        ? `${sys.duracao.value ? `${sys.duracao.value} ` : ""}${localizeConfig(t20.timePeriods, sys.duracao.units)}`
        : "");
    if (durText) {
      metrics.push({ label: game.i18n.localize("PARAGON.Tooltip.Duration"), value: durText });
    }
    if (item.type === "magia") {
      if (sys.alvo) {
        metrics.push({ label: game.i18n.localize("PARAGON.Tooltip.Target"), value: sys.alvo });
      } else if (sys.area) {
        metrics.push({ label: game.i18n.localize("PARAGON.Tooltip.Area"), value: sys.area });
      }
      if (sys.resistencia?.txt) {
        const cdTxt = Number(sys.resistencia?.cd) > 0 ? ` (CD ${sys.resistencia.cd})` : "";
        metrics.push({ label: game.i18n.localize("PARAGON.Tooltip.Save"), value: `${sys.resistencia.txt}${cdTxt}` });
      }
    }
  }

  if (["arma", "equipamento", "consumivel", "tesouro"].includes(item.type)) {
    const qty = Number(sys.qtd) || 0;
    if (qty > 0) {
      metrics.push({ label: game.i18n.localize("PARAGON.Inventory.TooltipQty"), value: String(qty) });
    }
    metrics.push({ label: game.i18n.localize("PARAGON.Inventory.TooltipSpaces"), value: String(stackSpaces) });

    const price = Number(sys.preco) || 0;
    if (price > 0) {
      metrics.push({ label: game.i18n.localize("PARAGON.Tooltip.Price"), value: `T$ ${price}` });
    }
  }

  return metrics;
}

const WEAPON_PROP_FALLBACKS = {
  duasmaos: "Duas Mãos",
  umamao: "Uma Mão",
  leve: "Leve",
  dupla: "Dupla",
};

function getWeaponPropertyTags(item) {
  if (item.type !== "arma") return [];
  const props = item.system?.propriedades ?? {};
  const labels = CONFIG.T20?.weaponProperties ?? {};
  const tags = [];
  const seen = new Set();
  for (const [key, active] of Object.entries(props)) {
    if (!active) continue;
    let label = labels[key] ? localizeConfig(labels, key) : "";
    if (!label) {
      const lower = String(key).toLowerCase();
      label = WEAPON_PROP_FALLBACKS[lower]
        ?? String(key)
          .replace(/([a-z])([A-Z])/g, "$1 $2")
          .replace(/^./, (c) => c.toUpperCase());
    }
    const norm = label
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    tags.push(label);
  }
  return tags;
}

function buildItemFactsHTML(facts) {
  const parts = [];
  if (facts.qty > 0) {
    parts.push(`<span><small>${esc(game.i18n.localize("PARAGON.ItemBreakdown.FactsQty"))}</small> <strong>${esc(facts.qty)}</strong></span>`);
  }
  const spacesLabel = facts.qty > 1 && facts.unitSpaces > 0 && facts.stackSpaces !== facts.unitSpaces
    ? `${facts.stackSpaces} (${facts.unitSpaces}/${esc(game.i18n.localize("PARAGON.ItemBreakdown.FactsUnitPrice"))})`
    : String(facts.stackSpaces);
  parts.push(`<span><small>${esc(game.i18n.localize("PARAGON.ItemBreakdown.FactsSpaces"))}</small> <strong>${esc(spacesLabel)}</strong></span>`);
  if (facts.unitPrice > 0) {
    parts.push(`<span><small>${esc(game.i18n.localize("PARAGON.Tooltip.Price"))}</small> <strong>T$ ${esc(facts.unitPrice)}</strong> <small>${esc(game.i18n.localize("PARAGON.ItemBreakdown.FactsUnitPrice"))}</small></span>`);
  }
  return `<div class="pg-tt-facts">${parts.join('<span class="pg-tt-facts-sep" aria-hidden="true">·</span>')}</div>`;
}

function buildBreakdownRowHTML(row, { isPinned }) {
  const diagBadges = (row.diagnostics ?? [])
    .map((d) => `<span class="pg-tt-eff-pill is-warn">${esc(d.label)}</span>`)
    .join("");

  let statePills = "";
  if (row.actorState === "onuse" && row.onUseMeta) {
    const m = row.onUseMeta;
    const selClass = m.selectionMode === "optional" ? "is-muted" : "is-onuse";
    statePills += `<span class="pg-tt-eff-pill ${selClass}">${esc(m.selectionLabel)}</span>`;
    if (m.costLabel) {
      statePills += `<span class="pg-tt-eff-pill is-cost">${esc(m.costLabel)}</span>`;
    }
  } else if (row.actorStateLabel) {
    const cls = row.actorState === "active"
      ? "is-active"
      : (row.actorState === "suppressed" || row.actorState === "unowned_suppressed")
        ? "is-suppressed"
        : "is-muted";
    statePills += `<span class="pg-tt-eff-pill ${cls}">${esc(row.actorStateLabel)}</span>`;
  }

  // Show use-card chip only when it adds distinct information (conditional card, or non-active-passive effect)
  const showCardChip = Boolean(row.useCardLabel) && (
    row.useCardState === "conditional"
    || row.actorState !== "active"
  );
  if (showCardChip) {
    statePills += `<span class="pg-tt-eff-pill is-card">${esc(row.useCardLabel)}</span>`;
  }

  let detailHtml = "";
  if (!isPinned) {
    const summaryBits = [];
    if (row.hoverChangeSummary) summaryBits.push(row.hoverChangeSummary);
    else if (row.emptyNote) summaryBits.push(row.emptyNote);
    if (row.onUseMeta?.targetSummary) summaryBits.push(row.onUseMeta.targetSummary);
    if (summaryBits.length) {
      detailHtml = `<div class="pg-tt-eff-summary">${esc(summaryBits.join(" · "))}</div>`;
    }
  } else {
    const lines = [];
    if (row.onUseMeta?.targetSummary) {
      lines.push(`<div class="pg-tt-eff-scope">${esc(row.onUseMeta.targetSummary)}</div>`);
    }
    for (const ch of row.changes ?? []) {
      const polCls = ch.polarity === "better" ? "is-better" : (ch.polarity === "worse" ? "is-worse" : "");
      const noteTxt = ch.notes?.length ? `<span class="pg-tt-eff-note">· ${esc(ch.notes.join("; "))}</span>` : "";
      lines.push(
        `<div class="pg-tt-eff-change ${polCls}"><span>${esc(ch.label)}</span><strong>${esc(ch.valueText)}</strong>${noteTxt}</div>`,
      );
    }
    if (row.statuses?.length) {
      lines.push(`<div class="pg-tt-eff-note">${esc(row.statuses.join(", "))}</div>`);
    }
    if (row.emptyNote) {
      lines.push(`<div class="pg-tt-eff-note">${esc(row.emptyNote)}</div>`);
    }
    for (const n of row.onUseMeta?.notes ?? []) {
      lines.push(`<div class="pg-tt-eff-note">${esc(n)}</div>`);
    }
    if (lines.length) {
      detailHtml = `<div class="pg-tt-eff-details">${lines.join("")}</div>`;
    }
  }

  const catCls = `is-${esc(row.category || "custom")}`;
  return `
    <div class="pg-tt-eff-row ${catCls}${row.diagnostics?.length ? " has-diag" : ""}">
      <div class="pg-tt-eff-head">
        <span class="pg-tt-eff-title"><i class="${esc(row.icon)}" aria-hidden="true"></i><strong>${esc(row.displayTitle)}</strong></span>
        <span class="pg-tt-eff-pills">${diagBadges}${statePills}</span>
      </div>
      ${detailHtml}
    </div>
  `;
}

function buildBreakdownCardHTML({
  item,
  model,
  subtitle,
  equipped,
  propTags,
  enrichedDescription,
  action,
  sheetId,
  mode,
}) {
  const isPinned = mode === "pinned";
  const badgeText = model.equipmentMeta?.baseIgnored
    ? game.i18n.localize("PARAGON.ItemBreakdown.BaseIgnored")
    : equipped
      ? game.i18n.localize("PARAGON.Combat.Equipped")
      : "";
  const badgeCls = model.equipmentMeta?.baseIgnored ? "pg-tt-badge is-warn" : "pg-tt-badge";
  const equippedBadge = badgeText ? `<span class="${badgeCls}">${esc(badgeText)}</span>` : "";

  const displayDiags = isPinned ? model.diagnostics : (model.hoverDiagnostics ?? model.diagnostics.slice(0, 2));
  const diagsHtml = displayDiags.length
    ? `<div class="pg-tt-item-diags">${displayDiags
        .map((d) => {
          const text = d.source ? `${d.source}: ${d.label}` : d.label;
          return `<div class="pg-tt-item-diag is-${esc(d.severity || "warning")}"><i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i><span>${esc(text)}</span></div>`;
        })
        .join("")}</div>`
    : "";

  const metricNotes = [];
  for (const m of model.metrics) {
    const list = isPinned ? (m.notes ?? []) : (m.notes ?? []).slice(0, 1);
    for (const n of list) {
      if (n && !metricNotes.includes(n)) metricNotes.push(n);
    }
  }
  const metricsNotesHtml = metricNotes.length
    ? `<div class="pg-tt-metrics-notes">${metricNotes.map((n) => `<span class="pg-tt-metric-note">${esc(n)}</span>`).join("")}</div>`
    : "";

  const metricsHtml = model.metrics.length
    ? `<div class="pg-tt-metrics-wrap">
        <div class="pg-tt-metrics">${model.metrics
          .map((m) => {
            const polCls = m.polarity === "better" ? " is-better" : (m.polarity === "worse" ? " is-worse" : "");
            return `<div class="pg-tt-metric${polCls}"><small>${esc(m.label)}</small><strong>${esc(m.value)}</strong></div>`;
          })
          .join("")}</div>
        ${metricsNotesHtml}
        ${model.metricsSubtitle ? `<div class="pg-tt-metrics-sub">${esc(model.metricsSubtitle)}</div>` : ""}
      </div>`
    : "";

  const displayRows = isPinned ? model.rows : model.hoverRows;
  const rowsHtml = displayRows.length
    ? `<section class="pg-tt-eff-section">
        <div class="pg-tt-eff-section-label">${esc(game.i18n.localize("PARAGON.ItemBreakdown.SectionEffects"))}</div>
        <div class="pg-tt-eff-list">
          ${displayRows.map((r) => buildBreakdownRowHTML(r, { isPinned })).join("")}
        </div>
      </section>`
    : "";
  const clippedHint = game.i18n.localize("PARAGON.ItemBreakdown.MoreDetailsClipped");
  const pinHint = game.i18n.localize("PARAGON.Tooltip.PinHint");
  const overflowHtml = !isPinned
    ? (model.hoverOverflowLabel
      ? `<div class="pg-tt-eff-overflow">${esc(model.hoverOverflowLabel)}</div>`
      : `<div class="pg-tt-eff-overflow" hidden>${esc(clippedHint)}</div>`)
    : "";

  const tagsHtml = propTags.length
    ? `<div class="pg-tt-tags">${propTags.map((t) => `<span class="pg-tt-tag">${esc(t)}</span>`).join("")}</div>`
    : "";

  const descHtml = enrichedDescription
    ? `<div class="pg-tt-desc">${enrichedDescription}</div>`
    : `<div class="pg-tt-desc is-empty">${esc(game.i18n.localize("PARAGON.Tooltip.NoDescription"))}</div>`;

  const factsHtml = buildItemFactsHTML(model.facts);
  const hintKey = resolveActionHintKey(item, action);

  return `
    <div class="pg-tt-card pg-tt-item-breakdown${isPinned ? " is-pinned-mode" : ""}" data-paragon-sheet="${esc(sheetId)}" data-item-id="${esc(item.id ?? "")}" data-item-uuid="${esc(item.uuid ?? "")}">
      <header class="pg-tt-head">
        <img class="pg-tt-icon" src="${esc(item.img || "icons/svg/item-bag.svg")}" alt="" />
        <div class="pg-tt-titles">
          <div class="pg-tt-name-row">
            <strong class="pg-tt-name">${esc(item.name)}</strong>
            ${equippedBadge}
          </div>
          <span class="pg-tt-sub">${esc(subtitle)}</span>
        </div>
      </header>
      <div class="pg-tt-item-body">
        ${diagsHtml}
        ${metricsHtml}
        ${rowsHtml}
        ${tagsHtml}
        <div class="pg-tt-desc-wrap">
          ${descHtml}
          <div class="pg-tt-pin-hint">${esc(pinHint)}</div>
        </div>
      </div>
      ${overflowHtml}
      ${factsHtml}
      <footer class="pg-tt-foot">${esc(game.i18n.localize(hintKey))}</footer>
    </div>
  `;
}

function resolveActionHintKey(item, action) {
  if (action === "rollItem") {
    if (item.type === "magia") return "PARAGON.Tooltip.HintCastSpell";
    if (item.type === "poder") return "PARAGON.Tooltip.HintUsePower";
    if (item.type === "consumivel") return "PARAGON.Tooltip.HintConsumable";
    return "PARAGON.Tooltip.HintRollWeapon";
  }
  if (action === "toggleEquip") return "PARAGON.Tooltip.HintEquippable";
  if (action === "editItem") return "PARAGON.Tooltip.HintDefault";
  if (item.type === "consumivel") return "PARAGON.Tooltip.HintConsumable";
  if (["arma", "equipamento"].includes(item.type)) return "PARAGON.Tooltip.HintEquippable";
  return "PARAGON.Tooltip.HintDefault";
}

export async function buildItemTooltipHTML(
  item,
  { equipped = false, stackSpaces = 0, weaponStats = null, action = "", sheetId = "", mode = "hover", actor = null } = {},
) {
  const subtitle = getItemSubtitle(item);
  const propTags = getWeaponPropertyTags(item);

  const rawDescription = item.system?.description?.value || "";
  let enrichedDescription = "";
  if (rawDescription.trim()) {
    const TextEditorImpl = foundry.applications?.ux?.TextEditor?.implementation ?? globalThis.TextEditor;
    if (TextEditorImpl?.enrichHTML) {
      try {
        enrichedDescription = await TextEditorImpl.enrichHTML(rawDescription, {
          async: true,
          relativeTo: item,
          secrets: Boolean(item.isOwner),
        });
      } catch {
        // Never fall back to raw HTML, which could expose unrevealed Foundry secret blocks
        enrichedDescription = "";
      }
    }
  }

  // Supported inventory types use the pure BG3-inspired item breakdown model
  if (SUPPORTED_BREAKDOWN_ITEM_TYPES.includes(item.type)) {
    const catalog = globalThis.CONFIG?.upgradeEffects;
    const pack = globalThis.game?.packs?.get?.("world.item-upgrades");
    const expected = Number(pack?.index?.size ?? 0);
    const catalogReady = Array.isArray(catalog) && expected > 0 && catalog.length >= expected;
    const communityPatches = globalThis.game?.modules?.get?.("t20-community-patches");
    const penaltyPatchEntry = communityPatches?.active && Array.isArray(communityPatches.api?.status)
      ? communityPatches.api.status.find((entry) => entry?.id === "armor-penalty-reduction")
      : null;
    const penaltyReductionFixed = Boolean(
      penaltyPatchEntry && (penaltyPatchEntry.state === "applied" || penaltyPatchEntry.state === "forced"),
    );
    const model = buildItemBreakdownModel(item, {
      actor: actor ?? item.parent ?? null,
      stackSpaces,
      weaponStats,
      catalogReady,
      penaltyReductionFixed,
    });
    if (model) {
      return buildBreakdownCardHTML({
        item,
        model,
        subtitle,
        equipped,
        propTags,
        enrichedDescription,
        action,
        sheetId,
        mode,
      });
    }
  }

  // Legacy path preserved verbatim for `poder`, `magia`, and any other types
  const metrics = getItemMetrics(item, { stackSpaces, weaponStats });
  const equippedBadge = equipped
    ? `<span class="pg-tt-badge">${esc(game.i18n.localize("PARAGON.Combat.Equipped"))}</span>`
    : "";

  const metricsHtml = metrics.length
    ? `<div class="pg-tt-metrics">${metrics
        .map(
          (m) =>
            `<div class="pg-tt-metric"><small>${esc(m.label)}</small><strong>${esc(m.value)}</strong></div>`,
        )
        .join("")}</div>`
    : "";

  const tagsHtml = propTags.length
    ? `<div class="pg-tt-tags">${propTags.map((t) => `<span class="pg-tt-tag">${esc(t)}</span>`).join("")}</div>`
    : "";

  const descHtml = enrichedDescription
    ? `<div class="pg-tt-desc">${enrichedDescription}</div>`
    : `<div class="pg-tt-desc is-empty">${esc(game.i18n.localize("PARAGON.Tooltip.NoDescription"))}</div>`;

  const hintKey = resolveActionHintKey(item, action);
  const pinHint = game.i18n.localize("PARAGON.Tooltip.PinHint");

  return `
    <div class="pg-tt-card" data-paragon-sheet="${esc(sheetId)}">
      <header class="pg-tt-head">
        <img class="pg-tt-icon" src="${esc(item.img || "icons/svg/item-bag.svg")}" alt="" />
        <div class="pg-tt-titles">
          <div class="pg-tt-name-row">
            <strong class="pg-tt-name">${esc(item.name)}</strong>
            ${equippedBadge}
          </div>
          <span class="pg-tt-sub">${esc(subtitle)}</span>
        </div>
      </header>
      ${metricsHtml}
      ${tagsHtml}
      <div class="pg-tt-desc-wrap">
        ${descHtml}
        <div class="pg-tt-pin-hint">${esc(pinHint)}</div>
      </div>
      <footer class="pg-tt-foot">${esc(game.i18n.localize(hintKey))}</footer>
    </div>
  `;
}

const ABILITY_TOOLTIP_ICONS = Object.freeze({
  "ability:for": "fa-solid fa-dumbbell",
  "ability:des": "fa-solid fa-bolt",
  "ability:con": "fa-solid fa-heart-pulse",
  "ability:int": "fa-solid fa-book-open",
  "ability:sab": "fa-solid fa-eye",
  "ability:car": "fa-solid fa-crown",
});

export function buildStatBreakdownTooltipHTML(breakdown, { sheetId = "", actorUuid = "" } = {}) {
  if (!breakdown) return "";

  const iconClass = breakdown.key === "spellDC"
    ? "fa-solid fa-sparkles"
    : String(breakdown.key ?? "").startsWith("skill:")
      ? "fa-solid fa-dice-d20"
      : ABILITY_TOOLTIP_ICONS[breakdown.key] ?? "fa-solid fa-shield-halved";
  const stateClass = breakdown.state && breakdown.state !== "neutral" ? ` is-${esc(breakdown.state)}` : "";
  const stateBadge = breakdown.state && breakdown.state !== "neutral"
    ? `<span class="pg-tt-bd-state${stateClass}">${esc(breakdown.stateLabel)}</span>`
    : "";
  const subtitleHtml = breakdown.subtitle
    ? `<span class="pg-tt-sub">${esc(breakdown.subtitle)}</span>`
    : "";

  const groupsHtml = (breakdown.groups ?? []).map((group) => {
    const rowsHtml = (group.entries ?? []).map((entry) => {
      const toneVal = Number.isFinite(entry.toneDelta) ? entry.toneDelta : entry.numeric;
      const valClass = entry.kind !== "additive"
        ? "is-note"
        : Number.isFinite(toneVal) && toneVal > 0
          ? "is-pos"
          : Number.isFinite(toneVal) && toneVal < 0
            ? "is-neg"
            : "is-zero";
      const badges = [];
      if (entry.isCondition) {
        badges.push(`<span class="pg-tt-bd-tag is-cond">${esc(game.i18n.localize("PARAGON.Breakdown.TagCondition"))}</span>`);
      } else if (entry.isTemporary) {
        badges.push(`<span class="pg-tt-bd-tag is-temp">${esc(game.i18n.localize("PARAGON.Breakdown.TagTemp"))}</span>`);
      }
      const detailHtml = entry.detail
        ? `<small class="pg-tt-bd-detail">${esc(entry.detail)}</small>`
        : "";
      const rowClass = entry.superseded ? "pg-tt-bd-row is-superseded" : "pg-tt-bd-row";
      return `
        <li class="${rowClass}">
          <div class="pg-tt-bd-label-wrap">
            <span class="pg-tt-bd-label">${esc(entry.label)}${badges.join("")}</span>
            ${detailHtml}
          </div>
          <strong class="pg-tt-bd-val ${valClass}">${esc(entry.valueText)}</strong>
        </li>
      `;
    }).join("");

    return `
      <section class="pg-tt-bd-group is-group-${esc(group.id)}">
        <h4 class="pg-tt-bd-group-title">${esc(group.label)}</h4>
        <ul class="pg-tt-bd-list">${rowsHtml}</ul>
      </section>
    `;
  }).join("");

  const notesHtml = (breakdown.notes ?? []).length
    ? `<div class="pg-tt-bd-notes">${breakdown.notes.map((n) => `<p class="pg-tt-bd-note"><i class="fa-solid fa-circle-info" aria-hidden="true"></i><span>${esc(n)}</span></p>`).join("")}</div>`
    : "";

  const isRollHint = breakdown.pinHintKey === "PARAGON.Breakdown.PinHintRoll";
  const pinKey = formatPinKeybindingLabel({
    bindings: game.keybindings?.get?.(MODULE_ID, "pinTooltip"),
    excludeNativeActivation: isRollHint,
  });
  const pinHint = pinKey
    ? (typeof game.i18n.format === "function"
      ? game.i18n.format(isRollHint ? "PARAGON.Breakdown.PinHintRoll" : "PARAGON.Breakdown.PinHint", { key: pinKey })
      : game.i18n.localize(isRollHint ? "PARAGON.Breakdown.PinHintRoll" : "PARAGON.Breakdown.PinHint").replace("{key}", pinKey))
    : game.i18n.localize(isRollHint ? "PARAGON.Breakdown.PinHintRollUnbound" : "PARAGON.Breakdown.PinHintUnbound");
  const totalDisplay = breakdown.totalText ?? String(breakdown.total);

  return `
    <div class="pg-tt-card pg-tt-breakdown" data-paragon-sheet="${esc(sheetId)}" data-stat-key="${esc(breakdown.key)}" data-actor-uuid="${esc(actorUuid)}">
      <header class="pg-tt-head">
        <span class="pg-tt-bd-icon" aria-hidden="true"><i class="${iconClass}"></i></span>
        <div class="pg-tt-titles">
          <div class="pg-tt-name-row">
            <strong class="pg-tt-name">${esc(breakdown.title)}</strong>
            ${stateBadge}
          </div>
          ${subtitleHtml}
        </div>
        <strong class="pg-tt-bd-total${stateClass}">${esc(totalDisplay)}</strong>
      </header>
      <div class="pg-tt-bd-body" tabindex="0">
        ${groupsHtml}
        ${notesHtml}
      </div>
      <footer class="pg-tt-foot">${esc(pinHint)}</footer>
    </div>
  `;
}

/**
 * Whether a Foundry keybinding conflicts with native browser button activation (Enter / NumpadEnter / Space
 * without Control, Meta, or Alt — including Shift+Enter and Shift+Space).
 *
 * @param {{key?: string, modifiers?: string[]}|null|undefined} binding
 * @returns {boolean}
 */
export function isNativeControlActivationBinding(binding) {
  if (!binding?.key) return false;
  if (binding.key !== "Enter" && binding.key !== "NumpadEnter" && binding.key !== "Space") return false;
  const mods = Array.isArray(binding.modifiers) ? binding.modifiers : [];
  return !mods.some((m) => {
    const up = String(m).toUpperCase();
    return up === "CONTROL" || up === "CTRL" || up === "META" || up === "ALT";
  });
}

/**
 * Whether a KeyboardEvent is a native browser button/control activation (Enter / NumpadEnter / Space
 * without Control, Meta, or Alt — including Shift+Enter and Shift+Space).
 *
 * @param {KeyboardEvent|null|undefined} ev
 * @returns {boolean}
 */
export function isNativeControlActivationEvent(ev) {
  if (!ev) return false;
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return false;
  return ev.key === "Enter" || ev.key === " " || ev.code === "Enter" || ev.code === "NumpadEnter" || ev.code === "Space";
}

/**
 * Format the primary configured `pinTooltip` keybinding for user-facing hints and ARIA labels.
 * Returns `""` when explicitly unbound (`[]`) or when no usable binding remains after filtering.
 *
 * @param {object} [opts]
 * @param {Array<{key?: string, modifiers?: string[]}>|null|undefined} [opts.bindings]
 * @param {object|null} [opts.KeyboardManager]
 * @param {boolean} [opts.excludeNativeActivation=false] Skip bindings that trigger native button activation
 * @returns {string}
 */
export function formatPinKeybindingLabel(
  { bindings, KeyboardManager = globalThis.foundry?.helpers?.interaction?.KeyboardManager, excludeNativeActivation = false } = {},
) {
  const active = Array.isArray(bindings) ? bindings : [{ key: "KeyT", modifiers: [] }];
  const usable = excludeNativeActivation
    ? active.filter((b) => Boolean(b?.key) && !isNativeControlActivationBinding(b))
    : active;
  if (!usable.length || !usable[0]?.key) return "";
  const primary = usable[0];
  const keyText = typeof KeyboardManager?.getKeycodeDisplayString === "function"
    ? KeyboardManager.getKeycodeDisplayString(primary.key)
    : String(primary.key).replace(/^(?:Key|Digit)/, "");
  const mods = Array.isArray(primary.modifiers) ? primary.modifiers : [];
  if (!mods.length) return keyText;
  const modLabels = mods.map((m) => {
    const up = String(m).toUpperCase();
    if (up === "CONTROL" || up === "CTRL") return "Ctrl";
    if (up === "META") return "Meta";
    if (up === "SHIFT") return "Shift";
    if (up === "ALT") return "Alt";
    return String(m);
  });
  return `${modLabels.join("+")}+${keyText}`;
}

/**
 * Match a KeyboardEvent against Foundry's configured `pinTooltip` keybinding list,
 * honoring static `KeyboardManager.getKeyboardEventContext` and Universal Keybindings
 * (logical-first with physical fallback) while preserving an explicitly empty `[]` list as unbound.
 *
 * @param {KeyboardEvent} ev
 * @param {object} [opts]
 * @param {Array<{key?: string, modifiers?: string[]}>|null|undefined} [opts.bindings]
 * @param {object|null} [opts.KeyboardManager]
 * @returns {boolean}
 */
export function matchesPinKeybinding(
  ev,
  { bindings, actionId = `${MODULE_ID}.pinTooltip`, KeyboardManager = globalThis.foundry?.helpers?.interaction?.KeyboardManager } = {},
) {
  const ctx = typeof KeyboardManager?.getKeyboardEventContext === "function"
    ? KeyboardManager.getKeyboardEventContext(ev)
    : null;
  // In live Foundry v14, delegate to KeyboardManager._getMatchingActions(ctx) when bindings aren't explicitly
  // overridden so Universal Keybindings logical-first resolution never steals another action's logical shortcut.
  if (bindings === undefined && ctx && typeof KeyboardManager?._getMatchingActions === "function") {
    const matched = KeyboardManager._getMatchingActions(ctx);
    if (Array.isArray(matched)) {
      return matched.some((a) => a?.action === actionId);
    }
  }
  const active = Array.isArray(bindings) ? bindings : [{ key: "KeyT", modifiers: [] }];
  if (!active.length) return false;
  const physicalKey = ctx?.key ?? ev.code;
  const isCtrl = ctx ? Boolean(ctx.isControl) : Boolean(ev.ctrlKey || ev.metaKey);
  const isShift = ctx ? Boolean(ctx.isShift) : Boolean(ev.shiftKey);
  const isAlt = ctx ? Boolean(ctx.isAlt) : Boolean(ev.altKey);

  const matchKey = (targetKey) => active.some((b) => {
    if (!b?.key || targetKey !== b.key) return false;
    const mods = new Set(b.modifiers ?? []);
    const wantsCtrl = mods.has("Control") || mods.has("CONTROL") || mods.has("Meta") || mods.has("META");
    const wantsShift = mods.has("Shift") || mods.has("SHIFT");
    const wantsAlt = mods.has("Alt") || mods.has("ALT");
    // Mirror Foundry KeyboardManager.#testContext: ignore the modifier represented by the primary key itself.
    const isSelfCtrl = targetKey === "ControlLeft" || targetKey === "ControlRight" || targetKey === "MetaLeft" || targetKey === "MetaRight";
    const isSelfShift = targetKey === "ShiftLeft" || targetKey === "ShiftRight";
    const isSelfAlt = targetKey === "AltLeft" || targetKey === "AltRight";
    return (isSelfCtrl || isCtrl === wantsCtrl)
      && (isSelfShift || isShift === wantsShift)
      && (isSelfAlt || isAlt === wantsAlt);
  });

  if (KeyboardManager?.isUniversalMode) {
    const lk = ctx?.logicalKey ?? (typeof ev.key === "string" ? ev.key : "");
    if (lk.length === 1) {
      if ("0123456789".includes(lk) && matchKey(`Digit${lk}`)) return true;
      if (/[a-zA-Z]/.test(lk) && matchKey(`Key${lk.toUpperCase()}`)) return true;
    }
  }
  return matchKey(physicalKey);
}

