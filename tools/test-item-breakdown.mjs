import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  buildItemBreakdownModel,
  createLiveItemPinController,
  getEligibleOnUseEffectsForItem,
  isItemEquippedForDefense,
  isItemEffectSuppressedByEquip,
  isTemplateOrNoOpKey,
  selectActorEquipmentForDefense,
} from "../scripts/item-breakdown.mjs";
import { buildItemTooltipHTML } from "../scripts/tooltip.mjs";
import { humanizeChangeKey } from "../scripts/effects.mjs";

const ptBR = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, "../lang/pt-BR.json"), "utf8"),
);
function localize(key) {
  const parts = String(key ?? "").split(".");
  let cur = ptBR;
  for (const p of parts) {
    if (cur && typeof cur === "object" && p in cur) cur = cur[p];
    else return key;
  }
  return typeof cur === "string" ? cur : key;
}

const UUIDS = {
  reforcada: "Compendium.tormenta20.equipamentos-magicos.Item.reforcada",
  ajustada: "Compendium.tormenta20.equipamentos-magicos.Item.ajustada",
  sobMedida: "Compendium.tormenta20.equipamentos-magicos.Item.sobmedida",
  adamante: "Compendium.tormenta20.equipamentos-magicos.Item.adamante",
  defensor: "Compendium.tormenta20.equipamentos-magicos.Item.defensor",
  certeira: "Compendium.tormenta20.equipamentos-magicos.Item.certeira",
  guardian: "Compendium.tormenta20.equipamentos-magicos.Item.guardiao",
};

const CATALOG_ENTRIES = [
  { uuid: UUIDS.reforcada, identifier: "reforcada", name: "Reforçada", type: "improvement", itemType: ["armadura", "escudo"] },
  { uuid: UUIDS.ajustada, identifier: "ajustada", name: "Ajustada", type: "improvement", itemType: ["armadura", "escudo"] },
  { uuid: UUIDS.sobMedida, identifier: "sobmedida", name: "Sob Medida", type: "improvement", itemType: ["armadura", "escudo"] },
  { uuid: UUIDS.certeira, identifier: "certeira", name: "Certeira", type: "improvement", itemType: ["arma"] },
  { uuid: UUIDS.adamante, identifier: "adamante", name: "Adamante", type: "material", itemType: ["armadura", "arma"] },
  { uuid: UUIDS.defensor, identifier: "defensor", name: "Defensor", type: "enchantment", itemType: ["armadura", "escudo"] },
  { uuid: UUIDS.guardian, identifier: "guardiao", name: "Guardião", type: "enchantment", itemType: ["armadura", "escudo"] },
];

const T20_CONFIG = {
  armorEnchantments: { guardiao: "Guardião", defensor: "Defensor" },
  weaponEnchantments: {},
  shieldEnchantments: {},
  armorUpgrades: { reforcada: "Reforçada", ajustada: "Ajustada" },
  weaponUpgrades: { certeira: "Certeira" },
  shieldUpgrades: {},
  esotericUpgrades: {},
  toolUpgrades: {},
  specialMaterials: { adamante: "Adamante" },
};

function makeEffect({
  id = "ef1",
  name = "Efeito",
  transfer = true,
  disabled = false,
  isTemporary = false,
  type = "base",
  changes = [],
  upgrade = null,
  identifier = null,
  compendiumSource = null,
  durationScene = false,
  abilityUse = null,
  onuse = false,
  parent = null,
  shouldApplyChange = null,
  statuses = [],
} = {}) {
  const ef = {
    id,
    name,
    transfer,
    disabled,
    isTemporary,
    type,
    changes,
    statuses: new Set(statuses),
    _stats: compendiumSource ? { compendiumSource } : {},
    system: {
      ...(upgrade ? { upgrade } : {}),
      ...(identifier ? { identifier } : {}),
      ...(abilityUse ? { abilityUse } : {}),
      ...(onuse || type === "onuse" ? { onuse: true } : {}),
    },
    flags: durationScene ? { tormenta20: { durationScene: true } } : {},
    parent,
  };
  if (typeof shouldApplyChange === "function") {
    ef.shouldApplyChange = shouldApplyChange;
  }
  return ef;
}

function makeActor({
  id = "actor1",
  uuid = "Actor.actor1",
  des = 3,
  desBase = 3,
  defAttr = "des",
  defBase = 10,
  defFinalValue = null,
  items = [],
  effects = [],
  isToken = false,
  token = null,
} = {}) {
  const byType = { equipamento: [], arma: [], consumivel: [], tesouro: [], poder: [], magia: [] };
  const actor = {
    id,
    uuid,
    documentName: "Actor",
    isToken,
    token,
    system: {
      atributos: {
        for: { value: 2, base: 2, racial: 0, bonus: 0 },
        des: { value: des, base: desBase, racial: 0, bonus: 0 },
        con: { value: 1, base: 1, racial: 0, bonus: 0 },
        int: { value: 0, base: 0, racial: 0, bonus: 0 },
        sab: { value: 0, base: 0, racial: 0, bonus: 0 },
        car: { value: 0, base: 0, racial: 0, bonus: 0 },
      },
      attributes: {
        nivel: { value: 8 },
        defesa: {
          base: defBase,
          atributo: defAttr,
          value: defFinalValue ?? (defBase + des),
          outros: 0,
          condi: 0,
          bonus: [],
          pda: 0,
        },
      },
      tracos: { resistencias: { dano: {} } },
    },
    items: new Map(),
    itemTypes: byType,
    effects,
    allApplicableEffects() {
      const list = [...effects];
      for (const it of actor.items.values()) {
        for (const ef of it.effects ?? []) {
          if (ef.transfer && !isItemEffectSuppressedByEquip(it, true)) {
            list.push(ef);
          }
        }
      }
      return list;
    },
  };
  for (const it of items) {
    it.parent = actor;
    actor.items.set(it.id, it);
    if (byType[it.type]) byType[it.type].push(it);
  }
  return actor;
}

function makeItem({
  id = "item1",
  uuid = "Actor.actor1.Item.item1",
  name = "Armadura Completa",
  type = "equipamento",
  system = {},
  effects = [],
  parent = null,
  img = "icons/armor.webp",
} = {}) {
  const item = {
    id,
    uuid,
    documentName: "Item",
    name,
    type,
    img,
    system,
    effects: [],
    parent,
  };
  item.effects = effects.map((ef) => {
    ef.parent = item;
    return ef;
  });
  return item;
}

