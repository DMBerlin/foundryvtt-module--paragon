import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDefenseBreakdown,
  buildSpellDCBreakdown,
  evaluateDeterministicFormula,
  toFiniteNumber,
} from "../scripts/stat-breakdown.mjs";
import { buildStatBreakdownTooltipHTML } from "../scripts/tooltip.mjs";

const identityLocalize = (key, data) => {
  if (!data) return key;
  return `${key}:${JSON.stringify(data)}`;
};

function makeActor({
  defesa = {},
  sourceDefesa = null,
  atributos = {},
  nivel = 6,
  conjuracao = "int",
  cd = 13,
  items = [],
  appliedEffects = [],
  rollData = null,
} = {}) {
  const fullAttrs = {
    for: { value: 0 },
    des: { value: 3 },
    con: { value: 1 },
    int: { value: 4 },
    sab: { value: 2 },
    car: { value: 0 },
    ...atributos,
  };
  const fullDef = {
    value: 10,
    base: 10,
    atributo: "des",
    outros: 0,
    condi: 0,
    bonus: [],
    pda: 0,
    ...defesa,
  };
  const srcDef = {
    base: fullDef.base,
    atributo: fullDef.atributo,
    outros: fullDef.outros,
    ...(sourceDefesa ?? {}),
  };
  const itemTypes = {
    equipamento: items.filter((i) => i.type === "equipamento"),
    magia: items.filter((i) => i.type === "magia"),
  };
  return {
    system: {
      attributes: {
        defesa: fullDef,
        nivel: { value: nivel },
        conjuracao,
        cd,
      },
      atributos: fullAttrs,
    },
    _source: {
      system: {
        attributes: {
          defesa: srcDef,
        },
      },
    },
    items,
    itemTypes,
    appliedEffects,
    ...(rollData ? { getRollData: () => rollData } : {}),
  };
}

test("toFiniteNumber preserves 0 and negatives, falls back on NaN/empty", () => {
  assert.equal(toFiniteNumber(0, 10), 0);
  assert.equal(toFiniteNumber(-3, 10), -3);
  assert.equal(toFiniteNumber("", 10), 10);
  assert.equal(toFiniteNumber(null, 10), 10);
  assert.equal(toFiniteNumber(undefined, 10), 10);
  assert.equal(toFiniteNumber("abc", 10), 10);
  assert.equal(toFiniteNumber("5", 10), 5);
});

test("evaluateDeterministicFormula handles @paths and rejects dice", () => {
  assert.deepEqual(evaluateDeterministicFormula("@meionivel + 2", { meionivel: 3 }), {
    value: 5,
    deterministic: true,
  });
  assert.deepEqual(evaluateDeterministicFormula("1d4 + 2", {}), {
    value: null,
    deterministic: false,
  });
});

test("Defense: base 0 preserved, progressiveDefense on/off", () => {
  const actor = makeActor({
    defesa: { value: 6, base: 0, atributo: "des" },
    atributos: { des: { value: 3 } },
    nivel: 6,
  });
  const res = buildDefenseBreakdown(actor, {
    settings: { progressiveDefense: true, equipmentSlots: false },
    localize: identityLocalize,
  });
  assert.equal(res.total, 6);
  const perm = res.groups.find((g) => g.id === "permanent").entries;
  assert.equal(perm[0].numeric, 0); // Base 0 preserved
  assert.equal(perm[1].numeric, 3); // Half level
  assert.equal(perm[2].numeric, 3); // DES +3
  assert.equal(res.groups.find((g) => g.id === "unattributed"), undefined);
});

