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

function getWeaponPropertyTags(item) {
  if (item.type !== "arma") return [];
  const props = item.system?.propriedades ?? {};
  const labels = CONFIG.T20?.weaponProperties ?? {};
  const tags = [];
  for (const [key, active] of Object.entries(props)) {
    if (!active) continue;
    tags.push(localizeConfig(labels, key));
  }
  return tags;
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
  { equipped = false, stackSpaces = 0, weaponStats = null, action = "", sheetId = "" } = {},
) {
  const subtitle = getItemSubtitle(item);
  const metrics = getItemMetrics(item, { stackSpaces, weaponStats });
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