function getMetric(model, id) {
  return model.metrics.find((m) => m.id === id) ?? null;
}

test("Pure Node execution: zero Foundry globals required for buildItemBreakdownModel & humanizeChangeKey", () => {
  assert.equal(globalThis.game, undefined);
  assert.equal(globalThis.CONFIG, undefined);
  assert.equal(humanizeChangeKey("system.attributes.defesa.pda", { localize }), "Penalidade");
  assert.equal(humanizeChangeKey("system.tracos.resistencias.dano.value", { localize }), "RD");
  assert.equal(humanizeChangeKey("system.tracos.resistencias.fogo.value", { localize }), "RD fogo");
  assert.equal(
    humanizeChangeKey("system.tracos.resistencias.fogo.value", { localize, damageTypeLabels: { fogo: "Fogo" } }),
    "RD Fogo",
  );

  const item = makeItem({
    name: "Cota de Malha",
    system: {
      tipo: "pesada",
      armadura: { value: 6, penalidade: -2, maxAtr: 0 },
      espacos: 5,
      qtd: 1,
      equipado2: { slot: 1, type: "body" },
    },
  });
  const model = buildItemBreakdownModel(item, {
    actor: null,
    localize,
    t20Config: T20_CONFIG,
    upgradeCatalog: CATALOG_ENTRIES,
    catalogReady: true,
    useEquipmentSlots: true,
  });
  assert.equal(model.itemType, "equipamento");
  assert.equal(getMetric(model, "defense").base, 6);
  assert.equal(getMetric(model, "defense").numeric, 6);
  assert.equal(getMetric(model, "penalty").base, -2);
  assert.equal(getMetric(model, "penalty").numeric, -2);
  assert.equal(model.facts.unitSpaces, 5);
});

test("Arthur's Full Plate: Base +10 + Reforçada (+1 def, PenaltyField +1 -> -1 pda) + Defensor (+2 def)", () => {
  const efReforcada = makeEffect({
    id: "ef-ref",
    name: "Reforçada",
    compendiumSource: UUIDS.reforcada,
    upgrade: { type: "improvement" },
    changes: [
      { key: "system.attributes.defesa.bonus", value: "1", type: "add", phase: "initial" },
      { key: "system.attributes.defesa.pda", value: "1", type: "add", phase: "initial" },
    ],
  });
  const efDefensor = makeEffect({
    id: "ef-def",
    name: "Defensor",
    compendiumSource: UUIDS.defensor,
    upgrade: { type: "enchantment" },
    changes: [
      { key: "system.attributes.defesa.bonus", value: "2", type: "add", phase: "initial" },
    ],
  });
  const armor = makeItem({
    id: "arthur-plate",
    name: "Armadura Completa de Arthur Turalyon",
    system: {
      tipo: "pesada",
      armadura: { value: 10, penalidade: -5, maxAtr: 0 },
      espacos: 5,
      equipado2: { slot: 1, type: "body" },
      upgrades: {
        itemType: ["armadura"],
        improvement: new Set([UUIDS.reforcada]),
        enchantment: new Set([UUIDS.defensor]),
      },
    },
    effects: [efReforcada, efDefensor],
  });
  const actor = makeActor({ des: 2, desBase: 2, items: [armor] });

  const model = buildItemBreakdownModel(armor, {
    actor,
    localize,
    t20Config: T20_CONFIG,
    upgradeCatalog: CATALOG_ENTRIES,
    catalogReady: true,
    useEquipmentSlots: true,
  });

  const def = getMetric(model, "defense");
  const pen = getMetric(model, "penalty");
  assert.equal(def.base, 10);
  assert.equal(def.delta, 3);
  assert.equal(def.numeric, 13);
  assert.equal(def.value, "+13");
  assert.equal(def.polarity, "better");

  // PenaltyField._cast coerces +1 -> -1, so -5 + (-1) = -6
  assert.equal(pen.base, -5);
  assert.equal(pen.delta, -1);
  assert.equal(pen.numeric, -6);
  assert.equal(pen.value, "-6");
  assert.equal(pen.polarity, "worse");

  // Heavy armor maxAtr clamp note present (DES +2 -> 0)
  assert.ok(def.notes.some((n) => n.includes("+2") && n.includes("0")));

  // All upgrades linked cleanly, zero diagnostics
  assert.equal(model.rows.length, 2);
  assert.ok(model.rows.every((r) => r.actorState === "active" && !r.inferred));
  assert.equal(model.diagnostics.length, 0);
});

test("PenaltyField._cast: negative Ajustada (-1) also coerces via -Math.abs(-1) = -1", () => {
  const efAjustada = makeEffect({
    id: "ef-aj",
    name: "Ajustada",
    compendiumSource: UUIDS.ajustada,
    upgrade: { type: "improvement" },
    changes: [
      { key: "system.attributes.defesa.pda", value: "-1", type: "add", phase: "initial" },
    ],
  });
  const armor = makeItem({
    name: "Couraça Ajustada",
    system: {
      tipo: "pesada",
      armadura: { value: 5, penalidade: -4, maximoAtributo: 0 },
      equipado2: { slot: 1, type: "body" },
      upgrades: { improvement: new Set([UUIDS.ajustada]) },
    },
    effects: [efAjustada],
  });
  const actor = makeActor({ des: 0, desBase: 0, items: [armor] });
  const model = buildItemBreakdownModel(armor, {
    actor,
    localize,
    t20Config: T20_CONFIG,
    upgradeCatalog: CATALOG_ENTRIES,
    catalogReady: true,
    useEquipmentSlots: true,
  });

  const pen = getMetric(model, "penalty");
  assert.equal(pen.delta, -1);
  assert.equal(pen.numeric, -5);
});