test("Defense: equipmentSlots on/off, first armor + first shield + all accessories", () => {
  const items = [
    { type: "equipamento", name: "Couraça", system: { tipo: "leve", equipado: true, equipado2: { slot: 0 }, armadura: { value: 5 } } },
    { type: "equipamento", name: "Couro Batido", system: { tipo: "leve", equipado: true, equipado2: { slot: 1 }, armadura: { value: 3 } } },
    { type: "equipamento", name: "Cota de Malha", system: { tipo: "leve", equipado: true, equipado2: { slot: 2 }, armadura: { value: 6 } } },
    { type: "equipamento", name: "Escudo Leve", system: { tipo: "escudo", equipado: true, equipado2: { slot: 3 }, armadura: { value: 1 } } },
    { type: "equipamento", name: "Escudo Pesado", system: { tipo: "escudo", equipado: true, equipado2: { slot: 4 }, armadura: { value: 2 } } },
    { type: "equipamento", name: "Anel de Proteção", system: { tipo: "acessorio", equipado: true, equipado2: { slot: 5 }, armadura: { value: 1 } } },
    { type: "equipamento", name: "Amuleto Guardião", system: { tipo: "acessorio", equipado: true, equipado2: { slot: 6 }, armadura: { value: 2 } } },
  ];

  // equipmentSlots: true -> Couro Batido (+3) + Escudo Leve (+1) + Anel (+1) + Amuleto (+2) + Base 10 + DES 3 = 20
  const actorSlots = makeActor({ defesa: { value: 20 }, items });
  const resSlots = buildDefenseBreakdown(actorSlots, {
    settings: { progressiveDefense: false, equipmentSlots: true },
    localize: identityLocalize,
  });
  const namesSlots = resSlots.groups[0].entries.map((e) => e.label);
  assert.ok(namesSlots.includes("Couro Batido"));
  assert.ok(!namesSlots.includes("Couraça"));
  assert.ok(!namesSlots.includes("Cota de Malha"));
  assert.ok(namesSlots.includes("Escudo Leve"));
  assert.ok(!namesSlots.includes("Escudo Pesado"));
  assert.ok(namesSlots.includes("Anel de Proteção"));
  assert.ok(namesSlots.includes("Amuleto Guardião"));
  assert.equal(resSlots.groups.find((g) => g.id === "unattributed"), undefined);
});

test("Defense: heavy armor maxAtr=0 and maxAtr=2 clamp; light armor allows negative attr", () => {
  const heavyZero = makeActor({
    defesa: { value: 18 },
    atributos: { des: { value: 4 } },
    items: [
      { type: "equipamento", name: "Armadura Completa", system: { tipo: "pesada", equipado: true, armadura: { value: 8, maxAtr: 0 } } },
    ],
  });
  const resZero = buildDefenseBreakdown(heavyZero, {
    settings: { progressiveDefense: false, equipmentSlots: false },
    localize: identityLocalize,
  });
  const attrEntryZero = resZero.groups[0].entries.find((e) => e.label.includes("DES"));
  assert.equal(attrEntryZero.numeric, 0);
  assert.equal(resZero.groups.find((g) => g.id === "unattributed"), undefined);

  const heavyCap2 = makeActor({
    defesa: { value: 20 },
    atributos: { des: { value: 4 } },
    items: [
      { type: "equipamento", name: "Meia Armadura", system: { tipo: "pesada", equipado: true, armadura: { value: 8, maxAtr: 2 } } },
    ],
  });
  const resCap2 = buildDefenseBreakdown(heavyCap2, {
    settings: { progressiveDefense: false, equipmentSlots: false },
    localize: identityLocalize,
  });
  const attrEntryCap2 = resCap2.groups[0].entries.find((e) => e.label.includes("DES"));
  assert.equal(attrEntryCap2.numeric, 2);
  assert.equal(resCap2.groups.find((g) => g.id === "unattributed"), undefined);

  const lightNeg = makeActor({
    defesa: { value: 11 },
    atributos: { des: { value: -2 } },
    items: [
      { type: "equipamento", name: "Couro Batido", system: { tipo: "leve", equipado: true, armadura: { value: 3 } } },
    ],
  });
  const resNeg = buildDefenseBreakdown(lightNeg, {
    settings: { progressiveDefense: false, equipmentSlots: false },
    localize: identityLocalize,
  });
  const attrEntryNeg = resNeg.groups[0].entries.find((e) => e.label.includes("DES"));
  assert.equal(attrEntryNeg.numeric, -2);
  assert.equal(resNeg.groups.find((g) => g.id === "unattributed"), undefined);
});

test("Defense: outros in _source + AE on outros avoids double counting; ignores pda and value", () => {
  const actor = makeActor({
    defesa: { value: 20, outros: 7, bonus: ["@meionivel"], condi: -2 },
    sourceDefesa: { outros: 2 },
    atributos: { des: { value: 2 } },
    nivel: 6,
    appliedEffects: [
      {
        name: "Armadura Arcana",
        isTemporary: true,
        changes: [
          { key: "system.attributes.defesa.outros", type: "add", value: "5" },
          { key: "system.attributes.defesa.pda", type: "add", value: "-2" },
          { key: "system.attributes.defesa.value", type: "add", value: "99" },
        ],
      },
      {
        name: "Égide Sagrada",
        isTemporary: false,
        changes: [{ key: "system.attributes.defesa.bonus", type: "add", value: "@meionivel" }],
      },
      {
        name: "Caído",
        statuses: new Set(["caido"]),
        changes: [{ key: "system.attributes.defesa.condi", type: "add", value: "-2" }],
      },
    ],
  });
  // 10 (base) + 2 (DES) + 2 (manual outros) + 5 (Armadura Arcana) + 3 (Égide @meionivel) - 2 (Caído) = 20
  const res = buildDefenseBreakdown(actor, {
    settings: { progressiveDefense: false, equipmentSlots: false },
    localize: identityLocalize,
  });
  assert.equal(res.total, 20);
  assert.equal(res.meta.outrosSource, 2);
  assert.equal(res.meta.outrosDerived, 7);
  assert.equal(res.meta.outrosHasEffectDelta, true);
  assert.equal(res.groups.find((g) => g.id === "unattributed"), undefined);
  // Temp effects: +5 (Armadura Arcana) and -2 (Caído) -> mixed!
  assert.equal(res.state, "mixed");
  const efNames = res.groups.find((g) => g.id === "effects").entries.map((e) => e.label);
  assert.deepEqual(efNames, ["Armadura Arcana", "Égide Sagrada", "Caído"]);
});

test("Defense: indirect AE on attribute shown in detail without double counting; respects heavy armor clamp for state", () => {
  const actorHeavy = makeActor({
    defesa: { value: 18 },
    atributos: { des: { value: 4 } },
    items: [
      { type: "equipamento", name: "Completa", system: { tipo: "pesada", equipado: true, armadura: { value: 8, maxAtr: 0 } } },
    ],
    appliedEffects: [
      {
        name: "Velocidade",
        isTemporary: true,
        changes: [{ key: "system.atributos.des.bonus", type: "add", value: "2" }],
      },
    ],
  });
  const resHeavy = buildDefenseBreakdown(actorHeavy, {
    settings: { progressiveDefense: false, equipmentSlots: false },
    localize: identityLocalize,
  });
  // Clamped to 0 with and without Velocidade -> state stays neutral!
  assert.equal(resHeavy.state, "neutral");

  const actorLight = makeActor({
    defesa: { value: 14 },
    atributos: { des: { value: 4 } },
    appliedEffects: [
      {
        name: "Velocidade",
        isTemporary: true,
        changes: [{ key: "system.atributos.des.bonus", type: "add", value: "2" }],
      },
    ],
  });
  const resLight = buildDefenseBreakdown(actorLight, {
    settings: { progressiveDefense: false, equipmentSlots: false },
    localize: identityLocalize,
  });
  assert.equal(resLight.state, "buffed");
  const attrEntry = resLight.groups[0].entries.find((e) => e.label.includes("DES"));
  assert.ok(attrEntry.detail.includes("Velocidade +2"));
  assert.equal(resLight.groups.find((g) => g.id === "unattributed"), undefined);
});