test("Defense allowlist: subtract on defesa.bonus, final-phase write, initial defesa.value, and non-literal formula", () => {
  const efMixed = makeEffect({
    id: "ef-mix",
    name: "Efeito Complexo",
    changes: [
      { key: "system.attributes.defesa.bonus", value: "2", type: "subtract", phase: "initial" },
      { key: "system.attributes.defesa.value", value: "5", type: "add", phase: "initial" },
      { key: "system.attributes.defesa.value", value: "1", type: "add", phase: "final" },
      { key: "system.attributes.defesa.outros", value: "@des", type: "add", phase: "initial" },
    ],
  });
  const armor = makeItem({
    name: "Armadura Mística",
    system: {
      tipo: "leve",
      armadura: { value: 4, penalidade: 0, maximoAtributo: 0 },
      equipado2: { slot: 1, type: "body" },
    },
    effects: [efMixed],
  });
  const actor = makeActor({ des: 3, desBase: 3, items: [armor] });
  const model = buildItemBreakdownModel(armor, {
    actor,
    localize,
    t20Config: T20_CONFIG,
    upgradeCatalog: CATALOG_ENTRIES,
    catalogReady: true,
    useEquipmentSlots: true,
  });

  const def = getMetric(model, "defense");
  assert.equal(def.indeterminate, true);
  assert.equal(def.partial, true);
  assert.ok(model.diagnostics.some((d) => d.code === "indeterminate_metric"));

  const valueInitRow = model.rows[0].changes.find(
    (c) => c.key === "system.attributes.defesa.value" && c.phase === "initial",
  );
  assert.ok(valueInitRow.notes.some((n) => n.includes("Sobrescrito")));
});

test("Template keys and no-op keys remain visible in authored list and marked template", () => {
  assert.equal(isTemplateOrNoOpKey("system.pericias.???.bonus"), true);
  assert.equal(isTemplateOrNoOpKey("system.pericias.*.bonus"), false); // T20 proxy key
  assert.equal(isTemplateOrNoOpKey("system.tracos.resistencias.dano.*"), true);

  const efTemplate = makeEffect({
    id: "ef-tpl",
    name: "Bônus Genérico",
    changes: [
      { key: "system.pericias.???.bonus", value: "2", type: "add", phase: "initial" },
    ],
  });
  const item = makeItem({
    name: "Amuleto",
    system: { tipo: "acessorio", equipado2: { slot: 1, type: "body" } },
    effects: [efTemplate],
  });
  const actor = makeActor({ items: [item] });
  const model = buildItemBreakdownModel(item, { actor, localize, useEquipmentSlots: true });

  assert.equal(model.rows.length, 1);
  assert.equal(model.rows[0].changes[0].isTemplate, true);
  assert.ok(model.rows[0].changes[0].notes.length > 0);
});

test("Heavy armor maxAtr clamp: negative DES (-1 -> 0) and uncertain snapshot hides clamp note", () => {
  const armor = makeItem({
    id: "plate-neg",
    name: "Armadura Pesada",
    system: {
      tipo: "pesada",
      armadura: { value: 8, penalidade: -4, maxAtr: 0 },
      equipado2: { slot: 1, type: "body" },
    },
  });
  const actorNeg = makeActor({ des: -1, desBase: -1, items: [armor] });
  const modelNeg = buildItemBreakdownModel(armor, { actor: actorNeg, localize, useEquipmentSlots: true });
  const defNeg = getMetric(modelNeg, "defense");
  assert.ok(defNeg.notes.some((n) => n.includes("-1") && n.includes("0")));

  // Final-phase write to defesa.atributo makes pre-final attr snapshot uncertain -> hide clamp note
  const efFinalAttr = makeEffect({
    id: "ef-attr-final",
    name: "Troca Final",
    changes: [{ key: "system.attributes.defesa.atributo", value: "con", type: "override", phase: "final" }],
  });
  const actorUncertain = makeActor({ des: 3, desBase: 3, items: [armor], effects: [efFinalAttr] });
  const modelUncertain = buildItemBreakdownModel(armor, { actor: actorUncertain, localize, useEquipmentSlots: true });
  assert.equal(getMetric(modelUncertain, "defense").notes.length, 0);
});

test("Equipment selection: 2nd equipped armor gets base_ignored while its transfer AE still contributes", () => {
  const armor1 = makeItem({
    id: "armor1",
    name: "Primeira Armadura",
    system: {
      tipo: "leve",
      armadura: { value: 3, penalidade: 0, maximoAtributo: 0 },
      equipado2: { slot: 1, type: "body" },
    },
  });
  const ef2 = makeEffect({
    id: "ef-a2",
    name: "Defensor",
    changes: [{ key: "system.attributes.defesa.bonus", value: "2", type: "add", phase: "initial" }],
  });
  const armor2 = makeItem({
    id: "armor2",
    name: "Segunda Armadura",
    system: {
      tipo: "pesada",
      armadura: { value: 10, penalidade: -5, maximoAtributo: 0 },
      equipado2: { slot: 1, type: "body" },
    },
    effects: [ef2],
  });
  const actor = makeActor({ des: 2, desBase: 2, items: [armor1, armor2] });

  const selection = selectActorEquipmentForDefense(actor, true);
  assert.equal(selection.armor.id, "armor1");

  const model2 = buildItemBreakdownModel(armor2, { actor, localize, useEquipmentSlots: true });
  assert.equal(model2.equipmentMeta.baseIgnored, true);
  assert.ok(model2.diagnostics.some((d) => d.code === "base_ignored"));
  // Only selected heavy armor shows maxAtr clamp (only base_ignored note is present)
  assert.ok(!getMetric(model2, "defense").notes.some((n) => n.includes("DES")));
  // Active transfer AE +2 is still visible in trail
  assert.ok(getMetric(model2, "defense").trail.includes("+2"));
});

test("Equip divergence: null/undefined slot is NOT defense-equipped, yet does NOT suppress transfer AEs", () => {
  const armorNull = makeItem({
    id: "a-null",
    name: "Armadura Slot Null",
    system: {
      tipo: "leve",
      armadura: { value: 3, penalidade: 0, maximoAtributo: 0 },
      equipado2: { slot: null, type: "body" },
    },
  });
  assert.equal(isItemEquippedForDefense(armorNull, true), false);
  assert.equal(isItemEffectSuppressedByEquip(armorNull, true), false);

  // useEquipmentSlots=false uses legacy equipado
  const armorLegacy = makeItem({
    id: "a-leg",
    name: "Armadura Legacy",
    system: { tipo: "leve", equipado: 0, equipado2: { slot: 1, type: "body" } },
  });
  assert.equal(isItemEquippedForDefense(armorLegacy, false), false);
  assert.equal(isItemEffectSuppressedByEquip(armorLegacy, false), true);
});