test("Defense: override & non-deterministic 1d4 stay conservative (neutral state)", () => {
  const actor = makeActor({
    atributos: { des: { value: 3 } },
    defesa: { base: 18, bonus: ["1d4"], value: 21 },
    sourceDefesa: { base: 10 },
    appliedEffects: [
      {
        name: "Pele de Pedra",
        isTemporary: true,
        changes: [{ key: "system.attributes.defesa.base", type: "override", value: "18" }],
      },
      {
        name: "Sorte Caótica",
        isTemporary: true,
        changes: [{ key: "system.attributes.defesa.bonus", type: "add", value: "1d4" }],
      },
    ],
  });
  const res = buildDefenseBreakdown(actor, {
    settings: { progressiveDefense: false, equipmentSlots: false },
    localize: identityLocalize,
  });
  assert.equal(res.total, 21);
  assert.equal(res.state, "neutral");
  const baseEntry = res.groups.find((g) => g.id === "permanent").entries[0];
  assert.equal(baseEntry.numeric, 18);
  const efEntries = res.groups.find((g) => g.id === "effects").entries;
  assert.equal(efEntries[0].kind, "override");
  assert.equal(efEntries[1].kind, "note");
});

test("Defense: permanent effect with durationScene=false is NOT flagged as temporary buff", () => {
  const actor = makeActor({
    defesa: { bonus: ["+2"], value: 12 },
    appliedEffects: [
      {
        name: "Esquiva",
        isTemporary: false,
        flags: { tormenta20: { durationScene: false } },
        system: { changes: [{ key: "system.attributes.defesa.bonus", type: "add", value: "2" }] },
      },
    ],
  });
  const res = buildDefenseBreakdown(actor, {
    settings: { progressiveDefense: false, equipmentSlots: false },
    localize: identityLocalize,
  });
  assert.equal(res.total, 12);
  assert.equal(res.state, "neutral");
  const efEntries = res.groups.find((g) => g.id === "effects").entries;
  assert.equal(efEntries[0].isTemporary, false);
});

test("Defense: phase=final changes are ignored and duplicate +2/+2 changes are preserved", () => {
  const actor = makeActor({
    defesa: { bonus: ["+2", "+2"], value: 14 },
    appliedEffects: [
      {
        name: "Bônus Duplo",
        isTemporary: true,
        system: {
          changes: [
            { key: "system.attributes.defesa.bonus", type: "add", value: "2", phase: "initial" },
            { key: "system.attributes.defesa.bonus", type: "add", value: "2", phase: "initial" },
            { key: "system.attributes.defesa.bonus", type: "add", value: "5", phase: "final" },
          ],
        },
      },
    ],
  });
  const res = buildDefenseBreakdown(actor, {
    settings: { progressiveDefense: false, equipmentSlots: false },
    localize: identityLocalize,
  });
  assert.equal(res.total, 14);
  assert.equal(res.state, "buffed");
  const efEntries = res.groups.find((g) => g.id === "effects").entries;
  assert.equal(efEntries.length, 2);
  assert.equal(efEntries.reduce((acc, e) => acc + e.numeric, 0), 4);
});

test("Defense & SpellDC: wildcard system.atributos.*.bonus effects are detected", () => {
  const actor = makeActor({
    nivel: 4,
    conjuracao: "car",
    atributos: {
      des: { base: 2, bonus: 2, value: 4 },
      car: { base: 3, bonus: 2, value: 5 },
    },
    defesa: { atributo: "des", value: 14 },
    appliedEffects: [
      {
        name: "Bênção Universal",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.*.bonus", type: "add", value: "2" }] },
      },
    ],
  });
  const def = buildDefenseBreakdown(actor, {
    settings: { progressiveDefense: false, equipmentSlots: false },
    localize: identityLocalize,
  });
  assert.equal(def.state, "buffed");
  const defAttrEntry = def.groups.find((g) => g.id === "permanent").entries.find((e) => e.detail?.includes("Bênção Universal"));
  assert.ok(defAttrEntry);

  const dc = buildSpellDCBreakdown(actor, { localize: identityLocalize });
  assert.equal(dc.total, 17); // 10 + 2 + 5
  assert.equal(dc.state, "buffed");
  const dcAttrEntry = dc.groups.find((g) => g.id === "permanent").entries.find((e) => e.detail?.includes("Bênção Universal"));
  assert.ok(dcAttrEntry);
});

test("SpellDC: faithful 10 + floor(nivel/2) + attr; AE on attributes.cd is informational note; divergent spells ignore no-save spells", () => {
  const actor = makeActor({
    nivel: 6,
    conjuracao: "int",
    atributos: { int: { value: 4 } },
    cd: 15, // e.g., 13 + 2 from an AE on attributes.cd
    appliedEffects: [
      {
        name: "Foco Arcano",
        isTemporary: false,
        changes: [{ key: "system.attributes.cd", type: "add", value: "2" }],
      },
    ],
    items: [
      // No save (empty txt & empty bonus) -> must NOT count as divergent!
      { type: "magia", name: "Armadura Arcana", system: { resistencia: { txt: "", atributo: "", bonus: "", cd: 0 } } },
      // Matches reference DC (17)
      { type: "magia", name: "Bola de Fogo", system: { resistencia: { txt: "Reflexos reduz à metade", atributo: "int", bonus: "0", cd: 17 } } },
      // Divergent CD (19)
      { type: "magia", name: "Seta Infalível Especial", system: { resistencia: { txt: "Fortitude parcial", atributo: "sab", bonus: "2", cd: 19 } } },
    ],
  });

  const res = buildSpellDCBreakdown(actor, { localize: identityLocalize });
  // 10 + 3 (half level) + 4 (INT) = 17 (NOT 19!)
  assert.equal(res.total, 17);
  assert.equal(res.meta.divergentCount, 1);
  assert.equal(res.groups.find((g) => g.id === "effects").entries[0].kind, "note");
  assert.equal(res.notes.length, 2);
});

test("Defense: T20 math functions floor/min with substituted @paths in defesa.bonus[] are attributed by power name", () => {
  const actor = makeActor({
    nivel: 13,
    atributos: { des: { value: 6 }, car: { value: 3 } },
    defesa: {
      atributo: "des",
      bonus: ["floor((13 - 3)/4 + 1)", "(min(13,3))"],
      value: 22,
    },
    rollData: { nivel: 13, car: 3, nvl: { bucaneiro: 13 } },
    appliedEffects: [
      {
        name: "Esquiva Sagaz",
        isTemporary: false,
        system: { changes: [{ key: "system.attributes.defesa.bonus", type: "add", value: "floor((@nvl.bucaneiro - 3)/4 + 1)" }] },
      },
      {
        name: "Insolência",
        isTemporary: false,
        system: { changes: [{ key: "system.attributes.defesa.bonus", type: "add", value: "(min(@nivel,@car))" }] },
      },
    ],
  });
  const res = buildDefenseBreakdown(actor, {
    settings: { progressiveDefense: false, equipmentSlots: false },
    localize: identityLocalize,
  });
  assert.equal(res.total, 22);
  assert.equal(res.groups.find((g) => g.id === "unattributed"), undefined);
  const efEntries = res.groups.find((g) => g.id === "effects").entries;
  assert.equal(efEntries.length, 2);
  const byLabel = new Map(efEntries.map((e) => [e.label, e.numeric]));
  assert.equal(byLabel.get("Esquiva Sagaz"), 3);
  assert.equal(byLabel.get("Insolência"), 3);
});

test("SpellDC: empty conjuracao handled safely without NaN", () => {
  const actor = makeActor({ nivel: 1, conjuracao: "" });
  const res = buildSpellDCBreakdown(actor, { localize: identityLocalize });
  assert.equal(res.total, 10);
  assert.equal(res.meta.castAttrKey, "");
});