test("Owned consumivel and tesouro never suppress transfer effects by equip", () => {
  const efCons = makeEffect({
    id: "ef-cons",
    name: "Aura do Frasco",
    transfer: true,
    changes: [{ key: "system.attributes.defesa.bonus", value: "1", type: "add", phase: "initial" }],
  });
  const potion = makeItem({
    id: "pot1",
    name: "Elixir",
    type: "consumivel",
    system: { equipado2: { slot: 0 }, espacos: 0.5, qtd: 2 },
    effects: [efCons],
  });
  const actor = makeActor({ items: [potion] });
  const model = buildItemBreakdownModel(potion, { actor, localize, useEquipmentSlots: true });

  assert.equal(model.rows[0].actorState, "active");
  // Consumivel with non-onuse enabled effect is also included on use card when rolled
  assert.equal(model.rows[0].useCardState, "included");
});

test("Independent axes: temporary passive/onuse transfer + .find() duplicate-name conditional card effect", () => {
  const efCondFirst = makeEffect({
    id: "ef-cond-1",
    name: "Fúria",
    transfer: false,
    disabled: true,
    changes: [{ key: "system.attributes.defesa.bonus", value: "-2", type: "add", phase: "initial" }],
  });
  const efCondSecond = makeEffect({
    id: "ef-cond-2",
    name: "Fúria",
    transfer: false,
    disabled: true,
    changes: [{ key: "system.attributes.defesa.bonus", value: "-5", type: "add", phase: "initial" }],
  });
  const efTempPassive = makeEffect({
    id: "ef-temp-pass",
    name: "Benção Temporária",
    transfer: true,
    isTemporary: true,
    changes: [{ key: "system.attributes.defesa.bonus", value: "1", type: "add", phase: "initial" }],
  });
  const efOnUse = makeEffect({
    id: "ef-onuse-1",
    name: "Ativar Fúria",
    type: "onuse",
    transfer: false,
    isTemporary: false,
    abilityUse: { types: new Set(["self"]), aumenta: true, custo: 2 },
    changes: [
      { key: "efeito", value: "Fúria", type: "custom" },
      { key: "ignoraRD", value: "5", type: "add" },
    ],
  });
  const weapon = makeItem({
    id: "wep1",
    name: "Machado de Guerra",
    type: "arma",
    system: { equipado2: { slot: 1, type: "hand" }, espacos: 2 },
    effects: [efCondFirst, efCondSecond, efTempPassive, efOnUse],
  });
  const actor = makeActor({ items: [weapon] });
  const model = buildItemBreakdownModel(weapon, { actor, localize, useEquipmentSlots: true });

  // First disabled "Fúria" matched via .find() -> conditional; second duplicate-name stays none
  const first = model.rows.find((e) => e.id === "ef-cond-1");
  const second = model.rows.find((e) => e.id === "ef-cond-2");
  const temp = model.rows.find((e) => e.id === "ef-temp-pass");
  const onUseRow = model.rows.find((e) => e.id === "ef-onuse-1");
  assert.equal(first.actorState, "none");
  assert.equal(first.useCardState, "conditional");
  assert.equal(second.useCardState, "none");
  assert.equal(temp.actorState, "active");

  // On-use effect has aumenta repeatable and ignoraRD humanized
  assert.equal(onUseRow.actorState, "onuse");
  assert.equal(onUseRow.onUseMeta.aumenta, true);
  assert.equal(onUseRow.changes[1].label, "Ignora RD do alvo");
});

test("External on-use matching: matches T20 _allApplicableOnUseEffects (sibling, unequipped sibling, temp actor, disabled included)", () => {
  const efExternalAttack = makeEffect({
    id: "ef-ext-atk",
    name: "Ataque Poderoso",
    type: "onuse",
    transfer: true,
    abilityUse: { types: new Set(["attack"]), names: new Set(), custo: 0 },
    changes: [{ key: "dano", value: "+5", type: "add" }],
  });
  const efExternalDisabled = makeEffect({
    id: "ef-ext-dis",
    name: "Desabilitado",
    type: "onuse",
    transfer: true,
    disabled: true,
    abilityUse: { types: new Set(["attack"]), names: new Set() },
    changes: [{ key: "ataque", value: "+2", type: "add" }],
  });
  const efExternalNameOnly = makeEffect({
    id: "ef-ext-name",
    name: "Foco em Espada Longa",
    type: "onuse",
    transfer: true,
    abilityUse: { types: new Set(), names: new Set(["Espada Longa"]) },
    changes: [{ key: "ataque", value: "+2", type: "add" }],
  });
  const efUnequippedSibling = makeEffect({
    id: "ef-ext-uneq",
    name: "Encanto de Bainha",
    type: "onuse",
    transfer: true,
    abilityUse: { types: new Set(["attack"]), names: new Set() },
    changes: [{ key: "dano", value: "+1", type: "add" }],
  });
  const efActorTemp = makeEffect({
    id: "ef-actor-tmp",
    name: "Inspirar Coragem",
    type: "onuse",
    transfer: false,
    isTemporary: true,
    abilityUse: { types: new Set(["attack"]), names: new Set() },
    changes: [{ key: "ataque", value: "+1", type: "add" }],
  });
  const power = makeItem({
    id: "pow1",
    name: "Poder de Combate",
    type: "poder",
    effects: [efExternalAttack, efExternalDisabled, efExternalNameOnly],
  });
  const unequippedRing = makeItem({
    id: "ring-off",
    name: "Anel na Mochila",
    type: "equipamento",
    system: { equipado2: { slot: 0, type: "body" }, equipado: 0 },
    effects: [efUnequippedSibling],
  });
  const sword = makeItem({
    id: "swd1",
    name: "Espada Longa",
    type: "arma",
    system: { equipado2: { slot: 1, type: "hand" } },
  });
  const actor = makeActor({ items: [power, unequippedRing, sword], effects: [efActorTemp] });

  const eligible = getEligibleOnUseEffectsForItem(sword, actor, { useEquipmentSlots: true });
  const ids = eligible.map((e) => e.ef.id).sort();
  assert.deepEqual(ids, ["ef-actor-tmp", "ef-ext-atk", "ef-ext-dis", "ef-ext-name", "ef-ext-uneq"]);
});