test("Effects eligibility: Foundry v14 shouldApplyChange(change, options) accepts valid effects, rejects disallowed ones, and rejects wildcard .base", () => {
  const foundryNativeShouldApply = (change, options) => {
    assert.equal(typeof change?.key, "string");
    assert.equal(typeof options?.phase, "string");
    const chPhase = change.phase ?? "initial";
    return chPhase === options.phase;
  };
  const actor = makeActor({
    nivel: 4,
    conjuracao: "int",
    atributos: { des: { value: 2 }, int: { value: 3 } },
    defesa: { bonus: ["+2"], value: 14 },
    appliedEffects: [
      {
        name: "Escudo da Fé",
        isTemporary: true,
        shouldApplyChange: foundryNativeShouldApply,
        system: { changes: [{ key: "system.attributes.defesa.bonus", type: "add", value: "2", phase: "initial" }] },
      },
      {
        name: "Aura Rejeitada",
        isTemporary: true,
        shouldApplyChange: (change, options) => {
          assert.equal(typeof change?.key, "string");
          assert.equal(typeof options?.phase, "string");
          return false;
        },
        system: { changes: [{ key: "system.attributes.defesa.outros", type: "add", value: "4", phase: "initial" }] },
      },
      {
        name: "Wildcard Base Inválido",
        isTemporary: true,
        shouldApplyChange: foundryNativeShouldApply,
        system: { changes: [{ key: "system.atributos.*.base", type: "add", value: "2", phase: "initial" }] },
      },
    ],
  });
  const def = buildDefenseBreakdown(actor, {
    settings: { progressiveDefense: false, equipmentSlots: false },
    localize: identityLocalize,
  });
  assert.equal(def.total, 14);
  assert.equal(def.state, "buffed");
  const efEntries = def.groups.find((g) => g.id === "effects").entries;
  assert.equal(efEntries.length, 1);
  assert.equal(efEntries[0].label, "Escudo da Fé");
  assert.equal(efEntries[0].numeric, 2);

  const dc = buildSpellDCBreakdown(actor, { localize: identityLocalize });
  assert.equal(dc.state, "neutral");
});

test("Defense: native subtract mode on outros produces signed negative delta and debuffed state", () => {
  const actor = makeActor({
    atributos: { des: { value: 2 } },
    defesa: { outros: -2, value: 10 },
    sourceDefesa: { outros: 0 },
    appliedEffects: [
      {
        name: "Postura Exposta",
        isTemporary: true,
        system: { changes: [{ key: "system.attributes.defesa.outros", type: "subtract", value: "2" }] },
      },
    ],
  });
  const res = buildDefenseBreakdown(actor, {
    settings: { progressiveDefense: false, equipmentSlots: false },
    localize: identityLocalize,
  });
  assert.equal(res.total, 10);
  assert.equal(res.state, "debuffed");
  const efEntries = res.groups.find((g) => g.id === "effects").entries;
  assert.equal(efEntries[0].numeric, -2);
  assert.equal(efEntries[0].valueText, "-2");
});

test("Phase separation: final-phase bonus/condi/.value do not leak into Defense; final .value buffs SpellDC while final .bonus/.base do not", () => {
  const actor = makeActor({
    nivel: 6,
    conjuracao: "int",
    atributos: { des: { value: 4 }, int: { value: 5 } }, // des was 2 before final .value +2; int was 3 before final .value +2
    defesa: {
      atributo: "des",
      bonus: ["+5"], // added in phase="final" AFTER prepareDefense
      condi: -3, // added in phase="final" AFTER prepareDefense
      value: 12, // 10 + 2 DES (pre-final)
    },
    appliedEffects: [
      {
        name: "Bônus Final",
        isTemporary: true,
        system: {
          changes: [
            { key: "system.attributes.defesa.bonus", type: "add", value: "+5", phase: "final" },
            { key: "system.attributes.defesa.condi", type: "add", value: "-3", phase: "final" },
            { key: "system.atributos.des.value", type: "add", value: "2", phase: "final" },
            { key: "system.atributos.int.value", type: "add", value: "2", phase: "final" },
          ],
        },
      },
    ],
  });

  const def = buildDefenseBreakdown(actor, {
    settings: { progressiveDefense: false, equipmentSlots: false },
    localize: identityLocalize,
  });
  assert.equal(def.total, 12);
  assert.equal(def.state, "neutral");
  assert.equal(def.groups.find((g) => g.id === "unattributed"), undefined);
  assert.equal(def.groups.find((g) => g.id === "effects"), undefined);

  const dc = buildSpellDCBreakdown(actor, { localize: identityLocalize });
  assert.equal(dc.total, 18); // 10 + 3 + 5
  assert.equal(dc.state, "buffed");

  // Final-phase .bonus / .base run AFTER prepareAtributos and do NOT modify .value
  const actorLateBonus = makeActor({
    nivel: 6,
    conjuracao: "int",
    atributos: { des: { value: 3 }, int: { value: 3 } },
    defesa: { atributo: "des", value: 13 },
    appliedEffects: [
      {
        name: "Tarde Demais",
        isTemporary: true,
        system: {
          changes: [
            { key: "system.atributos.des.bonus", type: "add", value: "2", phase: "final" },
            { key: "system.atributos.int.bonus", type: "add", value: "2", phase: "final" },
            { key: "system.atributos.int.base", type: "add", value: "2", phase: "final" },
          ],
        },
      },
    ],
  });
  const defLate = buildDefenseBreakdown(actorLateBonus, {
    settings: { progressiveDefense: false, equipmentSlots: false },
    localize: identityLocalize,
  });
  assert.equal(defLate.total, 13);
  assert.equal(defLate.groups.find((g) => g.id === "unattributed"), undefined);
  const dcLate = buildSpellDCBreakdown(actorLateBonus, { localize: identityLocalize });
  assert.equal(dcLate.state, "neutral");
});