test("Upgrades: stripped compendiumSource inference (catalogReady gate), unlinked diagnostic, incompatible_type, legacy encantos", () => {
  const efStripped = makeEffect({
    id: "ef-strip",
    name: "Reforçada",
    identifier: "reforcada",
    compendiumSource: null,
    upgrade: { type: "improvement", itemType: ["armadura", "escudo"] },
    changes: [{ key: "system.attributes.defesa.bonus", value: "1", type: "add", phase: "initial" }],
  });
  const armor = makeItem({
    id: "a-strip",
    name: "Armadura Importada",
    system: {
      tipo: "pesada",
      armadura: { value: 10, penalidade: -5, maxAtr: 0 },
      equipado2: { slot: 1, type: "body" },
      upgrades: {
        itemType: ["armadura"],
        improvement: new Set([UUIDS.reforcada, UUIDS.certeira]),
      },
      encantos: { guardiao: true },
    },
    effects: [efStripped],
  });
  const actor = makeActor({ items: [armor] });

  // With catalogReady=true: Reforçada is inferred (hint) yet unlinked diagnostic still fires; Certeira flags incompatible_type
  const modelReady = buildItemBreakdownModel(armor, {
    actor,
    localize,
    t20Config: T20_CONFIG,
    upgradeCatalog: CATALOG_ENTRIES,
    catalogReady: true,
    useEquipmentSlots: true,
  });
  const refUpg = modelReady.rows.find((u) => u.uuid === UUIDS.reforcada);
  const certUpg = modelReady.rows.find((u) => u.uuid === UUIDS.certeira);
  const legUpg = modelReady.rows.find((u) => u.legacy === true);
  assert.equal(refUpg.inferred, true);
  assert.ok(refUpg.diagnostics.some((d) => d.code === "unlinked"));
  assert.ok(certUpg.diagnostics.some((d) => d.code === "incompatible_type"));
  assert.ok(legUpg);
  assert.ok(modelReady.diagnostics.some((d) => d.code === "unlinked"));
  assert.ok(modelReady.diagnostics.some((d) => d.code === "incompatible_type"));

  // With catalogReady=false: no inference happens
  const modelPartial = buildItemBreakdownModel(armor, {
    actor,
    localize,
    t20Config: T20_CONFIG,
    upgradeCatalog: CATALOG_ENTRIES,
    catalogReady: false,
    useEquipmentSlots: true,
  });
  const refPartial = modelPartial.rows.find((u) => u.uuid === UUIDS.reforcada);
  assert.equal(refPartial.inferred, false);
});

test("community-patches compatibility: uses _source base stats (no double-counting) and penaltyReductionFixed reduces PDA clamped at 0", () => {
  const defEf = makeEffect({
    id: "ef-def",
    name: "Defensor",
    upgradeType: "enchantment",
    compendiumSource: "Compendium.tormenta20.equipamentos-magicos.Item.defensor",
    changes: [{ key: "system.attributes.defesa.bonus", type: "add", value: "2" }],
  });
  const ajEf = makeEffect({
    id: "ef-aj",
    name: "Ajustada",
    upgradeType: "improvement",
    identifier: "adjusted",
    compendiumSource: "Compendium.tormenta20.melhorias.Item.w3JoRmXaQASrkEjH",
    changes: [{ key: "system.attributes.defesa.pda", type: "add", value: "1" }],
  });
  const smEf = makeEffect({
    id: "ef-sm",
    name: "Sob Medida",
    upgradeType: "improvement",
    identifier: "undermeasure",
    compendiumSource: "Compendium.tormenta20.melhorias.Item.HvXw5DvWL1irkLkB",
    changes: [{ key: "system.attributes.defesa.pda", type: "add", value: "2" }],
  });

  // Simulates t20-community-patches `item-effective-stats` ("effective" mode):
  // derived `system.armadura` has folded values (+12 / -2), while `_source.system.armadura` keeps stored base (+10 / -5).
  const armor = makeItem({
    id: "armor-turalyon",
    type: "equipamento",
    name: "Armadura completa",
    system: {
      tipo: "pesada",
      equipado: 1,
      equipado2: { slot: 1, type: "body" },
      armadura: { value: 12, penalidade: -2, maxAtr: 0 },
      espacos: 5,
      qtd: 1,
      preco: 3000,
    },
    effects: [defEf, ajEf, smEf],
  });
  armor._source = { system: { armadura: { value: 10, penalidade: -5 } } };
  const actor = makeActor({ items: [armor], appliedEffects: [defEf, ajEf, smEf] });

  const modelPatched = buildItemBreakdownModel(armor, {
    actor,
    localize,
    t20Config: T20_CONFIG,
    useEquipmentSlots: true,
    penaltyReductionFixed: true,
  });
  const defMetric = modelPatched.metrics.find((m) => m.id === "defense");
  const penMetric = modelPatched.metrics.find((m) => m.id === "penalty");

  assert.equal(defMetric.numeric, 12);
  assert.equal(defMetric.value, "+12");
  assert.ok(defMetric.trail.includes("+10 base") && defMetric.trail.includes("+2 Defensor"));

  assert.equal(penMetric.numeric, -2);
  assert.equal(penMetric.value, "-2");
  assert.equal(penMetric.polarity, "better");
  assert.ok(penMetric.trail.includes("-5 base") && penMetric.trail.includes("+1 Ajustada") && penMetric.trail.includes("+2 Sob Medida"));
  assert.ok(!penMetric.notes.some((n) => n.includes("Penalidade piora")));

  const ajRow = modelPatched.rows.find((r) => r.name === "Ajustada");
  assert.equal(ajRow.changes[0].valueText, "+1");
  assert.equal(ajRow.changes[0].polarity, "better");
  assert.ok(ajRow.hoverChangeSummary.includes("+1"));

  // Clamp check: light armor with -1 base + Sob Medida (+2) clamps at 0
  const lightArmor = makeItem({
    id: "armor-light",
    type: "equipamento",
    name: "Couro batido",
    system: {
      tipo: "leve",
      equipado: 1,
      equipado2: { slot: 1, type: "body" },
      armadura: { value: 3, penalidade: 0, maxAtr: 99 },
    },
    effects: [smEf],
  });
  lightArmor._source = { system: { armadura: { value: 3, penalidade: -1 } } };
  const lightActor = makeActor({ items: [lightArmor], appliedEffects: [smEf] });
  const lightModel = buildItemBreakdownModel(lightArmor, {
    actor: lightActor,
    localize,
    t20Config: T20_CONFIG,
    useEquipmentSlots: true,
    penaltyReductionFixed: true,
  });
  assert.equal(lightModel.metrics.find((m) => m.id === "penalty").numeric, 0);
});