test("Tooltip HTML: escapes untrusted names, renders Temp/Condition tags and note classes", () => {
  const prevFoundry = globalThis.foundry;
  const prevGame = globalThis.game;
  globalThis.foundry = {
    utils: {
      escapeHTML: (s) => String(s ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;"),
    },
  };
  globalThis.game = { i18n: { localize: identityLocalize } };
  try {
    const html = buildStatBreakdownTooltipHTML({
      key: "defense",
      title: "Defesa",
      total: 16,
      state: "buffed",
      stateLabel: "Fortalecido",
      groups: [
        {
          id: "effects",
          label: "Efeitos Ativos",
          entries: [
            {
              label: "<script>alert(1)</script>",
              detail: "Detalhe <b>seguro</b>",
              valueText: "+2",
              numeric: 2,
              kind: "additive",
              isTemporary: true,
              isCondition: false,
            },
            {
              label: "Caído",
              valueText: "-2",
              numeric: -2,
              kind: "additive",
              isTemporary: true,
              isCondition: true,
            },
            {
              label: "Sorte Caótica",
              valueText: "1d4",
              numeric: null,
              kind: "note",
              isTemporary: true,
              isCondition: false,
            },
          ],
        },
      ],
      notes: ["Nota <img src=x onerror=alert(1)>"],
    }, { sheetId: "sheet-1", actorUuid: "Actor.abc" });

    assert.ok(!html.includes("<script>"));
    assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
    assert.ok(!html.includes("<img "));
    assert.ok(html.includes("is-temp"));
    assert.ok(html.includes("is-cond"));
    assert.ok(html.includes("is-note"));
    assert.ok(html.includes('tabindex="0"'));
  } finally {
    if (prevFoundry === undefined) delete globalThis.foundry;
    else globalThis.foundry = prevFoundry;
    if (prevGame === undefined) delete globalThis.game;
    else globalThis.game = prevGame;
  }
});

test("Direct initial .base AE does not produce false buff state in Defense or SpellDC", () => {
  const actor = makeActor({
    nivel: 6,
    conjuracao: "int",
    atributos: {
      des: { base: 4, racial: 0, bonus: 0, value: 2 },
      int: { base: 5, racial: 0, bonus: 0, value: 3 },
    },
    defesa: { atributo: "des", value: 12 },
    appliedEffects: [
      {
        name: "Base Direto",
        isTemporary: true,
        system: {
          changes: [
            { key: "system.atributos.des.base", type: "add", value: "2", phase: "initial" },
            { key: "system.atributos.int.base", type: "add", value: "2", phase: "initial" },
          ],
        },
      },
    ],
  });
  const def = buildDefenseBreakdown(actor, {
    settings: { progressiveDefense: false, equipmentSlots: false },
    localize: identityLocalize,
  });
  assert.equal(def.total, 12);
  assert.equal(def.state, "neutral");

  const dc = buildSpellDCBreakdown(actor, { localize: identityLocalize });
  assert.equal(dc.total, 16);
  assert.equal(dc.state, "neutral");
});

test("Defense: final-phase defesa.value is attributed and buffs state, while initial defesa.value is ignored", () => {
  const actor = makeActor({
    atributos: { des: { value: 2 } },
    defesa: { atributo: "des", value: 15 }, // 10 + 2 DES + 3 final defesa.value
    appliedEffects: [
      {
        name: "Barreira Final",
        isTemporary: true,
        system: { changes: [{ key: "system.attributes.defesa.value", type: "add", value: "3", phase: "final" }] },
      },
      {
        name: "Valor Inicial Sobrescrito",
        isTemporary: true,
        system: { changes: [{ key: "system.attributes.defesa.value", type: "add", value: "9", phase: "initial" }] },
      },
    ],
  });
  const res = buildDefenseBreakdown(actor, {
    settings: { progressiveDefense: false, equipmentSlots: false },
    localize: identityLocalize,
  });
  assert.equal(res.total, 15);
  assert.equal(res.state, "buffed");
  assert.equal(res.groups.find((g) => g.id === "unattributed"), undefined);
  const efEntries = res.groups.find((g) => g.id === "effects").entries;
  assert.equal(efEntries.length, 1);
  assert.equal(efEntries[0].label, "Barreira Final");
  assert.equal(efEntries[0].numeric, 3);
});

test("Defense: final-phase override on ability .value uses pre-final base+racial+bonus without phantom adjustment", () => {
  const actor = makeActor({
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 6 } },
    defesa: { atributo: "des", value: 12 }, // prepareDefense ran before final override (10 + 2)
    appliedEffects: [
      {
        name: "Forma Etérea",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.des.value", type: "override", value: "6", phase: "final" }] },
      },
    ],
  });
  const res = buildDefenseBreakdown(actor, {
    settings: { progressiveDefense: false, equipmentSlots: false },
    localize: identityLocalize,
  });
  assert.equal(res.total, 12);
  assert.equal(res.state, "neutral");
  assert.equal(res.groups.find((g) => g.id === "unattributed"), undefined);
  const attrRow = res.groups.find((g) => g.id === "permanent").entries.find((e) => e.label.includes("DES"));
  assert.equal(attrRow.numeric, 2);
});

test("Effects eligibility: exceptions thrown by shouldApplyChange propagate instead of being swallowed", () => {
  const actor = makeActor({
    atributos: { des: { value: 2 } },
    defesa: { value: 12 },
    appliedEffects: [
      {
        name: "Broken Effect",
        shouldApplyChange() {
          throw new Error("boom-eligibility");
        },
        system: { changes: [{ key: "system.attributes.defesa.outros", type: "add", value: "2" }] },
      },
    ],
  });
  assert.throws(
    () => buildDefenseBreakdown(actor, { settings: { progressiveDefense: false, equipmentSlots: false }, localize: identityLocalize }),
    /boom-eligibility/,
  );
});