test("penaltyReductionFixed: handles non-reducer PDA effects (e.g. Reforçada) and name-only reducers without throwing", () => {
  const refEf = makeEffect({
    id: "ef-ref",
    name: "Reforçada",
    upgradeType: "improvement",
    identifier: "reinforced",
    compendiumSource: UUIDS.reforcada,
    changes: [
      { key: "system.attributes.defesa.bonus", type: "add", value: "1" },
      { key: "system.attributes.defesa.pda", type: "add", value: "1" },
    ],
  });
  const nameOnlyReducer = makeEffect({
    id: "ef-aj-name",
    name: "Ajustada",
    upgradeType: "improvement",
    changes: [{ key: "system.attributes.defesa.pda", type: "add", value: "-1" }],
  });
  const armor = makeItem({
    id: "armor-zayn",
    type: "equipamento",
    name: "Couraça Reforçada e Ajustada",
    system: {
      tipo: "leve",
      equipado: true,
      equipado2: { slot: 4.2, type: "body" },
      armadura: { value: 5, penalidade: -4, maxAtr: 0 },
      upgrades: { improvement: [UUIDS.reforcada] },
    },
    effects: [refEf, nameOnlyReducer],
  });
  const actor = makeActor({ items: [armor], appliedEffects: [refEf, nameOnlyReducer] });
  const model = buildItemBreakdownModel(armor, {
    actor,
    localize,
    t20Config: T20_CONFIG,
    useEquipmentSlots: true,
    penaltyReductionFixed: true,
  });

  const refRow = model.rows.find((r) => r.name === "Reforçada");
  const refPda = refRow.changes.find((c) => c.key === "system.attributes.defesa.pda");
  assert.equal(refPda.valueText, "-1");
  assert.equal(refPda.polarity, "worse");

  const ajRow = model.rows.find((r) => r.name === "Ajustada");
  const ajPda = ajRow.changes.find((c) => c.key === "system.attributes.defesa.pda");
  assert.equal(ajPda.valueText, "+1");
  assert.equal(ajPda.polarity, "better");

  // Base -4, Reforçada -1, Ajustada +1 -> net -4
  assert.equal(model.metrics.find((m) => m.id === "penalty").numeric, -4);
});

test("suppressedUsageFixed: unequipped item with external-scope on-use effect (e.g. Dedo de Ente) marks suppressedByEquip without throwing", () => {
  const onUseEf = makeEffect({
    id: "ef-dedo-ente",
    name: "Dedo de Ente",
    transfer: false,
    onuse: true,
    abilityUse: { automatic: false, aumenta: false, custo: 1, types: ["magia"], names: [] },
    changes: [{ key: "system.attributes.cd", type: "add", value: "1" }],
  });
  const esoteric = makeItem({
    id: "item-dedo-ente",
    type: "equipamento",
    name: "Dedo de Ente",
    system: {
      tipo: "esoterico",
      equipado: false,
      equipado2: { slot: 0, type: "hand" },
    },
    effects: [onUseEf],
  });
  const actor = makeActor({ items: [esoteric], appliedEffects: [] });
  const model = buildItemBreakdownModel(esoteric, {
    actor,
    localize,
    t20Config: T20_CONFIG,
    useEquipmentSlots: true,
    suppressedUsageFixed: true,
  });

  const row = model.rows.find((r) => r.name === "Dedo de Ente");
  assert.ok(row);
  assert.equal(row.actorState, "suppressed");
  assert.equal(row.actorStateLabel, localize("PARAGON.ItemBreakdown.StateOnEquip"));
});

test("createLiveItemPinController: lifecycle, token vs actor identity, async generation, dismiss cancellation", async () => {
  const committed = [];
  const closed = [];
  let pendingResolve = null;

  const controller = createLiveItemPinController({
    resolveDocument: (pin) => ({ actor: { uuid: pin.actorUuid }, item: { id: pin.itemId, uuid: pin.itemUuid } }),
    renderPinned: () => new Promise((resolve) => {
      pendingResolve = resolve;
    }),
    onCommit: (pinId, html) => committed.push({ pinId, html }),
    onClose: (pinId, reason) => closed.push({ pinId, reason }),
    schedule: (fn) => fn(),
  });

  controller.register({
    pinId: "pin-actor",
    boundTo: "actor",
    actorUuid: "Actor.a1",
    itemId: "i1",
    itemUuid: "Actor.a1.Item.i1",
  });
  controller.register({
    pinId: "pin-token",
    boundTo: "token",
    tokenUuid: "Scene.s1.Token.t1",
    actorUuid: "Scene.s1.Token.t1.Actor.a1",
    baseActorUuid: "Actor.a1",
    itemId: "i2",
    itemUuid: "Scene.s1.Token.t1.Actor.a1.Item.i2",
  });

  // Unrelated token movement (x/y only) does not refresh
  controller.handleHook("updateToken", { uuid: "Scene.s1.Token.t1" }, { x: 100, y: 200 });
  assert.equal(pendingResolve, null);

  // Start async refresh on pin-actor, then synchronously dismiss before promise resolves -> no zombie commit
  controller.refresh("pin-actor");
  assert.ok(typeof pendingResolve === "function");
  controller.dismiss("pin-actor", "user_dismissed");
  pendingResolve("<div>stale</div>");
  await Promise.resolve();
  assert.equal(committed.length, 0);

  // canvasTearDown closes token-bound pin only (actor pin stays open)
  controller.register({
    pinId: "pin-actor-2",
    boundTo: "actor",
    actorUuid: "Actor.a2",
    itemId: "i3",
    itemUuid: "Actor.a2.Item.i3",
  });
  controller.handleHook("canvasTearDown");
  assert.ok(closed.some((c) => c.pinId === "pin-token" && c.reason === "canvas_teardown"));
  assert.equal(controller.has("pin-token"), false);
  assert.equal(controller.has("pin-actor-2"), true);

  // deleteActor closes actor-bound pin
  controller.handleHook("deleteActor", { uuid: "Actor.a2" });
  assert.ok(closed.some((c) => c.pinId === "pin-actor-2" && c.reason === "actor_deleted"));
  assert.equal(controller.size(), 0);
});

test("Tooltip HTML renderer: hover vs pinned structure + poder/magia legacy regression untouched", async () => {
  const prevGame = globalThis.game;
  const prevConfig = globalThis.CONFIG;
  const prevFoundry = globalThis.foundry;
  globalThis.CONFIG = { T20: T20_CONFIG };
  globalThis.game = {
    i18n: { localize },
    settings: { get: () => true },
    keybindings: { get: () => [{ key: "KeyT", modifiers: [] }] },
  };
  globalThis.foundry = {
    utils: {
      escapeHTML: (s) => String(s ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;"),
    },
    applications: { ux: { TextEditor: { implementation: { enrichHTML: async (s) => s } } } },
  };

  try {
    const ef = makeEffect({
      id: "ef-r",
      name: "Reforçada",
      compendiumSource: UUIDS.reforcada,
      upgrade: { type: "improvement" },
      changes: [
        { key: "system.attributes.defesa.bonus", value: "1", type: "add", phase: "initial" },
        { key: "system.attributes.defesa.pda", value: "1", type: "add", phase: "initial" },
      ],
    });
    const armor = makeItem({
      id: "ar1",
      name: "Armadura <script>x</script>",
      system: {
        tipo: "pesada",
        armadura: { value: 10, penalidade: -5, maxAtr: 0 },
        espacos: 5,
        equipado2: { slot: 1, type: "body" },
        upgrades: { improvement: new Set([UUIDS.reforcada]) },
      },
      effects: [ef],
    });
    const actor = makeActor({ des: 2, desBase: 2, items: [armor] });

    const hoverHtml = await buildItemTooltipHTML(armor, { equipped: true, stackSpaces: 5, mode: "hover", actor });
    assert.ok(hoverHtml.includes("pg-tt-item-breakdown"));
    assert.ok(hoverHtml.includes("pg-tt-item-body"));
    assert.ok(hoverHtml.includes("pg-tt-facts"));
    assert.ok(hoverHtml.includes("pg-tt-foot"));
    assert.ok(!hoverHtml.includes("<script>x</script>"));
    assert.ok(hoverHtml.includes("&lt;script&gt;x&lt;/script&gt;"));

    const pinnedHtml = await buildItemTooltipHTML(armor, { equipped: true, stackSpaces: 5, mode: "pinned", actor });
    assert.ok(pinnedHtml.includes("is-pinned-mode"));
    assert.ok(pinnedHtml.includes("pg-tt-facts"));

    // Poder and Magia must NOT enter item breakdown path
    const poder = makeItem({ id: "p1", name: "Ataque Poderoso", type: "poder", system: { tipo: "combate", ativacao: { execucao: "livre" } } });
    const magia = makeItem({ id: "m1", name: "Bola de Fogo", type: "magia", system: { circulo: 3, escola: "evocacao", ativacao: { execucao: "padrao" } } });
    const poderHtml = await buildItemTooltipHTML(poder, { actor });
    const magiaHtml = await buildItemTooltipHTML(magia, { actor });
    assert.ok(!poderHtml.includes("pg-tt-item-breakdown"));
    assert.ok(!magiaHtml.includes("pg-tt-item-breakdown"));
  } finally {
    globalThis.game = prevGame;
    globalThis.CONFIG = prevConfig;
    globalThis.foundry = prevFoundry;
  }
});

test("Round 1 regressions: exact 7-key T20 PROXY_KEYS, slot===null live metrics, 2-pass upgrades, zero-def clamp, hover diag cap", async () => {
  // 1. Exact 7-key T20 PROXY_KEYS: valid wildcards pass, non-whitelisted wildcards are noop
  const efProxy = makeEffect({
    id: "ef-proxy",
    name: "Wildcard Mix",
    changes: [
      { key: "system.atributos.*.bonus", value: "1", type: "add" },
      { key: "system.atributos.*.base", value: "1", type: "add" },
      { key: "system.attributes.defesa.*", value: "2", type: "add" },
    ],
  });
  const accProxy = makeItem({
    id: "acc-p",
    name: "Amuleto",
    system: { tipo: "acessorio", equipado2: { slot: 1, type: "body" } },
    effects: [efProxy],
  });
  const mProxy = buildItemBreakdownModel(accProxy, {
    actor: makeActor({ items: [accProxy] }),
    useEquipmentSlots: true,
    localize,
  });
  const chs = mProxy.rows[0].changes;
  assert.equal(chs[0].isTemplate, false);
  assert.equal(chs[1].isTemplate, true);
  assert.equal(chs[2].isTemplate, true);

  // 2. slot===null divergence still surfaces live transfer AE delta on defense metric
  const efDiv = makeEffect({
    id: "ef-div-m",
    name: "Encanto Vivo",
    changes: [{ key: "system.attributes.defesa.bonus", value: "2", type: "add", phase: "initial" }],
  });
  const armorDiv = makeItem({
    id: "arm-div-m",
    name: "Armadura Divergente",
    system: {
      tipo: "leve",
      armadura: { value: 4, penalidade: 0, maxAtr: 0 },
      equipado2: { slot: null, type: "body" },
      equipado: 0,
    },
    effects: [efDiv],
  });
  const mDiv = buildItemBreakdownModel(armorDiv, {
    actor: makeActor({ items: [armorDiv] }),
    useEquipmentSlots: true,
    localize,
  });
  assert.equal(mDiv.equipmentMeta.isEquippedForDef, false);
  assert.equal(mDiv.equipmentMeta.isSelectedForBase, false);
  const defMetric = mDiv.metrics.find((m) => m.id === "defense");
  assert.ok(defMetric);
  assert.equal(defMetric.value, "+2");

  // 3. 2-pass upgrade reconciliation: sourceless A before exact-source B never steals B's slot; default catalogReady is false
  const efA = makeEffect({
    id: "ef-a",
    name: "Reforçada",
    identifier: "reforcada",
    compendiumSource: null,
    upgrade: { type: "improvement" },
    changes: [{ key: "system.attributes.defesa.bonus", value: "1", type: "add", phase: "initial" }],
  });
  const efB = makeEffect({
    id: "ef-b",
    name: "Defensor",
    identifier: "defensor",
    compendiumSource: UUIDS.defensor,
    upgrade: { type: "enchantment" },
    changes: [{ key: "system.attributes.defesa.bonus", value: "2", type: "add", phase: "initial" }],
  });
  const armor2Pass = makeItem({
    id: "arm-2p",
    name: "Armadura 2-Pass",
    system: {
      tipo: "pesada",
      armadura: { value: 0, penalidade: -5, maxAtr: 0 },
      equipado2: { slot: 1, type: "body" },
      upgrades: {
        improvement: new Set([UUIDS.reforcada]),
        enchantment: new Set([UUIDS.defensor]),
      },
    },
    effects: [efA, efB],
  });
  // Default catalogReady (omitted) must NOT emit false missing-upgrade diagnostic
  const mNoCat = buildItemBreakdownModel(armor2Pass, {
    actor: makeActor({ des: 3, desBase: 3, items: [armor2Pass] }),
    useEquipmentSlots: true,
    localize,
  });
  assert.ok(mNoCat.diagnostics.every((d) => d.code !== "upgrade_missing_effect"));
  // Zero-defense heavy armor still emits maxAtr clamp note when DES > 0
  const defZeroHeavy = mNoCat.metrics.find((m) => m.id === "defense");
  assert.ok(defZeroHeavy.notes.some((n) => n.includes("Des") && n.includes("+3")));

  const m2Pass = buildItemBreakdownModel(armor2Pass, {
    actor: makeActor({ des: 3, desBase: 3, items: [armor2Pass] }),
    useEquipmentSlots: true,
    catalogReady: true,
    upgradeCatalog: CATALOG_ENTRIES,
    localize,
  });
  const rowA = m2Pass.rows.find((r) => r.uuid === UUIDS.reforcada);
  const rowB = m2Pass.rows.find((r) => r.uuid === UUIDS.defensor);
  assert.ok(rowB && rowB.inferred === false);
  assert.ok(rowA && rowA.inferred === true);

  // 4. Hover diagnostics capped at 2 and overflow count includes hidden diagnostics
  const armorFirst = makeItem({
    id: "arm-first",
    name: "Armadura Principal",
    system: { tipo: "leve", armadura: { value: 4, penalidade: 0, maxAtr: 0 }, equipado2: { slot: 1, type: "body" } },
  });
  const armorManyDiags = makeItem({
    id: "arm-diags",
    name: "Armadura Quebrada",
    system: {
      tipo: "pesada",
      armadura: { value: 10, penalidade: -5, maxAtr: 0 },
      equipado2: { slot: 2, type: "body" },
      upgrades: {
        itemType: ["armadura"],
        improvement: new Set([UUIDS.reforcada, UUIDS.certeira]),
      },
    },
    effects: [],
  });
  const mDiags = buildItemBreakdownModel(armorManyDiags, {
    actor: makeActor({ items: [armorFirst, armorManyDiags] }),
    useEquipmentSlots: true,
    catalogReady: true,
    upgradeCatalog: CATALOG_ENTRIES,
    localize,
  });
  // Both Reforçada (unlinked) and Certeira (unlinked + incompatible_type) + base_ignored = 4 distinct diagnostics
  assert.equal(mDiags.diagnostics.length, 4);
  assert.equal(mDiags.hoverDiagnostics.length, 2);
  assert.equal(mDiags.hoverOverflowCount, 2);
  assert.ok(mDiags.hoverOverflowLabel.includes("+2"));

  // 5. Explicit system.onuse === false overrides stale flags.tormenta20.onuse === true
  const efStaleFlag = makeEffect({
    id: "ef-stale-onuse",
    name: "Passivo com Flag Antigo",
    transfer: true,
    changes: [{ key: "system.attributes.defesa.bonus", value: "1", type: "add", phase: "initial" }],
  });
  efStaleFlag.system.onuse = false;
  efStaleFlag.flags.tormenta20 = { onuse: true };
  const armorStale = makeItem({
    id: "arm-stale",
    name: "Armadura Migrada",
    system: { tipo: "leve", armadura: { value: 4, penalidade: 0, maxAtr: 0 }, equipado2: { slot: 1, type: "body" } },
    effects: [efStaleFlag],
  });
  const mStale = buildItemBreakdownModel(armorStale, {
    actor: makeActor({ items: [armorStale] }),
    useEquipmentSlots: true,
    localize,
  });
  assert.equal(mStale.rows[0].actorState, "active");
  assert.equal(mStale.metrics.find((m) => m.id === "defense").value, "+5");

  // 6. Already-equipped 2nd armor with an effect suppressed for non-equip reasons must NOT emit "Ao equipar" in trail
  const efCondSup = makeEffect({
    id: "ef-cond-sup",
    name: "Condição Suprimida",
    transfer: true,
    changes: [{ key: "system.attributes.defesa.bonus", value: "2", type: "add", phase: "initial" }],
  });
  efCondSup.isSuppressed = true;
  const armorEqPrimary = makeItem({
    id: "arm-eq-primary",
    name: "Armadura Principal",
    system: { tipo: "leve", armadura: { value: 3, penalidade: 0, maxAtr: 0 }, equipado2: { slot: 1, type: "body" } },
  });
  const armorEqSup = makeItem({
    id: "arm-eq-sup",
    name: "Armadura já Equipada",
    system: { tipo: "leve", armadura: { value: 4, penalidade: 0, maxAtr: 0 }, equipado2: { slot: 2, type: "body" } },
    effects: [efCondSup],
  });
  const mEqSup = buildItemBreakdownModel(armorEqSup, {
    actor: makeActor({ items: [armorEqPrimary, armorEqSup], appliedEffects: [] }),
    useEquipmentSlots: true,
    localize,
  });
  assert.equal(mEqSup.rows[0].actorState, "suppressed");
  const eqSupDef = mEqSup.metrics.find((m) => m.id === "defense");
  assert.ok(!String(eqSupDef?.trail ?? "").includes("Ao equipar"));
});

