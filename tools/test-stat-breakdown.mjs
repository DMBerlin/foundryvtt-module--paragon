import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAbilityBreakdown,
  buildDefenseBreakdown,
  buildSkillBreakdown,
  buildSpellDCBreakdown,
  evaluateDeterministicFormula,
  resolveStatBreakdown,
  toFiniteNumber,
} from "../scripts/stat-breakdown.mjs";
import {
  buildStatBreakdownTooltipHTML,
  formatPinKeybindingLabel,
  matchesPinKeybinding,
} from "../scripts/tooltip.mjs";

const identityLocalize = (key, data) => {
  if (!data) return key;
  return `${key}:${JSON.stringify(data)}`;
};

function makeActor({
  defesa = {},
  sourceDefesa = null,
  atributos = {},
  sourceAtributos = null,
  pericias = {},
  sourcePericias = null,
  modificadores = {},
  tracos = {},
  treino = 2,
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
    pda: fullDef.pda,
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
        treino,
        conjuracao,
        cd,
      },
      atributos: fullAttrs,
      pericias,
      modificadores,
      tracos,
    },
    _source: {
      system: {
        attributes: {
          defesa: srcDef,
        },
        ...(sourceAtributos ? { atributos: sourceAtributos } : {}),
        ...(sourcePericias ? { pericias: sourcePericias } : {}),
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

test("Ability: base + racial + permanent/temporary AEs (direct & wildcard) sum with zero unattributed", () => {
  const actor = makeActor({
    atributos: {
      for: { base: 3, racial: 1, bonus: 4, value: 8 },
    },
    appliedEffects: [
      {
        name: "Cinturão do Gigante",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "2", phase: "initial" }] },
      },
      {
        name: "Alterar Tamanho",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "1", phase: "initial" }] },
      },
      {
        name: "Bênção Universal",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.*.bonus", type: "add", value: "1", phase: "initial" }] },
      },
    ],
  });
  const res = buildAbilityBreakdown(actor, "for", { localize: identityLocalize });
  assert.equal(res.key, "ability:for");
  assert.equal(res.total, 8);
  assert.equal(res.totalText, "+8");
  assert.equal(res.state, "buffed");
  assert.equal(res.pinHintKey, "PARAGON.Breakdown.PinHintRoll");
  assert.equal(res.groups.find((g) => g.id === "unattributed"), undefined);
  const perm = res.groups.find((g) => g.id === "permanent").entries;
  assert.equal(perm.length, 2);
  assert.equal(perm[0].numeric, 3);
  assert.equal(perm[1].numeric, 1);
  const effs = res.groups.find((g) => g.id === "effects").entries;
  assert.equal(effs.length, 3);
  assert.deepEqual(effs.map((e) => [e.label, e.numeric]), [
    ["Cinturão do Gigante", 2],
    ["Alterar Tamanho", 1],
    ["Bênção Universal", 1],
  ]);

  // Also works through resolveStatBreakdown("ability:for", ...)
  const viaResolver = resolveStatBreakdown("ability:for", actor, { localize: identityLocalize });
  assert.equal(viaResolver.total, 8);
  assert.equal(buildAbilityBreakdown(actor, "invalid"), null);
});

test("Ability: ignores .base/.racial AEs in both phases and .bonus in final phase, while attributing final .value", () => {
  const actor = makeActor({
    atributos: {
      sab: { base: 2, racial: 0, bonus: 0, value: 4 }, // 2 base + 2 final .value
    },
    appliedEffects: [
      {
        name: "Ignorados",
        isTemporary: true,
        system: {
          changes: [
            { key: "system.atributos.sab.base", type: "add", value: "3", phase: "initial" },
            { key: "system.atributos.sab.racial", type: "add", value: "2", phase: "initial" },
            { key: "system.atributos.*.base", type: "add", value: "2", phase: "initial" },
            { key: "system.atributos.sab.bonus", type: "add", value: "5", phase: "final" },
          ],
        },
      },
      {
        name: "Clareza Final",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.sab.value", type: "add", value: "2", phase: "final" }] },
      },
    ],
  });
  const res = buildAbilityBreakdown(actor, "sab", { localize: identityLocalize });
  assert.equal(res.total, 4);
  assert.equal(res.state, "buffed");
  assert.equal(res.groups.find((g) => g.id === "unattributed"), undefined);
  const effs = res.groups.find((g) => g.id === "effects").entries;
  assert.equal(effs.length, 1);
  assert.equal(effs[0].label, "Clareza Final");
  assert.equal(effs[0].numeric, 2);
});

test("Ability: negative base, subtract mode condition, and mixed state", () => {
  const actor = makeActor({
    atributos: {
      car: { base: -1, racial: 0, bonus: -2, value: -3 },
    },
    appliedEffects: [
      {
        name: "Exausto",
        statuses: new Set(["exausto"]),
        system: { changes: [{ key: "system.atributos.car.bonus", type: "subtract", value: "2", phase: "initial" }] },
      },
    ],
  });
  const res = buildAbilityBreakdown(actor, "car", { localize: identityLocalize });
  assert.equal(res.total, -3);
  assert.equal(res.totalText, "-3");
  assert.equal(res.state, "debuffed");
  assert.equal(res.groups.find((g) => g.id === "unattributed"), undefined);
  const ef = res.groups.find((g) => g.id === "effects").entries[0];
  assert.equal(ef.numeric, -2);
  assert.equal(ef.isCondition, true);
});

test("Ability: non-additive override on .bonus respects priority order, ignores final .bonus, and avoids double-counting", () => {
  const actor = makeActor({
    sourceAtributos: { int: { base: 3, racial: 0, bonus: 1 } },
    atributos: { int: { base: 3, racial: 0, bonus: 10, value: 8 } }, // prepared .bonus includes final +5, which T20 never adds to .value
    appliedEffects: [
      {
        name: "Bônus Anterior",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.int.bonus", type: "add", value: "2", phase: "initial", priority: 20 }] },
      },
      {
        name: "Intelecto Sobrescrito",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.int.bonus", type: "override", value: "4", phase: "initial", priority: 50 }] },
      },
      {
        name: "Bônus Posterior",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.int.bonus", type: "add", value: "1", phase: "initial", priority: 60 }] },
      },
      {
        name: "Bônus Final Ignorado",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.int.bonus", type: "add", value: "5", phase: "final", priority: 20 }] },
      },
    ],
  });
  const res = buildAbilityBreakdown(actor, "int", { localize: identityLocalize });
  assert.equal(res.total, 8); // 3 base + (4 override + 1 posterior)
  assert.equal(res.state, "buffed"); // only Bônus Posterior (+1) survived
  assert.equal(res.groups.find((g) => g.id === "unattributed"), undefined);
  const effs = res.groups.find((g) => g.id === "effects").entries;
  const byLabel = new Map(effs.map((e) => [e.label, e]));
  assert.equal(byLabel.get("Bônus Anterior").numeric, null);
  assert.equal(byLabel.get("Intelecto Sobrescrito").numeric, 4);
  assert.equal(byLabel.get("Bônus Posterior").numeric, 1);
  assert.equal(byLabel.has("Bônus Final Ignorado"), false);
});

test("Ability: permanent final .value override supersedes earlier temporary initial .value without false buff or phantom adjustment", () => {
  const actor = makeActor({
    sourceAtributos: { for: { base: 2, racial: 1, bonus: 0 } },
    atributos: { for: { base: 2, racial: 1, bonus: 0, value: 3 } },
    appliedEffects: [
      {
        name: "Fúria Temporária",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "2", phase: "initial" }] },
      },
      {
        name: "Forma Fixa",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "3", phase: "final" }] },
      },
    ],
  });
  const res = buildAbilityBreakdown(actor, "for", { localize: identityLocalize });
  assert.equal(res.total, 3);
  assert.equal(res.state, "neutral");
  assert.equal(res.groups.find((g) => g.id === "unattributed"), undefined);
});

test("Ability: initial formula @for evaluates against pre-phase base+racial instead of finished total", () => {
  const actor = makeActor({
    sourceAtributos: { for: { base: 2, racial: 0, bonus: 1 } },
    atributos: { for: { base: 2, racial: 0, bonus: 3, value: 5 } }, // 2 base + 1 manual + 2 (@for pre-phase)
    rollData: { for: 5 },
    appliedEffects: [
      {
        name: "Dobro de Força",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "@for", phase: "initial" }] },
      },
    ],
  });
  const res = buildAbilityBreakdown(actor, "for", { localize: identityLocalize });
  assert.equal(res.total, 5);
  assert.equal(res.state, "buffed");
  assert.equal(res.groups.find((g) => g.id === "unattributed"), undefined);
  const ef = res.groups.find((g) => g.id === "effects").entries[0];
  assert.equal(ef.numeric, 2);
  assert.equal(ef.valueText, "+2");
});

test("Ability: fractional bonuses (+0.5) are preserved without truncation", () => {
  const actor = makeActor({
    sourceAtributos: { con: { base: 2, racial: 0, bonus: 0 } },
    atributos: { con: { base: 2, racial: 0, bonus: 0.5, value: 2.5 } },
    appliedEffects: [
      {
        name: "Vigor Parcial",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.con.bonus", type: "add", value: "0.5", phase: "initial" }] },
      },
    ],
  });
  const res = buildAbilityBreakdown(actor, "con", { localize: identityLocalize });
  assert.equal(res.total, 2.5);
  assert.equal(res.totalText, "+2.5");
  assert.equal(res.state, "buffed");
  assert.equal(res.groups.find((g) => g.id === "unattributed"), undefined);
  const ef = res.groups.find((g) => g.id === "effects").entries[0];
  assert.equal(ef.numeric, 0.5);
  assert.equal(ef.valueText, "+0.5");
});

test("Ability: cross-ability final formula @for reads pre-final FOR instead of post-final override", () => {
  const actor = makeActor({
    sourceAtributos: {
      for: { base: 2, racial: 0, bonus: 0 },
      des: { base: 1, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 2, racial: 0, bonus: 0, value: -2 },
      des: { base: 1, racial: 0, bonus: 0, value: 3 },
    },
    rollData: { for: -2, des: 3 },
    appliedEffects: [
      {
        name: "Força Reduzida",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "-2", phase: "final" }] },
      },
      {
        name: "Impulso de Força",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.des.value", type: "add", value: "@for", phase: "final" }] },
      },
    ],
  });
  const res = buildAbilityBreakdown(actor, "des", { localize: identityLocalize });
  assert.equal(res.total, 3);
  assert.equal(res.state, "buffed");
  assert.equal(res.groups.find((g) => g.id === "unattributed"), undefined);
  const ef = res.groups.find((g) => g.id === "effects").entries[0];
  assert.equal(ef.numeric, 2);
  assert.equal(ef.valueText, "+2");
});

test("Ability: native downgrade and min -5 clamp erase ineffective temporary buffs/debuffs", () => {
  const actorDowngrade = makeActor({
    sourceAtributos: { for: { base: 2, racial: 0, bonus: 0 } },
    atributos: { for: { base: 2, racial: 0, bonus: 2, value: 2 } },
    appliedEffects: [
      {
        name: "Buff Temporário",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "2", phase: "initial" }] },
      },
      {
        name: "Teto Permanente",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.for.value", type: "downgrade", value: "2", phase: "final" }] },
      },
    ],
  });
  const resDown = buildAbilityBreakdown(actorDowngrade, "for", { localize: identityLocalize });
  assert.equal(resDown.total, 2);
  assert.equal(resDown.state, "neutral");
  assert.equal(resDown.groups.find((g) => g.id === "unattributed"), undefined);

  const actorFloor = makeActor({
    sourceAtributos: { con: { base: -5, racial: 0, bonus: 0 } },
    atributos: { con: { base: -5, racial: 0, bonus: 0, value: -5 } },
    appliedEffects: [
      {
        name: "Exaustão no Piso",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.con.value", type: "add", value: "-2", phase: "final" }] },
      },
    ],
  });
  const resFloor = buildAbilityBreakdown(actorFloor, "con", { localize: identityLocalize });
  assert.equal(resFloor.total, -5);
  assert.equal(resFloor.state, "neutral");
  assert.equal(resFloor.groups.find((g) => g.id === "unattributed"), undefined);
});

test("Ability: permanent final override referencing @for preserves temporary buff state; temp override/multiply classify state", () => {
  const actorDep = makeActor({
    sourceAtributos: { for: { base: 2, racial: 0, bonus: 0 } },
    atributos: { for: { base: 2, racial: 0, bonus: 2, value: 4 } },
    rollData: { for: 4 },
    appliedEffects: [
      {
        name: "Força Temporária",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "2", phase: "initial" }] },
      },
      {
        name: "Cópia Permanente",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "@for", phase: "final" }] },
      },
    ],
  });
  const resDep = buildAbilityBreakdown(actorDep, "for", { localize: identityLocalize });
  assert.equal(resDep.total, 4);
  assert.equal(resDep.state, "buffed");
  assert.equal(resDep.groups.find((g) => g.id === "unattributed"), undefined);

  // Self-consuming override (= @for) keeps prior temp row active (not superseded) while explaining it was consumed
  const effs = resDep.groups.find((g) => g.id === "effects").entries;
  assert.equal(effs[0].superseded, false);
  assert.equal(effs[0].isTemporary, true);
  assert.equal(effs[0].kind, "note");
  assert.equal(effs[0].detail, "PARAGON.Breakdown.ConsumedByOverride");

  // Constant override (= 0) marks prior base row as Superseded
  const actorTempOverride = makeActor({
    sourceAtributos: { for: { base: 3, racial: 0, bonus: 0 } },
    atributos: { for: { base: 3, racial: 0, bonus: 0, value: 0 } },
    appliedEffects: [
      {
        name: "Fraqueza Súbita",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "0", phase: "final" }] },
      },
    ],
  });
  const resTempOv = buildAbilityBreakdown(actorTempOverride, "for", { localize: identityLocalize });
  assert.equal(resTempOv.state, "debuffed");
  assert.equal(resTempOv.groups.find((g) => g.id === "unattributed"), undefined);
  const baseEntry = resTempOv.groups.find((g) => g.id === "permanent").entries[0];
  assert.equal(baseEntry.superseded, true);
  assert.equal(baseEntry.detail, "PARAGON.Breakdown.Superseded");

  // Temporary multiply x2 from base 3 -> buffed, +3 attributed without unattributed
  const actorTempMul = makeActor({
    sourceAtributos: { for: { base: 3, racial: 0, bonus: 0 } },
    atributos: { for: { base: 3, racial: 0, bonus: 0, value: 6 } },
    appliedEffects: [
      {
        name: "Força Dobrada",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.value", type: "multiply", value: "2", phase: "final" }] },
      },
    ],
  });
  const resTempMul = buildAbilityBreakdown(actorTempMul, "for", { localize: identityLocalize });
  assert.equal(resTempMul.state, "buffed");
  assert.equal(resTempMul.groups.find((g) => g.id === "unattributed"), undefined);
  assert.equal(resTempMul.groups.find((g) => g.id === "effects").entries[0].numeric, 3);
});

test("Ability: live in-phase @atributos.for.value, uncertainty propagation, no-op below floor, and exact mixed counterfactual", () => {
  // 1. In-phase live nested @atributos.for.value sees earlier priority override in same phase
  const actorLive = makeActor({
    sourceAtributos: {
      for: { base: 2, racial: 0, bonus: 0 },
      des: { base: 2, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 2, racial: 0, bonus: 0, value: -2 },
      des: { base: 2, racial: 0, bonus: 0, value: 0 },
    },
    rollData: { for: -2, des: 0, atributos: { for: { value: -2 }, des: { value: 0 } } },
    appliedEffects: [
      {
        name: "FOR Fixada",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "-2", phase: "final", priority: 10 }] },
      },
      {
        name: "DES lê FOR live",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.des.value", type: "add", value: "@atributos.for.value", phase: "final", priority: 20 }] },
      },
    ],
  });
  const resLive = buildAbilityBreakdown(actorLive, "des", { localize: identityLocalize });
  assert.equal(resLive.state, "debuffed");
  assert.equal(resLive.groups.find((g) => g.id === "unattributed"), undefined);
  assert.equal(resLive.groups.find((g) => g.id === "effects").entries[0].numeric, -2);

  // 2. Uncertainty propagates from uncertain FOR (1d4) to DES reading @for
  const actorUncertain = makeActor({
    sourceAtributos: {
      for: { base: 5, racial: 0, bonus: 0 },
      des: { base: 1, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 5, racial: 0, bonus: 0, value: 4 },
      des: { base: 1, racial: 0, bonus: 0, value: 4 },
    },
    rollData: { for: 4, des: 4 },
    appliedEffects: [
      {
        name: "FOR Aleatória",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "1d4", phase: "initial" }] },
      },
      {
        name: "FOR +1",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "1", phase: "initial" }] },
      },
      {
        name: "DES = @for",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.des.value", type: "override", value: "@for", phase: "final" }] },
      },
    ],
  });
  const resUnc = buildAbilityBreakdown(actorUncertain, "des", { localize: identityLocalize });
  assert.equal(resUnc.state, "neutral");

  // 3. No-op downgrade below -5 floor does not manufacture a +1 buff
  const actorBelowFloor = makeActor({
    sourceAtributos: { con: { base: -5, racial: 0, bonus: -1 } },
    atributos: { con: { base: -5, racial: 0, bonus: -1, value: -6 } },
    appliedEffects: [
      {
        name: "Teto Inócuo",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.con.value", type: "downgrade", value: "-4", phase: "final" }] },
      },
    ],
  });
  const resFloorNoop = buildAbilityBreakdown(actorBelowFloor, "con", { localize: identityLocalize });
  assert.equal(resFloorNoop.state, "neutral");
  assert.equal(resFloorNoop.groups.find((g) => g.id === "unattributed"), undefined);

  // 4. Temp +2 and -1 erased by permanent final downgrade <= +2 stay neutral (not mixed)
  const actorErasedMix = makeActor({
    sourceAtributos: { for: { base: 3, racial: 0, bonus: 0 } },
    atributos: { for: { base: 3, racial: 0, bonus: 1, value: 2 } },
    appliedEffects: [
      {
        name: "Buff",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "2", phase: "initial" }] },
      },
      {
        name: "Debuff",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "-1", phase: "initial" }] },
      },
      {
        name: "Teto Fixo",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.for.value", type: "downgrade", value: "2", phase: "final" }] },
      },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorErasedMix, "for", { localize: identityLocalize }).state, "neutral");

  // 5. Override lowering +4 to +1 sets negative toneDelta so tooltip renders red (is-neg)
  const actorNegOv = makeActor({
    sourceAtributos: { for: { base: 4, racial: 0, bonus: 0 } },
    atributos: { for: { base: 4, racial: 0, bonus: 0, value: 1 } },
    appliedEffects: [
      {
        name: "Petrificar",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "1", phase: "final" }] },
      },
    ],
  });
  const resNegOv = buildAbilityBreakdown(actorNegOv, "for", { localize: identityLocalize });
  assert.equal(resNegOv.state, "debuffed");
  assert.equal(resNegOv.groups.find((g) => g.id === "effects").entries[0].toneDelta, -3);

  // 6. Reusing caller options object across actors never leaks cached simulation
  const sharedOpts = { localize: identityLocalize };
  const a1 = makeActor({ sourceAtributos: { sab: { base: 2 } }, atributos: { sab: { base: 2, value: 2 } } });
  const a2 = makeActor({ sourceAtributos: { sab: { base: 5 } }, atributos: { sab: { base: 5, value: 5 } } });
  assert.equal(buildAbilityBreakdown(a1, "sab", sharedOpts).total, 2);
  const r2 = buildAbilityBreakdown(a2, "sab", sharedOpts);
  assert.equal(r2.total, 5);
  assert.equal(r2.groups.find((g) => g.id === "permanent").entries[0].numeric, 5);
  assert.equal(r2.groups.find((g) => g.id === "unattributed"), undefined);
});

test("Ability: frozen scalar uncertainty snapshots, final .bonus live replay, self-consuming override, @atributoChave, upgrade, and _renderCache", () => {
  // 1a. False confidence prevented: FOR has initial 1d4 bonus, cleared by final override 0, DES += @for reads uncertain pre-final FOR -> neutral
  const actorFalseConf = makeActor({
    sourceAtributos: {
      for: { base: -3, racial: 0, bonus: 0 },
      des: { base: 2, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: -3, racial: 0, bonus: 4, value: 0 },
      des: { base: 2, racial: 0, bonus: 0, value: 3 },
    },
    appliedEffects: [
      {
        name: "FOR Aleatória",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "1d4", phase: "initial" }] },
      },
      {
        name: "FOR Fixa Final",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "0", phase: "final", priority: 10 }] },
      },
      {
        name: "DES +@for",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.des.value", type: "add", value: "@for", phase: "final", priority: 20 }] },
      },
    ],
  });
  const resFalseConf = buildAbilityBreakdown(actorFalseConf, "des", { localize: identityLocalize });
  assert.equal(resFalseConf.state, "neutral");

  // 1b. False uncertainty prevented: FOR is deterministic (+2) at phase start, later final 1d4 does NOT taint DES += @for
  const actorFalseUnc = makeActor({
    sourceAtributos: {
      for: { base: 2, racial: 0, bonus: 0 },
      des: { base: 1, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 2, racial: 0, bonus: 0, value: 5 },
      des: { base: 1, racial: 0, bonus: 0, value: 3 },
    },
    appliedEffects: [
      {
        name: "FOR Aleatória Final",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "1d4", phase: "final", priority: 10 }] },
      },
      {
        name: "DES +@for",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.des.value", type: "add", value: "@for", phase: "final", priority: 20 }] },
      },
    ],
  });
  const resFalseUnc = buildAbilityBreakdown(actorFalseUnc, "des", { localize: identityLocalize });
  assert.equal(resFalseUnc.state, "buffed");
  assert.equal(resFalseUnc.groups.find((g) => g.id === "unattributed"), undefined);
  assert.equal(resFalseUnc.groups.find((g) => g.id === "effects").entries[0].numeric, 2);

  // 2. Final-phase .bonus updates live rollData for another ability's @atributos.for.bonus without altering FOR's own total
  const actorFinalBonus = makeActor({
    sourceAtributos: {
      for: { base: 1, racial: 0, bonus: 0 },
      des: { base: 2, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 1, racial: 0, bonus: 3, value: 1 },
      des: { base: 2, racial: 0, bonus: 0, value: 5 },
    },
    appliedEffects: [
      {
        name: "Bônus Final FOR",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "3", phase: "final", priority: 10 }] },
      },
      {
        name: "DES lê FOR.bonus",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.des.value", type: "add", value: "@atributos.for.bonus", phase: "final", priority: 20 }] },
      },
    ],
  });
  const resDesBonus = buildAbilityBreakdown(actorFinalBonus, "des", { localize: identityLocalize });
  assert.equal(resDesBonus.state, "buffed");
  assert.equal(resDesBonus.groups.find((g) => g.id === "unattributed"), undefined);
  assert.equal(resDesBonus.groups.find((g) => g.id === "effects").entries[0].numeric, 3);
  const resForOwn = buildAbilityBreakdown(actorFinalBonus, "for", { localize: identityLocalize });
  assert.equal(resForOwn.state, "neutral");
  assert.equal(resForOwn.groups.find((g) => g.id === "effects"), undefined);

  // 3. Formula override consuming own attribute (@des * 2) does NOT strike out inputs as Superseded
  const actorSelfConsuming = makeActor({
    sourceAtributos: { des: { base: 1, racial: 0, bonus: 0 } },
    atributos: { des: { base: 1, racial: 0, bonus: 2, value: 6 } },
    appliedEffects: [
      {
        name: "Agilidade Temp",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "2", phase: "initial" }] },
      },
      {
        name: "Dobro Final",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.des.value", type: "override", value: "@des * 2", phase: "final" }] },
      },
    ],
  });
  const resSelf = buildAbilityBreakdown(actorSelfConsuming, "des", { localize: identityLocalize });
  assert.equal(resSelf.state, "buffed");
  assert.equal(resSelf.groups.find((g) => g.id === "unattributed"), undefined);
  const selfEffs = resSelf.groups.find((g) => g.id === "effects").entries;
  assert.equal(selfEffs[0].superseded, false);
  assert.equal(selfEffs[0].isTemporary, true);
  assert.equal(selfEffs[0].detail, "PARAGON.Breakdown.ConsumedByOverride");

  // 4. @atributoChave resolution, upgrade mode, interleaved initial priorities, and _renderCache reuse
  const actorMisc = makeActor({
    conjuracao: "int",
    sourceAtributos: {
      int: { base: 3, racial: 0, bonus: 0 },
      car: { base: 1, racial: 0, bonus: 0 },
    },
    atributos: {
      int: { base: 3, racial: 0, bonus: 0, value: 3 },
      car: { base: 1, racial: 0, bonus: 0, value: 4 },
    },
    appliedEffects: [
      {
        name: "Presença Arcana",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.car.value", type: "upgrade", value: "@atributoChave + 1", phase: "final" }] },
      },
    ],
  });
  const renderOpts = { localize: identityLocalize, _renderCache: {} };
  const resCar = buildAbilityBreakdown(actorMisc, "car", renderOpts);
  assert.equal(resCar.state, "buffed");
  assert.equal(resCar.groups.find((g) => g.id === "unattributed"), undefined);
  assert.equal(resCar.groups.find((g) => g.id === "effects").entries[0].numeric, 3);
  assert.ok(renderOpts._renderCache.abilitySim);
  const resInt = buildAbilityBreakdown(actorMisc, "int", renderOpts);
  assert.equal(resInt.total, 3);
});

test("Ability: live .base/.racial replay and exact override provenance (same-phase discarded vs indirect chain preserved)", () => {
  // 1. Direct temporary final FOR.base += 3 read by DES.value += @atributos.for.base -> DES buffed +4, FOR unaffected
  const actorBaseRef = makeActor({
    sourceAtributos: {
      for: { base: 1, racial: 0, bonus: 0 },
      des: { base: 2, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 4, racial: 0, bonus: 0, value: 1 },
      des: { base: 2, racial: 0, bonus: 0, value: 6 },
    },
    appliedEffects: [
      {
        name: "FOR Base Temp",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.base", type: "add", value: "3", phase: "final", priority: 10 }] },
      },
      {
        name: "DES lê FOR.base",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.des.value", type: "add", value: "@atributos.for.base", phase: "final", priority: 20 }] },
      },
    ],
  });
  const resDes = buildAbilityBreakdown(actorBaseRef, "des", { localize: identityLocalize });
  assert.equal(resDes.state, "buffed");
  assert.equal(resDes.groups.find((g) => g.id === "unattributed"), undefined);
  assert.equal(resDes.groups.find((g) => g.id === "effects").entries[0].numeric, 4);
  const resFor = buildAbilityBreakdown(actorBaseRef, "for", { localize: identityLocalize });
  assert.equal(resFor.state, "neutral");
  assert.equal(resFor.groups.find((g) => g.id === "effects"), undefined);

  // 2. Same-phase final add (+3) before final scalar override (= @des * 2) IS superseded (frozen @des excludes it)
  const actorDiscarded = makeActor({
    sourceAtributos: { des: { base: 2, racial: 0, bonus: 0 } },
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 4 } },
    appliedEffects: [
      {
        name: "Poção Final",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.des.value", type: "add", value: "3", phase: "final", priority: 20 }] },
      },
      {
        name: "Dobro",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.des.value", type: "override", value: "@des * 2", phase: "final", priority: 30 }] },
      },
    ],
  });
  const resDisc = buildAbilityBreakdown(actorDiscarded, "des", { localize: identityLocalize });
  assert.equal(resDisc.state, "neutral");
  const discEffs = resDisc.groups.find((g) => g.id === "effects").entries;
  assert.equal(discEffs[0].superseded, true);
  assert.equal(discEffs[0].isTemporary, false);
  assert.equal(discEffs[0].detail, "PARAGON.Breakdown.Superseded");
  // Base WAS in frozen @des, so Base is consumed (not superseded)
  assert.equal(resDisc.groups.find((g) => g.id === "permanent").entries[0].superseded, false);

  // 3. Indirect chain: DES +3 -> FOR += @atributos.des.value -> DES = @atributos.for.value preserves DES +3 (not superseded)
  const actorIndirect = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 2, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: 5 },
      des: { base: 2, racial: 0, bonus: 0, value: 5 },
    },
    appliedEffects: [
      {
        name: "DES Temp",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.des.value", type: "add", value: "3", phase: "final", priority: 10 }] },
      },
      {
        name: "FOR lê DES",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@atributos.des.value", phase: "final", priority: 20 }] },
      },
      {
        name: "DES = FOR",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.des.value", type: "override", value: "@atributos.for.value", phase: "final", priority: 30 }] },
      },
    ],
  });
  const resInd = buildAbilityBreakdown(actorIndirect, "des", { localize: identityLocalize });
  assert.equal(resInd.state, "buffed");
  const indEffs = resInd.groups.find((g) => g.id === "effects").entries;
  assert.equal(indEffs[0].superseded, false);
  assert.equal(indEffs[0].isTemporary, true);
});

test("Ability: surviving dependency graph (revived & double-overridden), leave-one-out mixed state, and mutated external @nivel uncertainty", () => {
  // 1. Revived input: DES base +2, initial +3, final = 1 (prio 10), final = @des * 2 (prio 20) -> potion IS in final deps (not superseded)
  const actorRevived = makeActor({
    sourceAtributos: { des: { base: 2, racial: 0, bonus: 0 } },
    atributos: { des: { base: 2, racial: 0, bonus: 3, value: 10 } },
    appliedEffects: [
      {
        name: "Poção Inicial",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "3", phase: "initial" }] },
      },
      {
        name: "Queda Intermediária",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.des.value", type: "override", value: "1", phase: "final", priority: 10 }] },
      },
      {
        name: "Dobro Final",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.des.value", type: "override", value: "@des * 2", phase: "final", priority: 20 }] },
      },
    ],
  });
  const resRev = buildAbilityBreakdown(actorRevived, "des", { localize: identityLocalize });
  assert.equal(resRev.state, "buffed");
  const revEffs = resRev.groups.find((g) => g.id === "effects").entries;
  assert.equal(revEffs[0].superseded, false); // Poção Inicial revived!
  assert.equal(revEffs[0].isTemporary, true);
  assert.equal(revEffs[1].superseded, true); // Queda Intermediária discarded!

  // 2. Consumed then replaced by constant override: Base + Plus -> O1 (= @atributos.for.value*2) -> O2 (= 3) -> Base, Plus, O1 all superseded
  const actorReplaced = makeActor({
    sourceAtributos: { for: { base: 2, racial: 0, bonus: 0 } },
    atributos: { for: { base: 2, racial: 0, bonus: 0, value: 3 } },
    appliedEffects: [
      {
        name: "Plus",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "1", phase: "final", priority: 20 }] },
      },
      {
        name: "O1",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "@atributos.for.value * 2", phase: "final", priority: 50 }] },
      },
      {
        name: "O2",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "3", phase: "final", priority: 60 }] },
      },
    ],
  });
  const resRep = buildAbilityBreakdown(actorReplaced, "for", { localize: identityLocalize });
  assert.equal(resRep.state, "neutral");
  assert.equal(resRep.groups.find((g) => g.id === "permanent").entries[0].superseded, true);
  const repEffs = resRep.groups.find((g) => g.id === "effects").entries;
  assert.equal(repEffs[0].superseded, true);
  assert.equal(repEffs[1].superseded, true);
  assert.equal(repEffs[2].superseded, false);

  // 3. Temp +3 and -1 followed by a permanent override = 2 stay neutral (sealed), while a temporary override = 2 is mixed
  const actorResetPerm = makeActor({
    sourceAtributos: { des: { base: 2, racial: 0, bonus: 0 } },
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      {
        name: "Temp +3",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.des.value", type: "add", value: "3", phase: "final", priority: 10 }] },
      },
      {
        name: "Temp -1",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.des.value", type: "add", value: "-1", phase: "final", priority: 20 }] },
      },
      {
        name: "Perm Reset = 2",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.des.value", type: "override", value: "2", phase: "final", priority: 30 }] },
      },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorResetPerm, "des", { localize: identityLocalize }).state, "neutral");

  const actorResetTemp = makeActor({
    sourceAtributos: { des: { base: 2, racial: 0, bonus: 0 } },
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      {
        name: "Temp +3",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.des.value", type: "add", value: "3", phase: "final", priority: 10 }] },
      },
      {
        name: "Temp -1",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.des.value", type: "add", value: "-1", phase: "final", priority: 20 }] },
      },
      {
        name: "Reset = 2",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.des.value", type: "override", value: "2", phase: "final", priority: 30 }] },
      },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorResetTemp, "des", { localize: identityLocalize }).state, "mixed");

  // 4. Formula referencing @nivel mutated by another ActiveEffect stays conservatively neutral
  const actorMutatedNivel = makeActor({
    nivel: 3,
    sourceAtributos: { des: { base: 2, racial: 0, bonus: 0 } },
    atributos: { des: { base: 2, racial: 0, bonus: -1, value: 1 } },
    rollData: { nivel: 3, des: 1 },
    appliedEffects: [
      {
        name: "Bônus por Nível",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "@nivel - 2", phase: "initial" }] },
      },
      {
        name: "Nível Alterado",
        isTemporary: false,
        system: { changes: [{ key: "system.attributes.nivel.value", type: "override", value: "3", phase: "final" }] },
      },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorMutatedNivel, "des", { localize: identityLocalize }).state, "neutral");
});

test("Ability: wildcard allowlist (*.base/*.racial ignored), @atributoChave mutation guard, redundant mixed state, and single-pass eligibility", () => {
  // 1. Wildcard *.base is ignored by T20; later formula reading @atributos.des.base sees original base (3), not 7
  const actorWildcard = makeActor({
    sourceAtributos: {
      for: { base: 2, racial: 0, bonus: 0 },
      des: { base: 3, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 2, racial: 0, bonus: 0, value: 1 },
      des: { base: 3, racial: 0, bonus: 0, value: 3 },
    },
    appliedEffects: [
      {
        name: "Wildcard Base Inválido",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.*.base", type: "add", value: "4", phase: "initial", priority: 10 }] },
      },
      {
        name: "Depende de DES Base",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@atributos.des.base - 4", phase: "initial", priority: 20 }] },
      },
    ],
  });
  const resWild = buildAbilityBreakdown(actorWildcard, "for", { localize: identityLocalize });
  assert.equal(resWild.state, "debuffed");
  assert.equal(resWild.groups.find((g) => g.id === "unattributed"), undefined);
  assert.equal(resWild.groups.find((g) => g.id === "effects").entries[0].valueText, "-1");

  // 2. @atributoChave mutated by AE on system.attributes.conjuracao stays conservatively neutral
  const actorMutatedCast = makeActor({
    sourceAtributos: {
      des: { base: 2, racial: 0, bonus: 0 },
      int: { base: 1, racial: 0, bonus: 0 },
      car: { base: 5, racial: 0, bonus: 0 },
    },
    atributos: {
      des: { base: 2, racial: 0, bonus: 0, value: 0 },
      int: { base: 1, racial: 0, bonus: 0, value: 1 },
      car: { base: 5, racial: 0, bonus: 0, value: 5 },
    },
    conjuracao: "car",
    appliedEffects: [
      {
        name: "Trocar Atributo-Chave",
        isTemporary: false,
        system: { changes: [{ key: "system.attributes.conjuracao", type: "override", value: "car", phase: "final", priority: 10 }] },
      },
      {
        name: "Ajuste por Chave",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.des.value", type: "add", value: "@atributoChave - 3", phase: "final", priority: 20 }] },
      },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorMutatedCast, "des", { localize: identityLocalize }).state, "neutral");

  // 3. Redundant temporary upgrades (two upgrade=4) + temporary -2 penalty -> mixed state
  const actorRedundant = makeActor({
    sourceAtributos: { for: { base: 0, racial: 0, bonus: 0 } },
    atributos: { for: { base: 0, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      {
        name: "Upgrade A",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.value", type: "upgrade", value: "4", phase: "final", priority: 10 }] },
      },
      {
        name: "Upgrade B",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.value", type: "upgrade", value: "4", phase: "final", priority: 20 }] },
      },
      {
        name: "Penalidade",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "-2", phase: "final", priority: 30 }] },
      },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorRedundant, "for", { localize: identityLocalize }).state, "mixed");

  // 4. Consumed-by-override entries show explanatory detail and shouldApplyChange is evaluated once per plan
  let eligibilityCalls = 0;
  const actorConsumed = makeActor({
    sourceAtributos: { for: { base: 2, racial: 0, bonus: 0 } },
    atributos: { for: { base: 2, racial: 0, bonus: 0, value: 4 } },
    appliedEffects: [
      {
        name: "Dobrar FOR",
        isTemporary: true,
        shouldApplyChange() { eligibilityCalls += 1; return true; },
        system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "@for * 2", phase: "final", priority: 50 }] },
      },
      {
        name: "Outro Temp",
        isTemporary: true,
        shouldApplyChange() { eligibilityCalls += 1; return true; },
        system: { changes: [{ key: "system.atributos.des.value", type: "add", value: "1", phase: "final", priority: 20 }] },
      },
    ],
  });
  const sharedOpts = { localize: identityLocalize, _renderCache: {} };
  const resConsumed = buildAbilityBreakdown(actorConsumed, "for", sharedOpts);
  buildAbilityBreakdown(actorConsumed, "des", sharedOpts);
  assert.equal(resConsumed.groups.find((g) => g.id === "permanent").entries[0].detail, "PARAGON.Breakdown.ConsumedByOverride");
  // Each effect's change is checked strictly once per cached render plan, never per counterfactual pass
  assert.equal(eligibilityCalls, 2);
});

test("Ability: initial-phase derived @path guard, reconciliation state guard, and both-sides redundant mixed state", () => {
  // 1. Initial-phase formula reading derived @attributes.defesa.value (source 10, prepared 12) stays conservatively neutral
  const actorDerivedDef = makeActor({
    sourceAtributos: { for: { base: 2, racial: 0, bonus: 0 } },
    atributos: { for: { base: 2, racial: 0, bonus: 0, value: 1 } },
    defesa: { value: 12, outros: 0 },
    rollData: { for: 1, attributes: { defesa: { value: 12 } } },
    appliedEffects: [
      {
        name: "Bônus por Defesa",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@attributes.defesa.value - 11", phase: "initial" }] },
      },
    ],
  });
  actorDerivedDef._source.system.attributes.defesa.value = 10;
  const resDef = buildAbilityBreakdown(actorDerivedDef, "for", { localize: identityLocalize });
  assert.equal(resDef.state, "neutral");
  assert.equal(resDef.groups.find((g) => g.id === "effects").entries[0].kind, "note");

  // 2. Both-sides redundant upgrades (two upgrade=4) + downgrades (two downgrade=2) -> mixed
  const actorBothSidesA = makeActor({
    sourceAtributos: { for: { base: 0, racial: 0, bonus: 0 } },
    atributos: { for: { base: 0, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "U1", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "upgrade", value: "4", phase: "final", priority: 10 }] } },
      { name: "U2", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "upgrade", value: "4", phase: "final", priority: 15 }] } },
      { name: "D1", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "downgrade", value: "2", phase: "final", priority: 20 }] } },
      { name: "D2", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "downgrade", value: "2", phase: "final", priority: 25 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorBothSidesA, "for", { localize: identityLocalize }).state, "mixed");

  // 3. Both-sides redundant upgrades (two upgrade=6) + bonus overrides (two bonus override=-2) -> mixed
  const actorBothSidesB = makeActor({
    sourceAtributos: { for: { base: 3, racial: 0, bonus: 0 } },
    atributos: { for: { base: 3, racial: 0, bonus: -2, value: 4 } },
    appliedEffects: [
      { name: "U1", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "upgrade", value: "6", phase: "initial", priority: 10 }] } },
      { name: "U2", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "upgrade", value: "6", phase: "initial", priority: 10 }] } },
      { name: "D1", isTemporary: true, system: { changes: [{ key: "system.atributos.for.bonus", type: "override", value: "-2", phase: "initial", priority: 50 }] } },
      { name: "D2", isTemporary: true, system: { changes: [{ key: "system.atributos.for.bonus", type: "override", value: "-2", phase: "initial", priority: 50 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorBothSidesB, "for", { localize: identityLocalize }).state, "mixed");

  // 4. Authoritative mismatch between replay and atr.value suppresses confident badge
  const actorMismatch = makeActor({
    sourceAtributos: { for: { base: 2, racial: 0, bonus: 0 } },
    atributos: { for: { base: 2, racial: 0, bonus: 0, value: 0 } },
    appliedEffects: [
      { name: "Buff +2", isTemporary: true, system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "2", phase: "initial" }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorMismatch, "for", { localize: identityLocalize }).state, "neutral");
});

test("Ability: final-phase derived counterfactual guard, stable T20 rollData scalars, unrounded meta.baseSource, and cross-ability redundant mixed state", () => {
  // 1. Final-phase formula reading @attributes.defesa.value keeps accurate receipt but stays neutral because counterfactual Defense changes
  const actorFinalDef = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 4, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 1, value: 1 },
      des: { base: 4, racial: 0, bonus: -4, value: 0 },
    },
    defesa: { value: 10, outros: 0 },
    rollData: { for: 1, des: 0, attributes: { defesa: { value: 10 } } },
    appliedEffects: [
      { name: "DES -4", isTemporary: true, system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "-4", phase: "initial" }] } },
      { name: "FOR +1", isTemporary: true, system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "1", phase: "initial" }] } },
      { name: "FOR por Defesa", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@attributes.defesa.value - 10", phase: "final" }] } },
    ],
  });
  actorFinalDef._source.system.attributes.defesa.value = 10;
  const resFinalDef = buildAbilityBreakdown(actorFinalDef, "for", { localize: identityLocalize });
  assert.equal(resFinalDef.state, "neutral");
  assert.equal(resFinalDef.groups.find((g) => g.id === "unattributed"), undefined);

  // 2. Stable Tormenta20 computed rollData keys (@patamar, @nvl.barbaro, @Tormenta2) remain deterministic in initial phase
  const actorStable = makeActor({
    sourceAtributos: { for: { base: 2, racial: 0, bonus: 0 } },
    atributos: { for: { base: 2, racial: 0, bonus: 0, value: 5 } },
    rollData: { for: 5, patamar: 1, nvl: { barbaro: 1 }, Tormenta2: 1 },
    appliedEffects: [
      { name: "Patamar", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@patamar", phase: "initial" }] } },
      { name: "Classe", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@nvl.barbaro", phase: "initial" }] } },
      { name: "Tormenta", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@Tormenta2", phase: "initial" }] } },
    ],
  });
  const resStable = buildAbilityBreakdown(actorStable, "for", { localize: identityLocalize });
  assert.equal(resStable.state, "buffed");
  assert.equal(resStable.groups.find((g) => g.id === "unattributed"), undefined);

  // 3. meta.baseSource preserves exact stored precision for editable form inputs
  const actorPrecise = makeActor({
    sourceAtributos: { for: { base: 1.23456, racial: 0, bonus: 0 } },
    atributos: { for: { base: 1.23456, racial: 0, bonus: 0, value: 1.23456 } },
  });
  assert.equal(buildAbilityBreakdown(actorPrecise, "for", { localize: identityLocalize }).meta.baseSource, 1.23456);

  // 4. Cross-ability redundant upgrades on DES flowing into FOR via = @des + redundant FOR caps -> mixed
  const actorCrossRedundant = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: 2 },
      des: { base: 0, racial: 0, bonus: 0, value: 4 },
    },
    appliedEffects: [
      { name: "DES U1", isTemporary: true, system: { changes: [{ key: "system.atributos.des.value", type: "upgrade", value: "4", phase: "initial", priority: 10 }] } },
      { name: "DES U2", isTemporary: true, system: { changes: [{ key: "system.atributos.des.value", type: "upgrade", value: "4", phase: "initial", priority: 15 }] } },
      { name: "FOR = DES", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "@des", phase: "final", priority: 10 }] } },
      { name: "FOR D1", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "downgrade", value: "2", phase: "final", priority: 20 }] } },
      { name: "FOR D2", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "downgrade", value: "2", phase: "final", priority: 25 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorCrossRedundant, "for", { localize: identityLocalize }).state, "mixed");
});

test("Ability: @patamar level-mutation guard, sign-reversing cross-ability redundant mixed, Foundry @-ref parity, and native isCondition", () => {
  // 1. Level-mutating effect invalidates @patamar so tier-boundary changes stay conservatively neutral
  const actorPatamar = makeActor({
    nivel: 5,
    sourceAtributos: { for: { base: 0, racial: 0, bonus: 0 } },
    atributos: { for: { base: 0, racial: 0, bonus: -1, value: 1 } },
    rollData: { for: 1, nivel: 5, patamar: 2 },
    appliedEffects: [
      {
        name: "Temp Nível +1 / FOR -1",
        isTemporary: true,
        system: {
          changes: [
            { key: "system.attributes.nivel.value", type: "add", value: "1", phase: "initial" },
            { key: "system.atributos.for.bonus", type: "add", value: "-1", phase: "initial" },
          ],
        },
      },
      {
        name: "Bônus de Patamar",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@patamar", phase: "final" }] },
      },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorPatamar, "for", { localize: identityLocalize }).state, "neutral");

  // 2. Sign-reversing formula `= @des - @con` with redundant DES upgrades (+2) and redundant CON upgrades (+2) -> mixed
  const actorSignReverse = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
      con: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: 0 },
      des: { base: 0, racial: 0, bonus: 0, value: 2 },
      con: { base: 0, racial: 0, bonus: 0, value: 2 },
    },
    appliedEffects: [
      { name: "DES U1", isTemporary: true, system: { changes: [{ key: "system.atributos.des.value", type: "upgrade", value: "2", phase: "initial", priority: 10 }] } },
      { name: "DES U2", isTemporary: true, system: { changes: [{ key: "system.atributos.des.value", type: "upgrade", value: "2", phase: "initial", priority: 15 }] } },
      { name: "CON U1", isTemporary: true, system: { changes: [{ key: "system.atributos.con.value", type: "upgrade", value: "2", phase: "initial", priority: 10 }] } },
      { name: "CON U2", isTemporary: true, system: { changes: [{ key: "system.atributos.con.value", type: "upgrade", value: "2", phase: "initial", priority: 15 }] } },
      { name: "FOR = DES - CON", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "@des - @con", phase: "final", priority: 50 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorSignReverse, "for", { localize: identityLocalize }).state, "mixed");

  // 3. Foundry @-ref parity: `@con-1` fails to resolve (no phantom adjustment), while `@{con} - 1` resolves cleanly
  const actorHyphenRef = makeActor({
    sourceAtributos: {
      for: { base: 2, racial: 0, bonus: 0 },
      con: { base: 3, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 2, racial: 0, bonus: 0, value: 2 },
      con: { base: 3, racial: 0, bonus: 0, value: 3 },
    },
    appliedEffects: [
      { name: "Inválido", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@con-1", phase: "initial" }] } },
    ],
  });
  const resHyphen = buildAbilityBreakdown(actorHyphenRef, "for", { localize: identityLocalize });
  assert.equal(resHyphen.state, "neutral");
  assert.equal(resHyphen.groups.find((g) => g.id === "unattributed"), undefined);
  assert.equal(resHyphen.groups.find((g) => g.id === "effects").entries[0].kind, "note");

  const actorBracedRef = makeActor({
    sourceAtributos: {
      for: { base: 2, racial: 0, bonus: 0 },
      con: { base: 3, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 2, racial: 0, bonus: 0, value: 4 },
      con: { base: 3, racial: 0, bonus: 0, value: 3 },
    },
    appliedEffects: [
      { name: "Com Chaves", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@{con} - 1", phase: "initial" }] } },
    ],
  });
  const resBraced = buildAbilityBreakdown(actorBracedRef, "for", { localize: identityLocalize });
  assert.equal(resBraced.state, "buffed");
  assert.equal(resBraced.groups.find((g) => g.id === "unattributed"), undefined);
  assert.equal(resBraced.groups.find((g) => g.id === "effects").entries[0].valueText, "+2");

  // 4. Native Tormenta20 condition (`isCondition: true` with empty `statuses`) is recognized as condition & debuffed
  const actorNativeCond = makeActor({
    sourceAtributos: { for: { base: 3, racial: 0, bonus: 0 } },
    atributos: { for: { base: 3, racial: 0, bonus: -2, value: 1 } },
    appliedEffects: [
      {
        name: "Debilitado",
        isTemporary: false,
        isCondition: true,
        statuses: new Set(),
        system: { status: "debilitado", changes: [{ key: "system.atributos.for.bonus", type: "add", value: "-2", phase: "initial" }] },
      },
    ],
  });
  const resCond = buildAbilityBreakdown(actorNativeCond, "for", { localize: identityLocalize });
  assert.equal(resCond.state, "debuffed");
  assert.equal(resCond.groups.find((g) => g.id === "effects").entries[0].isCondition, true);
});

test("Ability: mixed state with direct buff + opposing redundant groups, @treino stability, upstream temp receipt note, and O(N) linear fast path", () => {
  // 1. Direct SAB +1 buff alongside redundant DES upgrades (+2) and CON upgrades (+2) in `= @des - @con + @sab` -> mixed
  const actorDirectPlusRedundant = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
      con: { base: 0, racial: 0, bonus: 0 },
      sab: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: 1 },
      des: { base: 0, racial: 0, bonus: 0, value: 2 },
      con: { base: 0, racial: 0, bonus: 0, value: 2 },
      sab: { base: 0, racial: 0, bonus: 1, value: 1 },
    },
    appliedEffects: [
      { name: "DES U1", isTemporary: true, system: { changes: [{ key: "system.atributos.des.value", type: "upgrade", value: "2", phase: "initial", priority: 10 }] } },
      { name: "DES U2", isTemporary: true, system: { changes: [{ key: "system.atributos.des.value", type: "upgrade", value: "2", phase: "initial", priority: 15 }] } },
      { name: "CON U1", isTemporary: true, system: { changes: [{ key: "system.atributos.con.value", type: "upgrade", value: "2", phase: "initial", priority: 10 }] } },
      { name: "CON U2", isTemporary: true, system: { changes: [{ key: "system.atributos.con.value", type: "upgrade", value: "2", phase: "initial", priority: 15 }] } },
      { name: "SAB +1", isTemporary: true, system: { changes: [{ key: "system.atributos.sab.bonus", type: "add", value: "1", phase: "initial", priority: 20 }] } },
      { name: "FOR = DES - CON + SAB", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "@des - @con + @sab", phase: "final", priority: 50 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorDirectPlusRedundant, "for", { localize: identityLocalize }).state, "mixed");

  // 2. Native @treino is stable in initial phase -> buffed with 0 unattributed
  const actorTreino = makeActor({
    sourceAtributos: { for: { base: 1, racial: 0, bonus: 0 } },
    atributos: { for: { base: 1, racial: 0, bonus: 0, value: 5 } },
    rollData: { for: 5, treino: 4, attributes: { treino: 4 } },
    appliedEffects: [
      { name: "Treinamento", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@treino", phase: "initial" }] } },
    ],
  });
  const resTreino = buildAbilityBreakdown(actorTreino, "for", { localize: identityLocalize });
  assert.equal(resTreino.state, "buffed");
  assert.equal(resTreino.groups.find((g) => g.id === "unattributed"), undefined);
  assert.equal(resTreino.groups.find((g) => g.id === "effects").entries[0].valueText, "+4");

  // 3. Upstream temporary effect on DES flowing into FOR via permanent `= @des` appears as non-additive note in FOR receipt
  const actorIndirect = makeActor({
    sourceAtributos: {
      for: { base: 1, racial: 0, bonus: 0 },
      des: { base: 2, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 1, racial: 0, bonus: 0, value: 4 },
      des: { base: 2, racial: 0, bonus: 2, value: 4 },
    },
    appliedEffects: [
      { name: "Agilidade", isTemporary: true, system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "2", phase: "initial" }] } },
      { name: "Conversão", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "@des", phase: "final" }] } },
    ],
  });
  const resIndirect = buildAbilityBreakdown(actorIndirect, "for", { localize: identityLocalize });
  assert.equal(resIndirect.state, "buffed");
  assert.equal(resIndirect.groups.find((g) => g.id === "unattributed"), undefined);
  const indirectNote = resIndirect.groups.find((g) => g.id === "effects").entries.find((e) => e.label === "Agilidade");
  assert.ok(indirectNote, "expected upstream temporary effect Agilidade in FOR receipt");
  assert.equal(indirectNote.kind, "note");
  assert.equal(indirectNote.numeric, null);
  assert.equal(indirectNote.isTemporary, true);
});

test("Ability: bonus-transition floor proof, no-op upstream exclusion, shadow-write provenance, @treino on level change, and per-ability linear scoping", () => {
  // 1. Base -3 + source bonus -3 hits -5 floor before final ops -> stays debuffed (not mixed)
  const actorFloorBonus = makeActor({
    sourceAtributos: { for: { base: -3, racial: 0, bonus: -3 } },
    atributos: { for: { base: -3, racial: 0, bonus: -3, value: 4 } },
    appliedEffects: [
      { name: "Temp -1 A", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "-1", phase: "final", priority: 10 }] } },
      { name: "Perm -1", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "-1", phase: "final", priority: 20 }] } },
      { name: "Perm +10", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "10", phase: "final", priority: 30 }] } },
      { name: "Temp -1 B", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "-1", phase: "final", priority: 40 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorFloorBonus, "for", { localize: identityLocalize }).state, "debuffed");

  // 2. No-op temp upgrade `DES >= 2` when DES is 3 does NOT appear as indirect contributor in FOR receipt
  const actorNoopUp = makeActor({
    sourceAtributos: {
      for: { base: 1, racial: 0, bonus: 0 },
      des: { base: 3, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 1, racial: 0, bonus: 0, value: 3 },
      des: { base: 3, racial: 0, bonus: 0, value: 3 },
    },
    appliedEffects: [
      { name: "DES>=2 temp", isTemporary: true, system: { changes: [{ key: "system.atributos.des.value", type: "upgrade", value: "2", phase: "initial" }] } },
      { name: "FOR = DES", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "@des", phase: "final" }] } },
    ],
  });
  const resNoop = buildAbilityBreakdown(actorNoopUp, "for", { localize: identityLocalize });
  assert.equal(resNoop.state, "neutral");
  assert.equal(resNoop.groups.find((g) => g.id === "effects").entries.find((e) => e.label === "DES>=2 temp"), undefined);

  // 3. Shadow write `DES.base +2` (temp) read by `@atributos.des.base` appears as indirect note in FOR receipt
  const actorShadow = makeActor({
    sourceAtributos: {
      for: { base: 1, racial: 0, bonus: 0 },
      des: { base: 2, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 1, racial: 0, bonus: 0, value: 5 },
      des: { base: 2, racial: 0, bonus: 0, value: 2 },
    },
    appliedEffects: [
      { name: "Temp DES Base", isTemporary: true, system: { changes: [{ key: "system.atributos.des.base", type: "add", value: "2", phase: "initial", priority: 10 }] } },
      { name: "FOR += DES Base", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@atributos.des.base", phase: "initial", priority: 20 }] } },
    ],
  });
  const resShadow = buildAbilityBreakdown(actorShadow, "for", { localize: identityLocalize });
  assert.equal(resShadow.state, "buffed");
  const shadowNote = resShadow.groups.find((g) => g.id === "effects").entries.find((e) => e.label === "Temp DES Base");
  assert.ok(shadowNote, "expected shadow-write upstream temp effect in FOR receipt");
  assert.equal(shadowNote.kind, "note");
  assert.equal(shadowNote.numeric, null);

  // 4. Level-only effect does NOT invalidate @treino
  const actorTreinoLvl = makeActor({
    nivel: 6,
    sourceAtributos: { for: { base: 1, racial: 0, bonus: 0 } },
    atributos: { for: { base: 1, racial: 0, bonus: 0, value: 5 } },
    rollData: { for: 5, nivel: 6, treino: 4, attributes: { treino: 4 } },
    appliedEffects: [
      { name: "Nível -1", isTemporary: false, system: { changes: [{ key: "system.attributes.nivel.value", type: "add", value: "-1", phase: "initial" }] } },
      { name: "Bônus Treino", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@treino", phase: "initial" }] } },
    ],
  });
  const resTreinoLvl = buildAbilityBreakdown(actorTreinoLvl, "for", { localize: identityLocalize });
  assert.equal(resTreinoLvl.state, "buffed");
  assert.equal(resTreinoLvl.groups.find((g) => g.id === "unattributed"), undefined);

  // 5. Unrelated nonlinear DES upgrade does NOT trigger counterfactual replays for linear FOR
  const actorScoped = makeActor({
    sourceAtributos: {
      for: { base: 2, racial: 0, bonus: 0 },
      des: { base: 1, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 2, racial: 0, bonus: 2, value: 4 },
      des: { base: 1, racial: 0, bonus: 2, value: 5 },
    },
    appliedEffects: [
      { name: "DES Upgrade Perm", isTemporary: false, system: { changes: [{ key: "system.atributos.des.value", type: "upgrade", value: "3", phase: "initial" }] } },
      { name: "Wildcard A", isTemporary: true, system: { changes: [{ key: "system.atributos.*.bonus", type: "add", value: "1", phase: "initial" }] } },
      { name: "Wildcard B", isTemporary: true, system: { changes: [{ key: "system.atributos.*.bonus", type: "add", value: "1", phase: "initial" }] } },
    ],
  });
  const cache = {};
  const resScoped = buildAbilityBreakdown(actorScoped, "for", { localize: identityLocalize, _renderCache: cache });
  assert.equal(resScoped.state, "buffed");
  assert.equal(cache.abilitySim.perEffectReplayCache.size, 0);
});

test("Ability: redundant shadow-write mixed, affine cross-ability O(N) fast path, self-shadow label, and Universal Keybindings matching", () => {
  // 1. Two temp upgrades DES.base>=4 + two temp upgrades DES.racial>=4 + perm FOR = @atributos.des.base - @atributos.des.racial -> mixed
  const actorShadowRedundant = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: 0 },
      des: { base: 0, racial: 0, bonus: 0, value: 0 },
    },
    appliedEffects: [
      { name: "DES.base A", isTemporary: true, system: { changes: [{ key: "system.atributos.des.base", type: "upgrade", value: "4", phase: "initial", priority: 10 }] } },
      { name: "DES.base B", isTemporary: true, system: { changes: [{ key: "system.atributos.des.base", type: "upgrade", value: "4", phase: "initial", priority: 10 }] } },
      { name: "DES.racial A", isTemporary: true, system: { changes: [{ key: "system.atributos.des.racial", type: "upgrade", value: "4", phase: "initial", priority: 10 }] } },
      { name: "DES.racial B", isTemporary: true, system: { changes: [{ key: "system.atributos.des.racial", type: "upgrade", value: "4", phase: "initial", priority: 10 }] } },
      { name: "FOR = base - racial", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "@atributos.des.base - @atributos.des.racial", phase: "final", priority: 20 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorShadowRedundant, "for", { localize: identityLocalize }).state, "mixed");

  // 2. Affine cross-ability FOR += @des + 40 wildcard temp effects -> buffed with 0 counterfactual replays
  const wildcards = Array.from({ length: 40 }, (_, i) => ({
    name: `Wild ${i}`,
    isTemporary: true,
    system: { changes: [{ key: "system.atributos.*.bonus", type: "add", value: "1", phase: "initial" }] },
  }));
  const actorAffine = makeActor({
    sourceAtributos: {
      for: { base: 1, racial: 0, bonus: 0 },
      des: { base: 2, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 1, racial: 0, bonus: 40, value: 83 },
      des: { base: 2, racial: 0, bonus: 40, value: 42 },
    },
    appliedEffects: [
      ...wildcards,
      { name: "FOR += DES", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@des", phase: "final" }] } },
    ],
  });
  const affineCache = {};
  const resAffine = buildAbilityBreakdown(actorAffine, "for", { localize: identityLocalize, _renderCache: affineCache });
  assert.equal(resAffine.state, "buffed");
  assert.equal(affineCache.abilitySim.perEffectReplayCache.size, 0);

  // 3. Affine cross-ability FOR += @des - @con with opposing temp buffs on DES and CON -> mixed with 0 replays
  const actorAffineMixed = makeActor({
    sourceAtributos: {
      for: { base: 2, racial: 0, bonus: 0 },
      des: { base: 2, racial: 0, bonus: 0 },
      con: { base: 1, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 2, racial: 0, bonus: 0, value: 3 },
      des: { base: 2, racial: 0, bonus: 2, value: 4 },
      con: { base: 1, racial: 0, bonus: 2, value: 3 },
    },
    appliedEffects: [
      { name: "DES +2", isTemporary: true, system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "2", phase: "initial" }] } },
      { name: "CON +2", isTemporary: true, system: { changes: [{ key: "system.atributos.con.bonus", type: "add", value: "2", phase: "initial" }] } },
      { name: "FOR += DES - CON", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@des - @con", phase: "final" }] } },
    ],
  });
  const affineMixedCache = {};
  const resAffineMixed = buildAbilityBreakdown(actorAffineMixed, "for", { localize: identityLocalize, _renderCache: affineMixedCache });
  assert.equal(resAffineMixed.state, "mixed");
  assert.equal(affineMixedCache.abilitySim.perEffectReplayCache.size, 0);

  // 4. Self-shadow write on FOR.base read by FOR += @atributos.for.base omits self-referential "Indirect (FOR)" detail
  const actorSelfShadow = makeActor({
    sourceAtributos: { for: { base: 2, racial: 0, bonus: 0 } },
    atributos: { for: { base: 2, racial: 0, bonus: 0, value: 6 } },
    appliedEffects: [
      { name: "BaseBuff", isTemporary: true, system: { changes: [{ key: "system.atributos.for.base", type: "add", value: "2", phase: "initial", priority: 10 }] } },
      { name: "FOR += FOR.base", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@atributos.for.base", phase: "initial", priority: 20 }] } },
    ],
  });
  const resSelfShadow = buildAbilityBreakdown(actorSelfShadow, "for", { localize: identityLocalize });
  assert.equal(resSelfShadow.state, "buffed");
  const selfNote = resSelfShadow.groups.find((g) => g.id === "effects").entries.find((e) => e.label === "BaseBuff");
  assert.ok(selfNote);
  assert.equal(selfNote.detail, "");

  // 5. matchesPinKeybinding honors Universal Keybindings (logical key vs physical code) and explicit [] unbound
  const dvorakEvent = { code: "KeyK", key: "t", ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
  const mkKM = (isUniversalMode) => ({
    isUniversalMode,
    getKeyboardEventContext: (ev) => ({
      key: ev.code,
      logicalKey: ev.key,
      isControl: Boolean(ev.ctrlKey || ev.metaKey),
      isShift: Boolean(ev.shiftKey),
      isAlt: Boolean(ev.altKey),
    }),
  });
  assert.equal(matchesPinKeybinding(dvorakEvent, { bindings: [{ key: "KeyT", modifiers: [] }], KeyboardManager: mkKM(true) }), true);
  assert.equal(matchesPinKeybinding(dvorakEvent, { bindings: [{ key: "KeyT", modifiers: [] }], KeyboardManager: mkKM(false) }), false);
  assert.equal(matchesPinKeybinding({ code: "KeyT", key: "t" }, { bindings: [], KeyboardManager: mkKM(true) }), false);
  // Modifier-only pin binding (e.g. ShiftLeft with shiftKey: true) mirrors Foundry MODIFIER_CODES exemption
  assert.equal(
    matchesPinKeybinding(
      { code: "ShiftLeft", key: "Shift", shiftKey: true, ctrlKey: false, metaKey: false, altKey: false },
      { bindings: [{ key: "ShiftLeft", modifiers: [] }], KeyboardManager: mkKM(true) },
    ),
    true,
  );
});

test("Ability: R14 affine guards (transitive self-coupling, zero-valued formula floor, consecutive operators), phased shadow groups, and affine-vs-bruteforce property check", () => {
  // 1. Transitive self-coupling: Temp E writes DES -= 10 (prio 10) and reads @atributos.con.value (prio 30) via Perm P (CON += @atributos.des.value, prio 20)
  const actorTransitive = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 10, racial: 0, bonus: 0 },
      con: { base: 5, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 1, value: 6 },
      des: { base: 10, racial: 0, bonus: 0, value: 0 },
      con: { base: 5, racial: 0, bonus: 0, value: 5 },
    },
    appliedEffects: [
      {
        name: "Temp E",
        isTemporary: true,
        system: {
          changes: [
            { key: "system.atributos.des.value", type: "subtract", value: "10", phase: "initial", priority: 10 },
            { key: "system.atributos.for.value", type: "add", value: "@atributos.con.value", phase: "initial", priority: 30 },
          ],
        },
      },
      {
        name: "Perm P",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.con.value", type: "add", value: "@atributos.des.value", phase: "initial", priority: 20 }] },
      },
      {
        name: "Temp F",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "1", phase: "initial", priority: 40 }] },
      },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorTransitive, "for", { localize: identityLocalize }).state, "buffed");

  // 2. Zero-valued formula in full run (`CON += @atributos.des.value - 2`) that hits -5 floor when Temp E is removed
  const actorZeroFormula = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
      con: { base: -4, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 1, value: 23 },
      des: { base: 0, racial: 0, bonus: 0, value: 2 },
      con: { base: -4, racial: 0, bonus: 0, value: -4 },
    },
    appliedEffects: [
      { name: "Temp E", isTemporary: true, system: { changes: [{ key: "system.atributos.des.value", type: "add", value: "2", phase: "initial", priority: 10 }] } },
      { name: "Perm P1", isTemporary: false, system: { changes: [{ key: "system.atributos.con.value", type: "add", value: "@atributos.des.value - 2", phase: "initial", priority: 20 }] } },
      { name: "Perm P2", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "3*@atributos.des.value - 4*@atributos.con.value", phase: "initial", priority: 30 }] } },
      { name: "Temp F", isTemporary: true, system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "1", phase: "initial", priority: 40 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorZeroFormula, "for", { localize: identityLocalize }).state, "buffed");

  // 3. Consecutive operators `@des - -@con` rejected by linear parser -> falls back to exact numeric replay (`buffed`, not `mixed`)
  const actorDoubleNeg = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
      con: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: 4 },
      des: { base: 0, racial: 0, bonus: 2, value: 2 },
      con: { base: 0, racial: 0, bonus: 2, value: 2 },
    },
    appliedEffects: [
      { name: "Temp DES", isTemporary: true, system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "2", phase: "initial" }] } },
      { name: "Temp CON", isTemporary: true, system: { changes: [{ key: "system.atributos.con.bonus", type: "add", value: "2", phase: "initial" }] } },
      { name: "Perm FOR", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@des - -@con", phase: "final" }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorDoubleNeg, "for", { localize: identityLocalize }).state, "buffed");

  // 4. Phased redundant shadow writes: two initial DES.base>=4 (added to FOR) vs two final DES.base>=8 (subtracted from FOR) -> mixed
  const actorPhasedShadow = makeActor({
    sourceAtributos: {
      for: { base: 4, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 4, racial: 0, bonus: 0, value: 0 },
      des: { base: 0, racial: 0, bonus: 0, value: 0 },
    },
    appliedEffects: [
      { name: "Init Base A", isTemporary: true, system: { changes: [{ key: "system.atributos.des.base", type: "upgrade", value: "4", phase: "initial", priority: 10 }] } },
      { name: "Init Base B", isTemporary: true, system: { changes: [{ key: "system.atributos.des.base", type: "upgrade", value: "4", phase: "initial", priority: 10 }] } },
      { name: "Add Init Base", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@atributos.des.base", phase: "initial", priority: 20 }] } },
      { name: "Final Base A", isTemporary: true, system: { changes: [{ key: "system.atributos.des.base", type: "upgrade", value: "8", phase: "final", priority: 10 }] } },
      { name: "Final Base B", isTemporary: true, system: { changes: [{ key: "system.atributos.des.base", type: "upgrade", value: "8", phase: "final", priority: 10 }] } },
      { name: "Sub Final Base", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "subtract", value: "@atributos.des.base", phase: "final", priority: 20 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorPhasedShadow, "for", { localize: identityLocalize }).state, "mixed");

  // 5. Deterministic property test: 60 cross-ability affine scenarios match brute-force leave-one-out state 100%
  let seed = 0x51a7beef;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const pick = (arr) => arr[Math.floor(rand() * arr.length)];
  const randInt = (lo, hi) => lo + Math.floor(rand() * (hi - lo + 1));
  const keys = ["for", "des", "con"];
  const formulas = ["@des", "-@con", "@des - @con", "2*@des", "@atributos.des.value - @atributos.con.value", "@for + @des"];

  for (let trial = 0; trial < 60; trial++) {
    const src = Object.fromEntries(keys.map((k) => [k, { base: randInt(-3, 5), racial: randInt(-1, 2), bonus: randInt(-1, 2) }]));
    const effects = [];
    const nTemp = randInt(2, 5);
    for (let i = 0; i < nTemp; i++) {
      const k = pick(keys);
      const phase = pick(["initial", "final"]);
      const field = phase === "initial" ? pick(["value", "bonus"]) : "value";
      const val = randInt(-3, 4);
      effects.push({
        name: `T${i}`,
        isTemporary: true,
        system: { changes: [{ key: `system.atributos.${k}.${field}`, type: pick(["add", "subtract"]), value: String(val), phase, priority: 10 + i }] },
      });
    }
    const nPerm = randInt(1, 3);
    for (let i = 0; i < nPerm; i++) {
      const k = pick(keys);
      const phase = pick(["initial", "final"]);
      effects.push({
        name: `P${i}`,
        isTemporary: false,
        system: { changes: [{ key: `system.atributos.${k}.value`, type: pick(["add", "subtract"]), value: pick(formulas), phase, priority: 30 + i }] },
      });
    }
    // First compute authoritative endVal via a probe actor with no-op multiply 1 (forces brute-force replay)
    const noopForceReplay = {
      name: "NoopMul",
      isTemporary: false,
      system: { changes: [{ key: "system.atributos.for.value", type: "multiply", value: "1", phase: "final", priority: 99 }] },
    };
    const probeActor = makeActor({
      sourceAtributos: src,
      atributos: Object.fromEntries(keys.map((k) => [k, { ...src[k], value: 0 }])),
      appliedEffects: effects,
    });
    const probeCache = {};
    buildAbilityBreakdown(probeActor, "for", { localize: identityLocalize, _renderCache: probeCache });
    const simEnd = probeCache.abilitySim.full.for.endVal;
    const syncedAtributos = Object.fromEntries(keys.map((k) => [k, { ...src[k], value: probeCache.abilitySim.full[k].endVal }]));

    const fastActor = makeActor({ sourceAtributos: src, atributos: syncedAtributos, appliedEffects: effects });
    const bruteActor = makeActor({ sourceAtributos: src, atributos: syncedAtributos, appliedEffects: [...effects, noopForceReplay] });
    const fastRes = buildAbilityBreakdown(fastActor, "for", { localize: identityLocalize });
    const bruteRes = buildAbilityBreakdown(bruteActor, "for", { localize: identityLocalize });
    assert.equal(fastRes.total, simEnd);
    assert.equal(fastRes.state, bruteRes.state, `trial ${trial}: fast=${fastRes.state} vs brute=${bruteRes.state}`);
  }
});

test("Ability: R15 phased .value redundant groups, zero-formula temp provenance, dynamic pin keybinding hints, and permanent upgrade prefix O(N) fast path", () => {
  // 1. Phased redundant .value writes: two initial DES.value>=4 (added to FOR) vs two final DES.value>=8 (subtracted from FOR) -> mixed
  const actorPhasedVal = makeActor({
    sourceAtributos: {
      for: { base: 4, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 4, racial: 0, bonus: 0, value: 0 },
      des: { base: 0, racial: 0, bonus: 0, value: 8 },
    },
    appliedEffects: [
      { name: "Init Val A", isTemporary: true, system: { changes: [{ key: "system.atributos.des.value", type: "upgrade", value: "4", phase: "initial", priority: 10 }] } },
      { name: "Init Val B", isTemporary: true, system: { changes: [{ key: "system.atributos.des.value", type: "upgrade", value: "4", phase: "initial", priority: 10 }] } },
      { name: "Add Init DES", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@atributos.des.value", phase: "initial", priority: 20 }] } },
      { name: "Final Val A", isTemporary: true, system: { changes: [{ key: "system.atributos.des.value", type: "upgrade", value: "8", phase: "final", priority: 10 }] } },
      { name: "Final Val B", isTemporary: true, system: { changes: [{ key: "system.atributos.des.value", type: "upgrade", value: "8", phase: "final", priority: 10 }] } },
      { name: "Sub Final DES", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "subtract", value: "@atributos.des.value", phase: "final", priority: 20 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorPhasedVal, "for", { localize: identityLocalize }).state, "mixed");

  // 2. Zero-valued formula driven to 0 by temp debuff still explains the debuff in the receipt as a non-additive note
  const actorZeroProv = makeActor({
    sourceAtributos: {
      for: { base: 3, racial: 0, bonus: 0 },
      des: { base: 2, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 3, racial: 0, bonus: 0, value: 3 },
      des: { base: 2, racial: 0, bonus: -2, value: 0 },
    },
    appliedEffects: [
      { name: "Torpor", isTemporary: true, system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "-2", phase: "initial" }] } },
      { name: "FOR += DES", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@des", phase: "final" }] } },
    ],
  });
  const resZeroProv = buildAbilityBreakdown(actorZeroProv, "for", { localize: identityLocalize });
  assert.equal(resZeroProv.state, "debuffed");
  assert.equal(resZeroProv.total, 3);
  const torporNote = resZeroProv.groups.find((g) => g.id === "effects")?.entries.find((e) => e.label === "Torpor");
  assert.ok(torporNote, "expected Torpor indirect note in FOR receipt even when @des === 0");
  assert.equal(torporNote.kind, "note");
  assert.equal(torporNote.numeric, null);

  // 3. Permanent upgrade prefix before 40 temp +1 effects stays on O(N) fast path (0 counterfactual replays)
  const tempStack = Array.from({ length: 40 }, (_, i) => ({
    name: `Buff ${i}`,
    isTemporary: true,
    system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "1", phase: "initial", priority: 20 }] },
  }));
  const actorUpgradePrefix = makeActor({
    sourceAtributos: { for: { base: 1, racial: 0, bonus: 0 } },
    atributos: { for: { base: 1, racial: 0, bonus: 0, value: 44 } },
    appliedEffects: [
      { name: "Perm Floor 4", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "upgrade", value: "4", phase: "initial", priority: 5 }] } },
      ...tempStack,
    ],
  });
  const prefixCache = {};
  const resPrefix = buildAbilityBreakdown(actorUpgradePrefix, "for", { localize: identityLocalize, _renderCache: prefixCache });
  assert.equal(resPrefix.state, "buffed");
  assert.equal(prefixCache.abilitySim.perEffectReplayCache.size, 0);

  // 4. formatPinKeybindingLabel formats configured bindings and returns "" when explicitly unbound
  assert.equal(formatPinKeybindingLabel({ bindings: undefined }), "T");
  assert.equal(formatPinKeybindingLabel({ bindings: [{ key: "KeyP", modifiers: ["Control"] }] }), "Ctrl+P");
  assert.equal(formatPinKeybindingLabel({ bindings: [] }), "");
});

test("Ability: R16 redundant source-equal overrides, clamped/delta-0 temp provenance, and inert permanent upgrade O(N) fast path", () => {
  // 1. Redundant .bonus = 0 overrides cancelling perm .bonus +2 paired with redundant initial .value >= 2 upgrades -> mixed
  const actorSrcOverride = makeActor({
    sourceAtributos: { for: { base: 0, racial: 0, bonus: 0 } },
    atributos: { for: { base: 0, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Perm Bonus +2", isTemporary: false, system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "2", phase: "initial", priority: 10 }] } },
      { name: "Temp Override A", isTemporary: true, system: { changes: [{ key: "system.atributos.for.bonus", type: "override", value: "0", phase: "initial", priority: 20 }] } },
      { name: "Temp Override B", isTemporary: true, system: { changes: [{ key: "system.atributos.for.bonus", type: "override", value: "0", phase: "initial", priority: 20 }] } },
      { name: "Temp Up A", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "upgrade", value: "2", phase: "initial", priority: 20 }] } },
      { name: "Temp Up B", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "upgrade", value: "2", phase: "initial", priority: 20 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorSrcOverride, "for", { localize: identityLocalize }).state, "mixed");

  // 2. Clamped formula (`2 - 2*@des` at STR -5) and delta-0 upgrade (`des.value upgrade @atributos.for.value`) retain temp provenance
  const actorClampedProv = makeActor({
    sourceAtributos: {
      for: { base: -5, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: -5, racial: 0, bonus: 0, value: -5 },
      des: { base: 0, racial: 0, bonus: 2, value: 2 },
    },
    appliedEffects: [
      { name: "Temp DES +2", isTemporary: true, system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "2", phase: "initial" }] } },
      { name: "Perm Clamped", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "2 - 2*@des", phase: "final" }] } },
    ],
  });
  const resClamped = buildAbilityBreakdown(actorClampedProv, "for", { localize: identityLocalize });
  assert.equal(resClamped.state, "debuffed");
  assert.ok(resClamped.groups.find((g) => g.id === "effects")?.entries.some((e) => e.label === "Temp DES +2" && e.kind === "note"));

  const actorUpgradeProv = makeActor({
    sourceAtributos: {
      for: { base: 3, racial: 0, bonus: 0 },
      des: { base: 1, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 3, racial: 0, bonus: 0, value: 0 },
      des: { base: 1, racial: 0, bonus: 0, value: 1 },
    },
    appliedEffects: [
      { name: "Fraqueza", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "-3", phase: "initial", priority: 5 }] } },
      { name: "DES >= FOR", isTemporary: false, system: { changes: [{ key: "system.atributos.des.value", type: "upgrade", value: "@atributos.for.value", phase: "initial", priority: 40 }] } },
    ],
  });
  const resUpProv = buildAbilityBreakdown(actorUpgradeProv, "des", { localize: identityLocalize });
  assert.equal(resUpProv.state, "debuffed");
  assert.ok(resUpProv.groups.find((g) => g.id === "effects")?.entries.some((e) => e.label === "Fraqueza" && e.kind === "note"));

  // 3. Inert permanent final upgrade (+1 on ability with min >= 2) after 50 temp wildcards stays on O(N) fast path (0 replays)
  const wilds = Array.from({ length: 50 }, (_, i) => ({
    name: `W${i}`,
    isTemporary: true,
    system: { changes: [{ key: "system.atributos.*.bonus", type: "add", value: "1", phase: "initial" }] },
  }));
  const actorInertFloor = makeActor({
    sourceAtributos: { for: { base: 2, racial: 0, bonus: 0 } },
    atributos: { for: { base: 2, racial: 0, bonus: 50, value: 52 } },
    appliedEffects: [
      ...wilds,
      { name: "Inert Floor +1", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "upgrade", value: "1", phase: "final" }] } },
    ],
  });
  const inertCache = {};
  const resInert = buildAbilityBreakdown(actorInertFloor, "for", { localize: identityLocalize, _renderCache: inertCache });
  assert.equal(resInert.state, "buffed");
  assert.equal(inertCache.abilitySim.perEffectReplayCache.size, 0);
});

test("Ability: R17 @attributes.cd stability, cross-phase redundant shadow overrides, same-ability delta-0 superseded label, and binding-cap monotonic O(N) fast path", () => {
  // 1. Initial temp bonus `@attributes.cd - 10` with stored CD 10 and prepared CD 13 -> buffed, 0 unattributed
  const actorCd = makeActor({
    nivel: 6,
    cd: 13,
    sourceAtributos: { for: { base: 1, racial: 0, bonus: 0 } },
    atributos: { for: { base: 1, racial: 0, bonus: 0, value: 4 } },
    rollData: { for: 4, nivel: 6, attributes: { cd: 13 } },
    appliedEffects: [
      { name: "Poder Arcano", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@attributes.cd - 10", phase: "initial" }] } },
    ],
  });
  actorCd._source.system.attributes = { ...(actorCd._source.system.attributes ?? {}), cd: 10 };
  const resCd = buildAbilityBreakdown(actorCd, "for", { localize: identityLocalize });
  assert.equal(resCd.state, "buffed");
  assert.equal(resCd.groups.find((g) => g.id === "unattributed"), undefined);
  assert.equal(resCd.groups.find((g) => g.id === "effects")?.entries[0]?.numeric, 3);

  // 2. Cross-phase redundant overrides on DES.base (initial + final) vs CON.racial (initial + final) -> mixed
  const actorCrossPhaseOvr = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
      con: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: 0 },
      des: { base: 0, racial: 0, bonus: 0, value: 0 },
      con: { base: 0, racial: 0, bonus: 0, value: 0 },
    },
    appliedEffects: [
      { name: "DES.base Init", isTemporary: true, system: { changes: [{ key: "system.atributos.des.base", type: "override", value: "2", phase: "initial", priority: 10 }] } },
      { name: "DES.base Final", isTemporary: true, system: { changes: [{ key: "system.atributos.des.base", type: "override", value: "2", phase: "final", priority: 10 }] } },
      { name: "CON.racial Init", isTemporary: true, system: { changes: [{ key: "system.atributos.con.racial", type: "override", value: "2", phase: "initial", priority: 10 }] } },
      { name: "CON.racial Final", isTemporary: true, system: { changes: [{ key: "system.atributos.con.racial", type: "override", value: "2", phase: "final", priority: 10 }] } },
      { name: "FOR = DES.base - CON.racial", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "@atributos.des.base - @atributos.con.racial", phase: "final", priority: 20 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorCrossPhaseOvr, "for", { localize: identityLocalize }).state, "mixed");

  // 3. Same-ability delta-0 upgrade `@for` after override does NOT mislabel discarded initial temp FOR +2 as ConsumedByOverride
  const actorSameAttrDelta0 = makeActor({
    sourceAtributos: { for: { base: 1, racial: 0, bonus: 0 } },
    atributos: { for: { base: 1, racial: 0, bonus: 0, value: 5 } },
    appliedEffects: [
      { name: "Buff", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "2", phase: "initial", priority: 10 }] } },
      { name: "Ovr", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "5", phase: "final", priority: 20 }] } },
      { name: "Floor", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "upgrade", value: "@for", phase: "final", priority: 60 }] } },
    ],
  });
  const resSame = buildAbilityBreakdown(actorSameAttrDelta0, "for", { localize: identityLocalize });
  assert.equal(resSame.state, "neutral");
  const buffEntry = resSame.groups.find((g) => g.id === "effects")?.entries.find((e) => e.label === "Buff");
  assert.ok(buffEntry);
  assert.equal(buffEntry.superseded, true);
  assert.equal(buffEntry.detail, "PARAGON.Breakdown.Superseded");

  // 4. Binding permanent final cap (downgrade 10) after 50 temp wildcard +1 effects stays on O(N) monotonic fast path (0 replays)
  const wildsCap = Array.from({ length: 50 }, (_, i) => ({
    name: `WC${i}`,
    isTemporary: true,
    system: { changes: [{ key: "system.atributos.*.bonus", type: "add", value: "1", phase: "initial" }] },
  }));
  const actorBindingCap = makeActor({
    sourceAtributos: { for: { base: 2, racial: 0, bonus: 0 } },
    atributos: { for: { base: 2, racial: 0, bonus: 50, value: 10 } },
    appliedEffects: [
      ...wildsCap,
      { name: "Cap 10", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "downgrade", value: "10", phase: "final" }] } },
    ],
  });
  const capCache = {};
  const resCap = buildAbilityBreakdown(actorBindingCap, "for", { localize: identityLocalize, _renderCache: capCache });
  assert.equal(resCap.state, "buffed");
  assert.equal(capCache.abilitySim.perEffectReplayCache.size, 0);
});

test("Ability: R18 sub-floor monotonic guard, same-ability shadow delta-0 note, cross-ability redundant groups, and permanent constant final override O(N) short-circuit", () => {
  // 1. Sub-floor subtract inversion: DES pre-final = -6 (base 0 + bonus -6), final temp subtract 1 raises DES to -5;
  //    CON pre-final = +3, final temp subtract 1 lowers CON to +2; perm FOR = @atributos.des.value + @atributos.con.value -> mixed
  const actorSubFloor = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: -6 },
      con: { base: 3, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: -3 },
      des: { base: 0, racial: 0, bonus: -6, value: -5 },
      con: { base: 3, racial: 0, bonus: 0, value: 2 },
    },
    appliedEffects: [
      { name: "Sub DES", isTemporary: true, system: { changes: [{ key: "system.atributos.des.value", type: "subtract", value: "1", phase: "final", priority: 10 }] } },
      { name: "Sub CON", isTemporary: true, system: { changes: [{ key: "system.atributos.con.value", type: "subtract", value: "1", phase: "final", priority: 10 }] } },
      { name: "Sum", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@atributos.des.value + @atributos.con.value", phase: "final", priority: 20 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorSubFloor, "for", { localize: identityLocalize }).state, "mixed");

  // 2. Same-ability shadow write (temp FOR.base = 0) feeding perm add `@atributos.for.base` (delta 0) still appears in receipt notes
  const actorShadowZero = makeActor({
    sourceAtributos: { for: { base: 2, racial: 0, bonus: 0 } },
    atributos: { for: { base: 0, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Zero Base", isTemporary: true, system: { changes: [{ key: "system.atributos.for.base", type: "override", value: "0", phase: "initial", priority: 10 }] } },
      { name: "Add Base", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@atributos.for.base", phase: "final", priority: 20 }] } },
    ],
  });
  const resShadow = buildAbilityBreakdown(actorShadowZero, "for", { localize: identityLocalize });
  assert.equal(resShadow.state, "debuffed");
  assert.ok(resShadow.groups.find((g) => g.id === "effects")?.entries.some((e) => e.label === "Zero Base"));

  // 3. Cross-ability redundant groups: max(DES.base, CON.base) - max(INT.base, SAB.base) -> mixed
  const actorCrossRedundant = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
      con: { base: 0, racial: 0, bonus: 0 },
      int: { base: 0, racial: 0, bonus: 0 },
      sab: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: 0 },
      des: { base: 2, racial: 0, bonus: 0, value: 0 },
      con: { base: 2, racial: 0, bonus: 0, value: 0 },
      int: { base: 2, racial: 0, bonus: 0, value: 0 },
      sab: { base: 2, racial: 0, bonus: 0, value: 0 },
    },
    appliedEffects: [
      { name: "D", isTemporary: true, system: { changes: [{ key: "system.atributos.des.base", type: "override", value: "2", phase: "initial", priority: 10 }] } },
      { name: "C", isTemporary: true, system: { changes: [{ key: "system.atributos.con.base", type: "override", value: "2", phase: "initial", priority: 10 }] } },
      { name: "I", isTemporary: true, system: { changes: [{ key: "system.atributos.int.base", type: "override", value: "2", phase: "initial", priority: 10 }] } },
      { name: "S", isTemporary: true, system: { changes: [{ key: "system.atributos.sab.base", type: "override", value: "2", phase: "initial", priority: 10 }] } },
      { name: "DiffMax", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "max(@atributos.des.base, @atributos.con.base) - max(@atributos.int.base, @atributos.sab.base)", phase: "final", priority: 20 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorCrossRedundant, "for", { localize: identityLocalize }).state, "mixed");

  // 4. Permanent constant final override seals stack -> O(N) with 0 counterfactual replays
  const wildsOvr = Array.from({ length: 100 }, (_, i) => ({
    name: `W${i}`,
    isTemporary: true,
    system: { changes: [{ key: "system.atributos.*.bonus", type: "add", value: "1", phase: "initial" }] },
  }));
  const actorSealed = makeActor({
    sourceAtributos: { for: { base: 2, racial: 0, bonus: 0 } },
    atributos: { for: { base: 2, racial: 0, bonus: 100, value: 5 } },
    appliedEffects: [
      ...wildsOvr,
      { name: "Const Ovr", isTemporary: false, system: { changes: [{ key: "system.atributos.*.value", type: "override", value: "5", phase: "final" }] } },
    ],
  });
  const sealedCache = {};
  const resSealed = buildAbilityBreakdown(actorSealed, "for", { localize: identityLocalize, _renderCache: sealedCache });
  assert.equal(resSealed.state, "neutral");
  assert.equal(sealedCache.abilitySim.perEffectReplayCache.size, 0);
});

test("Ability: R19 monotonic permanent-after-temp sub-floor guard, sub-floor override provenance, 4-way cross-ability redundancy, and identical-signature nonlinear LOO deduplication", () => {
  // 1. Permanent constant initial bonus -10 AFTER temp initial subtract 1 must not NaN-bypass lower-bound proof -> mixed
  const actorPermAfterTemp = makeActor({
    sourceAtributos: { for: { base: 0, racial: 0, bonus: 0 } },
    atributos: { for: { base: 0, racial: 0, bonus: -10, value: 14 } },
    appliedEffects: [
      { name: "C", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "subtract", value: "1", phase: "initial", priority: 10 }] } },
      { name: "P", isTemporary: false, system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "-10", phase: "initial", priority: 20 }] } },
      { name: "B", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "subtract", value: "1", phase: "final", priority: 10 }] } },
      { name: "Q", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "20", phase: "final", priority: 20 }] } },
      { name: "A", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "subtract", value: "1", phase: "final", priority: 30 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorPermAfterTemp, "for", { localize: identityLocalize }).state, "mixed");

  // 2. Sub-floor final override (-6) equal to cur (-6) preserves incoming temp +1 bonus provenance (not Superseded)
  const actorSubFloorOvr = makeActor({
    sourceAtributos: { for: { base: 0, racial: 0, bonus: -7 } },
    atributos: { for: { base: 0, racial: 0, bonus: -6, value: -6 } },
    appliedEffects: [
      { name: "Temp +1", isTemporary: true, system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "1", phase: "initial", priority: 10 }] } },
      { name: "Ovr -6", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "-6", phase: "final", priority: 20 }] } },
    ],
  });
  const resSubOvr = buildAbilityBreakdown(actorSubFloorOvr, "for", { localize: identityLocalize });
  assert.equal(resSubOvr.state, "debuffed");
  const tempEntry = resSubOvr.groups.find((g) => g.id === "effects")?.entries.find((e) => e.label === "Temp +1");
  assert.ok(tempEntry);
  assert.equal(tempEntry.superseded, false);
  assert.equal(tempEntry.isTemporary, true);

  // 3. 4-way vs 2-way cross-ability redundant formula -> mixed via bitmask subset probing
  const actorFourWay = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
      con: { base: 0, racial: 0, bonus: 0 },
      int: { base: 0, racial: 0, bonus: 0 },
      sab: { base: 0, racial: 0, bonus: 0 },
      car: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 1, racial: 0, bonus: 0, value: 0 },
      des: { base: 1, racial: 0, bonus: 0, value: 0 },
      con: { base: 1, racial: 0, bonus: 0, value: 0 },
      int: { base: 1, racial: 0, bonus: 0, value: 0 },
      sab: { base: 1, racial: 0, bonus: 0, value: 0 },
      car: { base: 1, racial: 0, bonus: 0, value: 0 },
    },
    appliedEffects: [
      { name: "D", isTemporary: true, system: { changes: [{ key: "system.atributos.des.base", type: "override", value: "1", phase: "initial", priority: 10 }] } },
      { name: "C", isTemporary: true, system: { changes: [{ key: "system.atributos.con.base", type: "override", value: "1", phase: "initial", priority: 10 }] } },
      { name: "I", isTemporary: true, system: { changes: [{ key: "system.atributos.int.base", type: "override", value: "1", phase: "initial", priority: 10 }] } },
      { name: "S", isTemporary: true, system: { changes: [{ key: "system.atributos.sab.base", type: "override", value: "1", phase: "initial", priority: 10 }] } },
      { name: "R", isTemporary: true, system: { changes: [{ key: "system.atributos.car.base", type: "override", value: "1", phase: "initial", priority: 10 }] } },
      { name: "F", isTemporary: true, system: { changes: [{ key: "system.atributos.for.base", type: "override", value: "1", phase: "initial", priority: 10 }] } },
      { name: "Max4v2", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "max(@atributos.des.base, @atributos.con.base, @atributos.int.base, @atributos.sab.base) - max(@atributos.car.base, @atributos.for.base)", phase: "final", priority: 20 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorFourWay, "for", { localize: identityLocalize }).state, "mixed");

  // 4. 200 identical nonlinear temp `upgrade 3` effects deduplicate to 1 distinct LOO replay
  const upgrades = Array.from({ length: 200 }, (_, i) => ({
    name: `U${i}`,
    isTemporary: true,
    system: { changes: [{ key: "system.atributos.*.value", type: "upgrade", value: "3", phase: "final" }] },
  }));
  const actorUpgrades = makeActor({
    sourceAtributos: { for: { base: 0, racial: 0, bonus: 0 } },
    atributos: { for: { base: 0, racial: 0, bonus: 0, value: 3 } },
    appliedEffects: upgrades,
  });
  const upgCache = {};
  const resUpg = buildAbilityBreakdown(actorUpgrades, "for", { localize: identityLocalize, _renderCache: upgCache });
  assert.equal(resUpg.state, "buffed");
  assert.equal(upgCache.abilitySim.sigReplayCache.size, 1);
});

test("Ability: R20 shared-cache multi-ability LOO isolation, non-contiguous identical effects, replay budget neutral fallback, and monotonic formula ref.key 0-replay fast path", () => {
  // 1. Shared _renderCache across FOR and DES: E1 (for+1, des+1) and E2 (for+1, des-1) must not cross-pollute DES -> mixed
  const actorShared = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 2, value: 2 },
      des: { base: 0, racial: 0, bonus: 0, value: 0 },
    },
    appliedEffects: [
      {
        name: "E1",
        isTemporary: true,
        system: {
          changes: [
            { key: "system.atributos.for.bonus", type: "add", value: "1", phase: "initial" },
            { key: "system.atributos.des.bonus", type: "add", value: "1", phase: "initial" },
          ],
        },
      },
      {
        name: "E2",
        isTemporary: true,
        system: {
          changes: [
            { key: "system.atributos.for.bonus", type: "add", value: "1", phase: "initial" },
            { key: "system.atributos.des.bonus", type: "add", value: "-1", phase: "initial" },
          ],
        },
      },
      { name: "E3", isTemporary: true, system: { changes: [{ key: "system.atributos.des.value", type: "upgrade", value: "-10", phase: "final" }] } },
      { name: "E4", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "upgrade", value: "-10", phase: "final" }] } },
    ],
  });
  const sharedCache = {};
  const resFor = buildAbilityBreakdown(actorShared, "for", { localize: identityLocalize, _renderCache: sharedCache });
  const resDes = buildAbilityBreakdown(actorShared, "des", { localize: identityLocalize, _renderCache: sharedCache });
  assert.equal(resFor.state, "buffed");
  assert.equal(resDes.state, "mixed");

  // 2. Non-contiguous identical `upgrade 3` effects separated by intervening ops at the same priority -> mixed
  const actorNonContig = makeActor({
    sourceAtributos: { for: { base: 0, racial: 0, bonus: 0 } },
    atributos: { for: { base: 0, racial: 0, bonus: 0, value: 3 } },
    appliedEffects: [
      { name: "A", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "upgrade", value: "3", phase: "final", priority: 10 }] } },
      { name: "Neg", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "multiply", value: "-1", phase: "final", priority: 10 }] } },
      { name: "Shift", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "4", phase: "final", priority: 10 }] } },
      { name: "B", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "upgrade", value: "3", phase: "final", priority: 10 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorNonContig, "for", { localize: identityLocalize }).state, "mixed");

  // 3. Exceeding MAX_DISTINCT_LOO_REPLAYS (64) falls back to conservative "neutral" instead of confident "buffed"
  const distinctInert = Array.from({ length: 63 }, (_, i) => ({
    name: `Inert${i}`,
    isTemporary: true,
    system: { changes: [{ key: "system.atributos.for.value", type: "upgrade", value: "-5", phase: "final", priority: i + 1 }] },
  }));
  const actorOverBudget = makeActor({
    sourceAtributos: { for: { base: 0, racial: 0, bonus: 0 } },
    atributos: { for: { base: 0, racial: 0, bonus: 0, value: 3 } },
    appliedEffects: [
      ...distinctInert,
      { name: "Up5", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "upgrade", value: "5", phase: "final", priority: 100 }] } },
      { name: "Down3", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "downgrade", value: "3", phase: "final", priority: 101 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorOverBudget, "for", { localize: identityLocalize }).state, "neutral");

  // 4. Monotonic fast path with permanent ability formula (`@des`) + binding cap takes O(N) path with 0 replays
  const desBuffs = Array.from({ length: 50 }, (_, i) => ({
    name: `D${i}`,
    isTemporary: true,
    system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "1", phase: "initial", priority: i + 1 }] },
  }));
  const actorMonoFormula = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: 5 },
      des: { base: 0, racial: 0, bonus: 50, value: 50 },
    },
    appliedEffects: [
      ...desBuffs,
      { name: "AddDES", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@des", phase: "final", priority: 10 }] } },
      { name: "Cap5", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "downgrade", value: "5", phase: "final", priority: 20 }] } },
    ],
  });
  const monoCache = {};
  const resMono = buildAbilityBreakdown(actorMonoFormula, "for", { localize: identityLocalize, _renderCache: monoCache });
  assert.equal(resMono.state, "buffed");
  assert.equal(monoCache.abilitySim.perEffectReplayCache.size, 0);
});

test("Ability: R21 @attributes.nivel.value & uncertain LOO guard, per-effect replacementData isolation, same-ability zero-marginal pair check, and frozen-scalar zero-formula provenance", () => {
  // 1. `@attributes.nivel.value` in final-phase downgrade is stable -> mixed; uncertain derived `@pericias.lut.value` sets classificationIncomplete -> neutral (not confident buffed)
  const actorNivelPath = makeActor({
    nivel: 6,
    sourceAtributos: { for: { base: 0, racial: 0, bonus: 0 } },
    atributos: { for: { base: 0, racial: 0, bonus: 0, value: 2 } },
    rollData: { for: 2, nivel: 6, attributes: { nivel: { value: 6 } } },
    appliedEffects: [
      { name: "Buff 6", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "6", phase: "initial" }] } },
      { name: "Cap Nivel", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "downgrade", value: "@attributes.nivel.value - 4", phase: "final" }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorNivelPath, "for", { localize: identityLocalize }).state, "mixed");

  const actorUncertainLoo = makeActor({
    nivel: 6,
    sourceAtributos: { for: { base: 0, racial: 0, bonus: 0 } },
    atributos: { for: { base: 0, racial: 0, bonus: 0, value: 2 } },
    rollData: { for: 2, nivel: 6, pericias: { lut: { value: 6 } } },
    appliedEffects: [
      { name: "Buff 6", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "6", phase: "initial" }] } },
      { name: "Cap Lut", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "downgrade", value: "@pericias.lut.value - 4", phase: "final" }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorUncertainLoo, "for", { localize: identityLocalize }).state, "neutral");

  // 2. Adjacent temporary effects with identical formula `@effectAmount` but distinct getReplacementData() (x2 vs x0.5) -> mixed
  const actorRepl = makeActor({
    sourceAtributos: { for: { base: 4, racial: 0, bonus: 0 } },
    atributos: { for: { base: 4, racial: 0, bonus: 0, value: 4 } },
    appliedEffects: [
      {
        name: "Double",
        isTemporary: true,
        getReplacementData: () => ({ effectAmount: 2 }),
        system: { changes: [{ key: "system.atributos.for.value", type: "multiply", value: "@effectAmount", phase: "final", priority: 10 }] },
      },
      {
        name: "Halve",
        isTemporary: true,
        getReplacementData: () => ({ effectAmount: 0.5 }),
        system: { changes: [{ key: "system.atributos.for.value", type: "multiply", value: "@effectAmount", phase: "final", priority: 10 }] },
      },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorRepl, "for", { localize: identityLocalize }).state, "mixed");

  // 3. Same-ability mixed-mode redundant penalty pair (initial downgrade -3 + final override -1 behind final upgrade 0) -> mixed
  const actorRedundantPair = makeActor({
    sourceAtributos: { for: { base: -2, racial: 0, bonus: 0 } },
    atributos: { for: { base: -2, racial: 0, bonus: 0, value: 0 } },
    appliedEffects: [
      { name: "InitOvr2", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "2", phase: "initial", priority: 10 }] } },
      { name: "InitCap-3", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "downgrade", value: "-3", phase: "initial", priority: 20 }] } },
      { name: "FinalOvr-1", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "-1", phase: "final", priority: 10 }] } },
      { name: "FinalFloor0", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "upgrade", value: "0", phase: "final", priority: 20 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorRedundantPair, "for", { localize: identityLocalize }).state, "mixed");

  // 4. Frozen-scalar zero-formula (`@for - 2` evaluating to 0) preserves temp initial bonus +2 (not Superseded)
  const actorFrozenZero = makeActor({
    sourceAtributos: { for: { base: 0, racial: 0, bonus: 0 } },
    atributos: { for: { base: 0, racial: 0, bonus: 2, value: 0 } },
    appliedEffects: [
      { name: "Temp +2", isTemporary: true, system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "2", phase: "initial", priority: 10 }] } },
      { name: "PermOvr0", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "0", phase: "final", priority: 10 }] } },
      { name: "PermAddFor-2", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@for - 2", phase: "final", priority: 20 }] } },
    ],
  });
  const resFrozen = buildAbilityBreakdown(actorFrozenZero, "for", { localize: identityLocalize });
  assert.equal(resFrozen.state, "buffed");
  const t2 = resFrozen.groups.find((g) => g.id === "effects")?.entries.find((e) => e.label === "Temp +2");
  assert.ok(t2);
  assert.equal(t2.superseded, false);
  assert.equal(t2.isTemporary, true);
});

test("Ability: R22 >12 zero-marginal reps incomplete fallback, custom getReplacementData affine/monotonic guard, and shared groupReplayCache across 6 abilities", () => {
  // 1. Padding redundant-pair fixture with 10 distinct inert `upgrade -5` effects (>12 zero-marginal reps)
  //    falls back to conservative "neutral" instead of confident "buffed"
  const inertPad = Array.from({ length: 10 }, (_, i) => ({
    name: `Pad${i}`,
    isTemporary: true,
    system: { changes: [{ key: "system.atributos.for.value", type: "upgrade", value: "-5", phase: "initial", priority: i + 1 }] },
  }));
  const actorPaddedPair = makeActor({
    sourceAtributos: { for: { base: -2, racial: 0, bonus: 0 } },
    atributos: { for: { base: -2, racial: 0, bonus: 0, value: 0 } },
    appliedEffects: [
      ...inertPad,
      { name: "InitOvr2", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "2", phase: "initial", priority: 20 }] } },
      { name: "InitCap-3", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "downgrade", value: "-3", phase: "initial", priority: 30 }] } },
      { name: "FinalOvr-1", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "-1", phase: "final", priority: 10 }] } },
      { name: "FinalFloor0", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "upgrade", value: "0", phase: "final", priority: 20 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorPaddedPair, "for", { localize: identityLocalize }).state, "neutral");

  // 2. Permanent final `@des` with custom getReplacementData() returning `{ des: -data.des }` bypasses affine fast path -> mixed
  const actorCustomHook = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: -1 },
      des: { base: 0, racial: 0, bonus: 0, value: 2 },
    },
    appliedEffects: [
      { name: "For+1", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "1", phase: "initial" }] } },
      { name: "Des+2", isTemporary: true, system: { changes: [{ key: "system.atributos.des.value", type: "add", value: "2", phase: "initial" }] } },
      {
        name: "NegDes",
        isTemporary: false,
        getReplacementData: (data) => ({ ...data, des: -(data?.des ?? 0) }),
        system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@des", phase: "final" }] },
      },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorCustomHook, "for", { localize: identityLocalize }).state, "mixed");

  // 3. Shared groupReplayCache reuses identical excluded-effect group replays across all 6 abilities in one render
  const wildUp = Array.from({ length: 4 }, (_, i) => ({
    name: `WU${i}`,
    isTemporary: true,
    system: { changes: [{ key: "system.atributos.*.value", type: "upgrade", value: String(i + 1), phase: "final", priority: i + 1 }] },
  }));
  const actorGroupCache = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
      con: { base: 0, racial: 0, bonus: 0 },
      int: { base: 0, racial: 0, bonus: 0 },
      sab: { base: 0, racial: 0, bonus: 0 },
      car: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: 4 },
      des: { base: 0, racial: 0, bonus: 0, value: 4 },
      con: { base: 0, racial: 0, bonus: 0, value: 4 },
      int: { base: 0, racial: 0, bonus: 0, value: 4 },
      sab: { base: 0, racial: 0, bonus: 0, value: 4 },
      car: { base: 0, racial: 0, bonus: 0, value: 4 },
    },
    appliedEffects: wildUp,
  });
  const sharedGroupCache = {};
  assert.equal(buildAbilityBreakdown(actorGroupCache, "for", { localize: identityLocalize, _renderCache: sharedGroupCache }).state, "buffed");
  const cacheSizeAfterFor = sharedGroupCache.abilitySim.groupReplayCache.size;
  assert.ok(cacheSizeAfterFor > 0 && cacheSizeAfterFor <= 15);
  for (const k of ["des", "con", "int", "sab", "car"]) {
    assert.equal(buildAbilityBreakdown(actorGroupCache, k, { localize: identityLocalize, _renderCache: sharedGroupCache }).state, "buffed");
  }
  assert.equal(sharedGroupCache.abilitySim.groupReplayCache.size, cacheSizeAfterFor);
});

test("Ability: R23 mixed-marginal pair behind override and phase-start getReplacementData snapshot", () => {
  // 1. Base FOR 0 with three temp changes (-3, +2, override +1):
  //    LOO on -3 and +2 gives 0 marginal, LOO on override gives -1 (marginal +2),
  //    but removing {override, -3} gives +2 (conditional marginal -3 -> mixed, not buffed).
  const actorMixedOverride = makeActor({
    sourceAtributos: { for: { base: 0, racial: 0, bonus: 0 } },
    atributos: { for: { base: 0, racial: 0, bonus: 0, value: 1 } },
    appliedEffects: [
      {
        name: "Debuff -3",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "-3", phase: "final", priority: 10 }] },
      },
      {
        name: "Buff +2",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "2", phase: "final", priority: 20 }] },
      },
      {
        name: "Override +1",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "1", phase: "final", priority: 30 }] },
      },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorMixedOverride, "for", { localize: identityLocalize }).state, "mixed");

  // 2. Same-sign stack behind override (+1, +2, override +5) remains buffed
  const actorSameSignOverride = makeActor({
    sourceAtributos: { for: { base: 0, racial: 0, bonus: 0 } },
    atributos: { for: { base: 0, racial: 0, bonus: 0, value: 5 } },
    appliedEffects: [
      {
        name: "Buff +1",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "1", phase: "final", priority: 10 }] },
      },
      {
        name: "Buff +2",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "2", phase: "final", priority: 20 }] },
      },
      {
        name: "Override +5",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "5", phase: "final", priority: 30 }] },
      },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorSameSignOverride, "for", { localize: identityLocalize }).state, "buffed");

  // 3. Foundry v14 calls getReplacementData() once per effect at phase start (actor.mjs:238),
  //    so a permanent final FOR effect reading @alias (copied from data.atributos.des.value)
  //    snapshots DES = 0 even when an earlier final DES +2 runs before it.
  let hookCalls = 0;
  const actorPhaseSnapshot = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: 1 },
      des: { base: 0, racial: 0, bonus: 0, value: 2 },
    },
    appliedEffects: [
      {
        name: "DES Final +2",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.des.value", type: "add", value: "2", phase: "final", priority: 10 }] },
      },
      {
        name: "Perm Alias Hook",
        isTemporary: false,
        getReplacementData(baseData) {
          hookCalls++;
          return { ...baseData, alias: baseData.atributos.des.value };
        },
        system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@alias", phase: "final", priority: 20 }] },
      },
      {
        name: "Temp FOR +1",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "1", phase: "final", priority: 30 }] },
      },
    ],
  });
  const bdSnap = buildAbilityBreakdown(actorPhaseSnapshot, "for", { localize: identityLocalize });
  assert.equal(bdSnap.state, "buffed");
  assert.equal(bdSnap.groups.flatMap((g) => g.entries ?? []).filter((r) => r.kind === "adjustment").length, 0);
  assert.ok(hookCalls >= 1);
});

test("Ability: R24 exact hypercube subset check, phase-boundary eligibility, and opaque replacementData deps", () => {
  // 1. Stacked redundant overrides & upgrades hiding a debuff (-3, override 1, override 1; -3, upgrade 2, upgrade 3) -> mixed
  const actorStackedOverrides = makeActor({
    sourceAtributos: { for: { base: 0, racial: 0, bonus: 0 } },
    atributos: { for: { base: 0, racial: 0, bonus: 0, value: 1 } },
    appliedEffects: [
      { name: "D-3", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "-3", phase: "final", priority: 10 }] } },
      { name: "O1a", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "1", phase: "final", priority: 50 }] } },
      { name: "O1b", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "1", phase: "final", priority: 51 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorStackedOverrides, "for", { localize: identityLocalize }).state, "mixed");

  const actorStackedUpgrades = makeActor({
    sourceAtributos: { for: { base: 0, racial: 0, bonus: 0 } },
    atributos: { for: { base: 0, racial: 0, bonus: 0, value: 3 } },
    appliedEffects: [
      { name: "D-3", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "-3", phase: "final", priority: 10 }] } },
      { name: "U2", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "upgrade", value: "2", phase: "final", priority: 40 }] } },
      { name: "U3", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "upgrade", value: "3", phase: "final", priority: 41 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorStackedUpgrades, "for", { localize: identityLocalize }).state, "mixed");

  // 2. Nonzero/nonzero sign-flipping pair: base +2, temp final -3, x-1, x-1 -> total -1, removing {-3, last x-1} gives -2 (joint +1) -> mixed
  const actorSignFlip = makeActor({
    sourceAtributos: { for: { base: 2, racial: 0, bonus: 0 } },
    atributos: { for: { base: 2, racial: 0, bonus: 0, value: -1 } },
    appliedEffects: [
      { name: "Sub3", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "-3", phase: "final", priority: 10 }] } },
      { name: "Flip1", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "multiply", value: "-1", phase: "final", priority: 20 }] } },
      { name: "Flip2", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "multiply", value: "-1", phase: "final", priority: 30 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorSignFlip, "for", { localize: identityLocalize }).state, "mixed");

  // 3. Final-phase shouldApplyChange sees final phase-start FOR (+2 from initial), not initial 0
  const actorPhaseElig = makeActor({
    sourceAtributos: { for: { base: 0, racial: 0, bonus: 0 } },
    atributos: { for: { base: 0, racial: 0, bonus: 2, value: 1 } },
    appliedEffects: [
      { name: "Init +2", isTemporary: false, system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "2", phase: "initial", priority: 10 }] } },
      { name: "Final Temp +1", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "1", phase: "final", priority: 20 }] } },
      {
        name: "Conditional Final -2",
        isTemporary: false,
        shouldApplyChange(_ch, { replacementData }) {
          return Number(replacementData?.for ?? 0) >= 2;
        },
        system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "-2", phase: "final", priority: 30 }] },
      },
    ],
  });
  const bdPhaseElig = buildAbilityBreakdown(actorPhaseElig, "for", { localize: identityLocalize });
  assert.equal(bdPhaseElig.state, "buffed");
  assert.equal(bdPhaseElig.groups.flatMap((g) => g.entries ?? []).filter((r) => r.kind === "adjustment").length, 0);

  // 4. Custom getReplacementData() aliasing DES into @alias widens depClosure so temp DES +2 + temp FOR -3 -> mixed
  const actorOpaqueAlias = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: -1 },
      des: { base: 0, racial: 0, bonus: 2, value: 2 },
    },
    appliedEffects: [
      { name: "Temp DES +2", isTemporary: true, system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "2", phase: "initial", priority: 10 }] } },
      {
        name: "Perm Alias FOR",
        isTemporary: false,
        getReplacementData(baseData) {
          return { ...baseData, alias: baseData.atributos.des.value };
        },
        system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@alias", phase: "final", priority: 20 }] },
      },
      { name: "Temp FOR -3", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "-3", phase: "final", priority: 30 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorOpaqueAlias, "for", { localize: identityLocalize }).state, "mixed");
});

test("Ability: R25 native shouldApplyChange prototype fast path, nested eligibility cache invalidation, and count-lattice multipliers", () => {
  // 1. Native Foundry v14 inherited shouldApplyChange does NOT trigger opaque dep or disable fast paths:
  //    FOR +2 with 8 unrelated SAB +1 buffs stays "buffed" with 0 group replays.
  class NativeActiveEffect {
    constructor(data) { Object.assign(this, data); }
    shouldApplyChange(change, options) {
      return (change.phase ?? "initial") === (options?.phase ?? "initial");
    }
  }
  const prevAE = globalThis.ActiveEffect;
  globalThis.ActiveEffect = NativeActiveEffect;
  try {
    const sabBuffs = Array.from({ length: 8 }, (_, i) => new NativeActiveEffect({
      name: `SAB+${i}`,
      isTemporary: true,
      system: { changes: [{ key: "system.atributos.sab.bonus", type: "add", value: "1", phase: "initial", priority: 10 + i }] },
    }));
    const actorNative = makeActor({
      sourceAtributos: {
        for: { base: 2, racial: 0, bonus: 0 },
        sab: { base: 0, racial: 0, bonus: 0 },
      },
      atributos: {
        for: { base: 2, racial: 0, bonus: 3, value: 5 },
        sab: { base: 0, racial: 0, bonus: 8, value: 8 },
      },
      appliedEffects: [
        new NativeActiveEffect({
          name: "Perm FOR +1",
          isTemporary: false,
          system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "1", phase: "initial", priority: 5 }] },
        }),
        new NativeActiveEffect({
          name: "Temp FOR +2",
          isTemporary: true,
          system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "2", phase: "initial", priority: 6 }] },
        }),
        ...sabBuffs,
      ],
    });
    const cache = {};
    const bdNative = buildAbilityBreakdown(actorNative, "for", { localize: identityLocalize, _renderCache: cache });
    assert.equal(bdNative.state, "buffed");
    assert.equal(cache.abilitySim.groupReplayCache.size, 0);
  } finally {
    if (prevAE === undefined) delete globalThis.ActiveEffect;
    else globalThis.ActiveEffect = prevAE;
  }

  // 2. Nested phase-start ability state (DES.bonus +1 / DES.value -1 keeps DES total 0) invalidates eligibility cache
  const actorNestedElig = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: 2 },
      des: { base: 0, racial: 0, bonus: 1, value: 0 },
    },
    appliedEffects: [
      {
        name: "Temp DES Split",
        isTemporary: true,
        system: {
          changes: [
            { key: "system.atributos.des.bonus", type: "add", value: "1", phase: "initial", priority: 10 },
            { key: "system.atributos.des.value", type: "add", value: "-1", phase: "initial", priority: 20 },
          ],
        },
      },
      {
        name: "Perm FOR if DES.bonus === 1",
        isTemporary: false,
        shouldApplyChange(_ch, { replacementData }) {
          return Number(replacementData?.atributos?.des?.bonus ?? 0) === 1;
        },
        system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "2", phase: "final", priority: 30 }] },
      },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorNestedElig, "for", { localize: identityLocalize }).state, "buffed");

  // 3. Zero-net two `x-1` (distinct priorities) and three identical same-priority `x-1` both classify as "mixed"
  const actorTwoFlips = makeActor({
    sourceAtributos: { for: { base: 1, racial: 0, bonus: 0 } },
    atributos: { for: { base: 1, racial: 0, bonus: 0, value: 1 } },
    appliedEffects: [
      { name: "F1", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "multiply", value: "-1", phase: "final", priority: 10 }] } },
      { name: "F2", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "multiply", value: "-1", phase: "final", priority: 20 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorTwoFlips, "for", { localize: identityLocalize }).state, "mixed");

  const actorThreeIdenticalFlips = makeActor({
    sourceAtributos: { for: { base: 1, racial: 0, bonus: 0 } },
    atributos: { for: { base: 1, racial: 0, bonus: 0, value: -1 } },
    appliedEffects: [
      { name: "F1", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "multiply", value: "-1", phase: "final", priority: 10 }] } },
      { name: "F2", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "multiply", value: "-1", phase: "final", priority: 10 }] } },
      { name: "F3", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "multiply", value: "-1", phase: "final", priority: 10 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorThreeIdenticalFlips, "for", { localize: identityLocalize }).state, "mixed");
});

test("Ability: R26 bilinear temp formula, zero-net shadow upstream lattice, and rejected T20 aura override", () => {
  // 1. Bilinear temp formula: temp DES.bonus += 1 + temp final FOR.value += 2 * @des - 1
  //    Alone the formula gives -1; with DES +1 it gives +1 -> mixed (not false buffed via affine fast path).
  const actorBilinear = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: 1 },
      des: { base: 0, racial: 0, bonus: 1, value: 1 },
    },
    appliedEffects: [
      { name: "Temp DES +1", isTemporary: true, system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "1", phase: "initial", priority: 10 }] } },
      { name: "Temp Bilinear FOR", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "2 * @des - 1", phase: "final", priority: 20 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorBilinear, "for", { localize: identityLocalize }).state, "mixed");

  // 2. Zero-net shadow .base x -1 stack read indirectly by FOR -> mixed (via shadowTempRecords in lattice gate)
  const actorShadowZeroNet = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 1, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: 1 },
      des: { base: 1, racial: 0, bonus: 0, value: 1 },
    },
    appliedEffects: [
      { name: "FlipBase1", isTemporary: true, system: { changes: [{ key: "system.atributos.des.base", type: "multiply", value: "-1", phase: "initial", priority: 10 }] } },
      { name: "FlipBase2", isTemporary: true, system: { changes: [{ key: "system.atributos.des.base", type: "multiply", value: "-1", phase: "initial", priority: 20 }] } },
      { name: "Read DES Base", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@atributos.des.base", phase: "final", priority: 30 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorShadowZeroNet, "for", { localize: identityLocalize }).state, "mixed");

  // 3. Permanent final override rejected by Tormenta20 native aura shouldApplyChange does NOT seal away a real mixed badge
  class T20ActiveEffect {
    constructor(data) { Object.assign(this, data); }
    shouldApplyChange(change, options) {
      if ((change.phase ?? "initial") !== (options?.phase ?? "initial")) return false;
      return !this.rejectSelfAura;
    }
  }
  const prevAE = globalThis.ActiveEffect;
  globalThis.ActiveEffect = T20ActiveEffect;
  try {
    const actorRejectedAura = makeActor({
      sourceAtributos: { for: { base: 1, racial: 0, bonus: 0 } },
      atributos: { for: { base: 1, racial: 0, bonus: 0, value: 1 } },
      appliedEffects: [
        new T20ActiveEffect({ name: "F1", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "multiply", value: "-1", phase: "final", priority: 10 }] } }),
        new T20ActiveEffect({ name: "F2", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "multiply", value: "-1", phase: "final", priority: 20 }] } }),
        new T20ActiveEffect({ name: "Rejected Aura Override", isTemporary: false, rejectSelfAura: true, system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "2", phase: "final", priority: 50 }] } }),
      ],
    });
    assert.equal(buildAbilityBreakdown(actorRejectedAura, "for", { localize: identityLocalize }).state, "mixed");
  } finally {
    if (prevAE === undefined) delete globalThis.ActiveEffect;
    else globalThis.ActiveEffect = prevAE;
  }
});

test("Ability: R27 transitive bilinear formula, >6 same-sign temp stack, unread shadow write, and custom-eligible override", () => {
  // 1. Transitive bilinear formula relayed through a permanent op:
  //    temp CON.bonus += 1 -> perm DES.bonus += @atributos.con.bonus -> temp final FOR.value += 2 * @des - 1 -> mixed
  const actorTransitiveBilinear = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
      con: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: 1 },
      des: { base: 0, racial: 0, bonus: 1, value: 1 },
      con: { base: 0, racial: 0, bonus: 1, value: 1 },
    },
    appliedEffects: [
      { name: "Temp CON +1", isTemporary: true, system: { changes: [{ key: "system.atributos.con.bonus", type: "add", value: "1", phase: "initial", priority: 10 }] } },
      { name: "Perm Relay DES", isTemporary: false, system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "@atributos.con.bonus", phase: "initial", priority: 20 }] } },
      { name: "Temp Bilinear FOR", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "2 * @des - 1", phase: "final", priority: 30 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorTransitiveBilinear, "for", { localize: identityLocalize }).state, "mixed");

  // 2. >6 same-sign positive temp DES buffs + temp FOR += @des (DES base 3, strictly positive lo > 0) stays buffed (affine fast path)
  const sevenDesEffects = Array.from({ length: 7 }, (_, i) => ({
    name: `Buff DES ${i + 1}`,
    isTemporary: true,
    system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: String(i + 1), phase: "initial", priority: 10 + i }] },
  }));
  const actorSevenSameSign = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 3, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: 31 },
      des: { base: 3, racial: 0, bonus: 28, value: 31 },
    },
    appliedEffects: [
      ...sevenDesEffects,
      { name: "Temp FOR +@des", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@des", phase: "final", priority: 40 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorSevenSameSign, "for", { localize: identityLocalize }).state, "buffed");

  // 3. Unread shadow write (temp DES.base += 2) alongside permanent override=2 seal stays neutral
  const actorUnreadShadow = makeActor({
    sourceAtributos: { des: { base: 2, racial: 0, bonus: 0 } },
    atributos: { des: { base: 4, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Unread DES Base", isTemporary: true, system: { changes: [{ key: "system.atributos.des.base", type: "add", value: "2", phase: "initial", priority: 5 }] } },
      { name: "Buff +3", isTemporary: true, system: { changes: [{ key: "system.atributos.des.value", type: "add", value: "3", phase: "final", priority: 10 }] } },
      { name: "Debuff -1", isTemporary: true, system: { changes: [{ key: "system.atributos.des.value", type: "add", value: "-1", phase: "final", priority: 20 }] } },
      { name: "Perm Reset Override", isTemporary: false, system: { changes: [{ key: "system.atributos.des.value", type: "override", value: "2", phase: "final", priority: 30 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorUnreadShadow, "des", { localize: identityLocalize }).state, "neutral");

  // 4. Custom shouldApplyChange hook rejected in full pass cannot be skipped as sealed
  const actorCustomRejectedSeal = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: 2 },
      des: { base: 0, racial: 0, bonus: 2, value: 2 },
    },
    appliedEffects: [
      { name: "Temp DES A", isTemporary: true, system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "1", phase: "initial", priority: 10 }] } },
      { name: "Temp DES B", isTemporary: true, system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "1", phase: "initial", priority: 11 }] } },
      { name: "Perm Seal FOR=2", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "2", phase: "final", priority: 20 }] } },
      {
        name: "Conditional FOR +1 when DES==1",
        isTemporary: true,
        shouldApplyChange(change, options) {
          if ((change.phase ?? "initial") !== (options?.phase ?? "initial")) return false;
          return options?.replacementData?.des === 1;
        },
        system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "1", phase: "final", priority: 30 }] },
      },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorCustomRejectedSeal, "for", { localize: identityLocalize }).state, "mixed");
});

test("Ability: R28 opposite-sign multi-route sensitivity interval and Universal Keybindings logical delegation", () => {
  // 1. Opposite-sign multi-route upstream effect:
  //    DES=3, FOR=10; T1: temp DES.bonus += 2; perm FOR -= @des; T2: temp FOR += 2 * @des.
  //    T2's own contribution is strictly positive [6, 10], but T1's marginal is -2 without T2 and +2 with T2 -> mixed!
  const actorOppositeRoutes = makeActor({
    sourceAtributos: {
      for: { base: 10, racial: 0, bonus: 0 },
      des: { base: 3, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 10, racial: 0, bonus: 0, value: 15 },
      des: { base: 3, racial: 0, bonus: 2, value: 5 },
    },
    appliedEffects: [
      { name: "T1 DES +2", isTemporary: true, system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "2", phase: "initial", priority: 10 }] } },
      { name: "Perm FOR -@des", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "-@des", phase: "final", priority: 20 }] } },
      { name: "T2 FOR +2*@des", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "2 * @des", phase: "final", priority: 30 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorOppositeRoutes, "for", { localize: identityLocalize }).state, "mixed");

  // 2. Universal Keybindings delegation: when Foundry's _getMatchingActions resolves a logical key to another action
  //    (e.g. Dvorak {key: "y", code: "KeyT"} bound to another action on KeyY), matchesPinKeybinding must NOT steal it.
  const mockKM = {
    isUniversalMode: true,
    getKeyboardEventContext: (ev) => ({ key: ev.code, logicalKey: ev.key, isControl: false, isShift: false, isAlt: false }),
    _getMatchingActions: () => [{ action: "someModule.logicalY" }],
  };
  assert.equal(matchesPinKeybinding({ key: "y", code: "KeyT" }, { KeyboardManager: mockKM }), false);
  const mockKMHit = {
    ...mockKM,
    _getMatchingActions: () => [{ action: "paragon.pinTooltip" }],
  };
  assert.equal(matchesPinKeybinding({ key: "t", code: "KeyK" }, { KeyboardManager: mockKMHit }), true);
});

test("Ability: R29 vanishing zero-delta temporary formula in full stack still triggers count-lattice (mixed)", () => {
  // Base DES=1, FOR=0; A: temp DES.bonus += 1; B: temp final FOR.value += @des - 2.
  // Subsets: {} -> 0, {A} -> 0, {B} -> -1, {A,B} -> 0. B vanishes in full stack (delta 0) -> mixed!
  const actorVanishingFormula = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 1, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: 0 },
      des: { base: 1, racial: 0, bonus: 1, value: 2 },
    },
    appliedEffects: [
      { name: "Temp DES +1", isTemporary: true, system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "1", phase: "initial", priority: 10 }] } },
      { name: "Temp FOR +@des-2", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@des - 2", phase: "final", priority: 20 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorVanishingFormula, "for", { localize: identityLocalize }).state, "mixed");
});

test("Ability: R30 inert literal shadow-field upgrade active in subset still triggers count-lattice (mixed)", () => {
  // Source DES base=0, FOR base=0; A: temp final DES.base += 2; B: temp final DES.base upgrade 1;
  // Perm final FOR.value += @atributos.des.base * (@atributos.des.base - 2).
  // Subsets: {} -> 0, {A} -> 0, {B} -> -1, {A,B} -> 0 -> mixed!
  const actorInertShadowUpgrade = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: 0 },
      des: { base: 2, racial: 0, bonus: 0, value: 0 },
    },
    appliedEffects: [
      { name: "Temp DES Base +2", isTemporary: true, system: { changes: [{ key: "system.atributos.des.base", type: "add", value: "2", phase: "final", priority: 10 }] } },
      { name: "Temp DES Base Upgrade 1", isTemporary: true, system: { changes: [{ key: "system.atributos.des.base", type: "upgrade", value: "1", phase: "final", priority: 20 }] } },
      { name: "Perm Quadratic FOR", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@atributos.des.base * (@atributos.des.base - 2)", phase: "final", priority: 30 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorInertShadowUpgrade, "for", { localize: identityLocalize }).state, "mixed");

  // Braced Foundry reference form `@{atributos.des.base}` must also be detected by the shadow-read scan
  const actorBracedShadowUpgrade = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: 0 },
      des: { base: 2, racial: 0, bonus: 0, value: 0 },
    },
    appliedEffects: [
      { name: "Temp DES Base +2", isTemporary: true, system: { changes: [{ key: "system.atributos.des.base", type: "add", value: "2", phase: "final", priority: 10 }] } },
      { name: "Temp DES Base Upgrade 1", isTemporary: true, system: { changes: [{ key: "system.atributos.des.base", type: "upgrade", value: "1", phase: "final", priority: 20 }] } },
      { name: "Perm Braced Quadratic FOR", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@{atributos.des.base} * (@{atributos.des.base} - 2)", phase: "final", priority: 30 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorBracedShadowUpgrade, "for", { localize: identityLocalize }).state, "mixed");

  // Upstream writes read by FOR before a later DES override=0 must not be pruned as superseded
  const actorUpstreamReadBeforeOverride = makeActor({
    sourceAtributos: {
      for: { base: 0, racial: 0, bonus: 0 },
      des: { base: 0, racial: 0, bonus: 0 },
    },
    atributos: {
      for: { base: 0, racial: 0, bonus: 0, value: 0 },
      des: { base: 0, racial: 0, bonus: 0, value: 0 },
    },
    appliedEffects: [
      { name: "Temp DES +2", isTemporary: true, system: { changes: [{ key: "system.atributos.des.value", type: "add", value: "2", phase: "final", priority: 10 }] } },
      { name: "Temp DES Upgrade 1", isTemporary: true, system: { changes: [{ key: "system.atributos.des.value", type: "upgrade", value: "1", phase: "final", priority: 20 }] } },
      { name: "Perm Read DES", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@atributos.des.value * (@atributos.des.value - 2)", phase: "final", priority: 30 }] } },
      { name: "Perm Later DES Override 0", isTemporary: false, system: { changes: [{ key: "system.atributos.des.value", type: "override", value: "0", phase: "final", priority: 40 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorUpstreamReadBeforeOverride, "for", { localize: identityLocalize }).state, "mixed");

  // Temporary override superseding an earlier temporary buff is mixed (removing the override exposes +2)
  const actorTempOverrideOverTempBuff = makeActor({
    sourceAtributos: { for: { base: 0, racial: 0, bonus: 0 } },
    atributos: { for: { base: 0, racial: 0, bonus: 0, value: 0 } },
    appliedEffects: [
      { name: "Temp FOR +2", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "2", phase: "final", priority: 10 }] } },
      { name: "Temp FOR Override 0", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "0", phase: "final", priority: 20 }] } },
    ],
  });
  assert.equal(buildAbilityBreakdown(actorTempOverrideOverTempBuff, "for", { localize: identityLocalize }).state, "mixed");

  // Unread shadow-field writes (e.g. 5 distinct FOR.base overrides) must not bloat the 64-state lattice budget
  const actorWithFiveUnreadShadowOverrides = makeActor({
    sourceAtributos: { for: { base: 0, racial: 0, bonus: 0 } },
    atributos: { for: { base: 5, racial: 0, bonus: 0, value: 0 } },
    appliedEffects: [
      { name: "Temp FOR +2", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "2", phase: "final", priority: 10 }] } },
      { name: "Temp FOR Override 0", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "0", phase: "final", priority: 20 }] } },
      ...Array.from({ length: 5 }, (_, i) => ({
        name: `Unread FOR Base ${i + 1}`,
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.base", type: "override", value: String(i + 1), phase: "final", priority: 30 + i }] },
      })),
    ],
  });
  assert.equal(buildAbilityBreakdown(actorWithFiveUnreadShadowOverrides, "for", { localize: identityLocalize }).state, "mixed");

  // Earlier initial-phase read of FOR.base must not retain later final-phase FOR.base overrides in the replay lattice
  const actorEarlierReadLaterShadowWrites = makeActor({
    sourceAtributos: { for: { base: 0, racial: 0, bonus: 0 } },
    atributos: { for: { base: 5, racial: 0, bonus: 0, value: 0 } },
    appliedEffects: [
      { name: "Perm Initial Read Base", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "@atributos.for.base", phase: "initial", priority: 5 }] } },
      { name: "Temp FOR +2", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "2", phase: "final", priority: 10 }] } },
      { name: "Temp FOR Override 0", isTemporary: true, system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "0", phase: "final", priority: 20 }] } },
      ...Array.from({ length: 5 }, (_, i) => ({
        name: `Late Unread FOR Base ${i + 1}`,
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.base", type: "override", value: String(i + 1), phase: "final", priority: 30 + i }] },
      })),
    ],
  });
  assert.equal(buildAbilityBreakdown(actorEarlierReadLaterShadowWrites, "for", { localize: identityLocalize }).state, "mixed");

  // Unread shadow write must not disable affine/monotonic fast paths on a 7-effect same-sign buff stack
  const actorSevenBuffsPlusUnreadShadow = makeActor({
    sourceAtributos: { for: { base: 0, racial: 0, bonus: 0 } },
    atributos: { for: { base: 9, racial: 0, bonus: 0, value: 28 } },
    appliedEffects: [
      ...Array.from({ length: 7 }, (_, i) => ({
        name: `Temp FOR +${i + 1}`,
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.value", type: "add", value: String(i + 1), phase: "final", priority: 10 + i }] },
      })),
      { name: "Unread Final FOR Base Override", isTemporary: true, system: { changes: [{ key: "system.atributos.for.base", type: "override", value: "9", phase: "final", priority: 50 }] } },
    ],
  });
  const bdSevenPlusUnread = buildAbilityBreakdown(actorSevenBuffsPlusUnreadShadow, "for", { localize: identityLocalize });
  assert.equal(bdSevenPlusUnread.total, 28);
  assert.equal(bdSevenPlusUnread.state, "buffed");

  // formatPinKeybindingLabel with excludeNativeActivation skips unmodified and Shift-only Enter/Space and falls back to usable alternates
  assert.equal(
    formatPinKeybindingLabel({ bindings: [{ key: "Enter", modifiers: [] }], excludeNativeActivation: true }),
    "",
  );
  assert.equal(
    formatPinKeybindingLabel({ bindings: [{ key: "Enter", modifiers: ["Shift"] }], excludeNativeActivation: true }),
    "",
  );
  assert.equal(
    formatPinKeybindingLabel({ bindings: [{ key: "Space", modifiers: ["Shift"] }], excludeNativeActivation: true }),
    "",
  );
  assert.equal(
    formatPinKeybindingLabel({
      bindings: [{ key: "Space", modifiers: [] }, { key: "Enter", modifiers: ["Shift"] }, { key: "KeyP", modifiers: ["Shift"] }],
      excludeNativeActivation: true,
    }),
    "Shift+P",
  );
  assert.equal(
    formatPinKeybindingLabel({ bindings: [{ key: "Enter", modifiers: ["Alt"] }], excludeNativeActivation: true }),
    "Alt+Enter",
  );

  // Ability tooltip (PinHintRoll) also excludes native-activation bindings from its rendered footer hint
  const prevFoundryR35 = globalThis.foundry;
  const prevGameR35 = globalThis.game;
  globalThis.foundry = { utils: { escapeHTML: (s) => String(s ?? "") } };
  globalThis.game = {
    i18n: { localize: identityLocalize, format: (k, d) => `${k}:${d?.key ?? ""}` },
    keybindings: { get: () => [{ key: "Enter", modifiers: ["Shift"] }] },
  };
  try {
    const htmlEnter = buildStatBreakdownTooltipHTML(bdSevenPlusUnread, { sheetId: "s1", actorUuid: "Actor.1" });
    assert.ok(htmlEnter.includes("PARAGON.Breakdown.PinHintRollUnbound"));
    assert.ok(!htmlEnter.includes("Shift+Enter"));
  } finally {
    if (prevFoundryR35 === undefined) delete globalThis.foundry;
    else globalThis.foundry = prevFoundryR35;
    if (prevGameR35 === undefined) delete globalThis.game;
    else globalThis.game = prevGameR35;
  }
});

test("Ability Tooltip HTML: renders signed totalText, ability icon, and PinHintRoll", () => {
  const prevFoundry = globalThis.foundry;
  const prevGame = globalThis.game;
  globalThis.foundry = {
    utils: { escapeHTML: (s) => String(s ?? "") },
  };
  globalThis.game = { i18n: { localize: identityLocalize } };
  try {
    const actor = makeActor({ atributos: { des: { base: 4, racial: 0, bonus: 0, value: 4 } } });
    const bd = buildAbilityBreakdown(actor, "des", { localize: identityLocalize });
    const html = buildStatBreakdownTooltipHTML(bd, { sheetId: "s1", actorUuid: "Actor.1" });
    assert.ok(html.includes("fa-solid fa-bolt"));
    assert.ok(html.includes(">+4<"));
    assert.ok(html.includes("PARAGON.Breakdown.PinHintRoll"));
  } finally {
    if (prevFoundry === undefined) delete globalThis.foundry;
    else globalThis.foundry = prevFoundry;
    if (prevGame === undefined) delete globalThis.game;
    else globalThis.game = prevGame;
  }
});

test("Skill: base formula (half-level, ability, training, manual outros) + dynamic resolveStatBreakdown", () => {
  const actor = makeActor({
    nivel: 8,
    treino: 4,
    atributos: { con: { base: 3, racial: 0, bonus: 0, value: 3 } },
    pericias: {
      fort: { label: "Fortitude", atributo: "con", treinado: true, outros: 2, bonus: [], condi: 0, value: 13 },
    },
    sourcePericias: {
      fort: { outros: 2 },
    },
  });
  const bd = resolveStatBreakdown("skill:fort", actor, { localize: identityLocalize });
  assert.ok(bd);
  assert.equal(bd.key, "skill:fort");
  assert.equal(bd.title, "Fortitude");
  assert.equal(bd.total, 13);
  assert.equal(bd.totalText, "+13");
  assert.equal(bd.state, "neutral");
  assert.equal(bd.pinHintKey, "PARAGON.Breakdown.PinHintRoll");
  assert.equal(bd.groups.find((g) => g.id === "unattributed"), undefined);
  const perm = bd.groups.find((g) => g.id === "permanent").entries;
  assert.equal(perm.find((e) => e.label === "PARAGON.Breakdown.HalfLevel").numeric, 4);
  assert.equal(perm.find((e) => e.label === "PARAGON.Breakdown.Ability (CON)").numeric, 3);
  assert.equal(perm.find((e) => e.label === "PARAGON.Breakdown.Training").numeric, 4);
  assert.equal(perm.find((e) => e.label === "PARAGON.Breakdown.ManualOther").numeric, 2);
  // "ofic" placeholder returns null
  assert.equal(buildSkillBreakdown(actor, "ofic", { localize: identityLocalize }), null);
});

test("Skill: PDA decomposition (PenaltyField -Math.abs semantics + armor/shield) and size modifier on Furtividade", () => {
  const actor = makeActor({
    nivel: 6,
    treino: 2,
    tracos: { tamanho: "peq" },
    atributos: { des: { base: 4, racial: 0, bonus: 0, value: 4 } },
    // PenaltyField casts add "3" to -Math.abs(3) = -3, plus armor (-5) and shield (-1) -> total pda = -9
    defesa: { pda: -9 },
    sourceDefesa: { pda: 0 },
    items: [
      { id: "a1", name: "Armadura Completa", type: "equipamento", system: { tipo: "pesada", equipado: true, armadura: { value: 10, penalidade: -5, maxAtr: 0 } } },
      { id: "s1", name: "Escudo Leve", type: "equipamento", system: { tipo: "escudo", equipado: true, armadura: { value: 1, penalidade: -1 } } },
    ],
    appliedEffects: [
      { name: "Peso Extra", isTemporary: true, system: { changes: [{ key: "system.attributes.defesa.pda", type: "add", value: "3", phase: "initial" }] } },
    ],
    pericias: {
      // half(3) + des(4) + treino(2) + size(+2) + armor(-5) + shield(-1) + Peso Extra(-3) = 2
      furt: { label: "Furtividade", atributo: "des", treinado: true, pda: true, size: true, outros: 0, bonus: [], condi: 0, value: 2 },
    },
    sourcePericias: { furt: { outros: 0 } },
  });
  const bd = buildSkillBreakdown(actor, "furt", { localize: identityLocalize });
  assert.equal(bd.total, 2);
  assert.equal(bd.state, "debuffed");
  assert.equal(bd.groups.find((g) => g.id === "unattributed"), undefined);
  const perm = bd.groups.find((g) => g.id === "permanent").entries;
  assert.equal(perm.find((e) => e.label === "PARAGON.Breakdown.Size").numeric, 2);
  assert.equal(perm.find((e) => e.label === "Armadura Completa").numeric, -5);
  assert.equal(perm.find((e) => e.label === "Escudo Leve").numeric, -1);
  const eff = bd.groups.find((g) => g.id === "effects").entries;
  assert.equal(eff.find((e) => e.label === "Peso Extra").numeric, -3);
});

test("Skill: global modifiers routing (geral, resistencia vs semataque vs ataque, atr.<key>) + wildcards + phase separation", () => {
  const actor = makeActor({
    nivel: 4,
    treino: 2,
    atributos: {
      con: { base: 2, racial: 0, bonus: 1, value: 5 }, // +1 initial temp, +2 final temp (ignored by prepareSkill!)
      for: { base: 3, racial: 0, bonus: 0, value: 3 },
      des: { base: 2, racial: 0, bonus: 0, value: 2 },
    },
    modificadores: {
      pericias: {
        geral: ["+1"],
        resistencia: ["+2"],
        ataque: ["+3"],
        semataque: ["-2"],
        atr: { con: ["+1"] },
      },
    },
    appliedEffects: [
      { name: "Físico Inicial", isTemporary: true, system: { changes: [{ key: "system.atributos.con.bonus", type: "add", value: "1", phase: "initial" }] } },
      { name: "CON Final Ignorado", isTemporary: true, system: { changes: [{ key: "system.atributos.con.value", type: "add", value: "2", phase: "final" }] } },
      { name: "Bênção Geral", isTemporary: true, system: { changes: [{ key: "system.modificadores.pericias.geral", type: "add", value: "+1", phase: "initial" }] } },
      { name: "Aura de Paladino", isTemporary: false, system: { changes: [{ key: "system.modificadores.pericias.resistencia", type: "add", value: "+2", phase: "initial" }] } },
      { name: "Foco em Ataque", isTemporary: false, system: { changes: [{ key: "system.modificadores.pericias.ataque", type: "add", value: "+3", phase: "initial" }] } },
      { name: "Fadiga Social", isTemporary: true, system: { changes: [{ key: "system.modificadores.pericias.semataque", type: "add", value: "-2", phase: "initial" }] } },
      { name: "Vigor CON", isTemporary: false, system: { changes: [{ key: "system.modificadores.pericias.atr.con", type: "add", value: "+1", phase: "initial" }] } },
      { name: "Abalado", isTemporary: true, statuses: new Set(["abalado"]), system: { changes: [{ key: "system.pericias.*.condi", type: "add", value: "-2", phase: "initial" }] } },
      { name: "Ajuste Final", isTemporary: true, system: { changes: [{ key: "system.pericias.fort.value", type: "add", value: "1", phase: "final" }] } },
    ],
    pericias: {
      // fort: half(2) + preFinalCon(3) + treino(2) + geral(1) + res(2) + atr.con(1) + condi(-2) + final(+1) = 10 (NO semataque!)
      fort: { label: "Fortitude", atributo: "con", treinado: true, outros: 0, bonus: [], condi: -2, value: 10 },
      // luta: half(2) + for(3) + treino(2) + geral(1) + ataque(3) + condi(-2) = 9
      luta: { label: "Luta", atributo: "for", treinado: true, outros: 0, bonus: [], condi: -2, value: 9 },
      // acro: half(2) + des(2) + geral(1) + semataque(-2) + condi(-2) = 1
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: -2, value: 1 },
    },
    sourcePericias: {
      fort: { outros: 0 },
      luta: { outros: 0 },
      acro: { outros: 0 },
    },
  });

  const fort = buildSkillBreakdown(actor, "fort", { localize: identityLocalize });
  assert.equal(fort.groups.find((g) => g.id === "unattributed"), undefined);
  assert.equal(fort.state, "mixed"); // +1 CON temp, +1 geral temp, +1 final temp vs -2 Abalado temp
  const fortEff = fort.groups.find((g) => g.id === "effects").entries;
  assert.ok(fortEff.some((e) => e.label === "Aura de Paladino" && e.numeric === 2));
  assert.ok(fortEff.some((e) => e.label === "Vigor CON" && e.numeric === 1));
  assert.ok(fortEff.some((e) => e.label === "Abalado" && e.numeric === -2 && e.isCondition));
  assert.ok(fortEff.some((e) => e.label === "Ajuste Final" && e.numeric === 1));
  assert.equal(fortEff.some((e) => e.label === "Fadiga Social"), false);

  const luta = buildSkillBreakdown(actor, "luta", { localize: identityLocalize });
  assert.equal(luta.groups.find((g) => g.id === "unattributed"), undefined);
  assert.ok(luta.groups.find((g) => g.id === "effects").entries.some((e) => e.label === "Foco em Ataque" && e.numeric === 3));

  const acro = buildSkillBreakdown(actor, "acro", { localize: identityLocalize });
  assert.equal(acro.groups.find((g) => g.id === "unattributed"), undefined);
  assert.equal(acro.state, "mixed"); // +1 geral temp vs -2 semataque temp, -2 Abalado temp
  assert.ok(acro.groups.find((g) => g.id === "effects").entries.some((e) => e.label === "Fadiga Social" && e.numeric === -2));
});

test("Skill Tooltip HTML: renders dice-d20 icon, signed total, PinHintRoll, and custom Ofício key", () => {
  const prevFoundry = globalThis.foundry;
  const prevGame = globalThis.game;
  globalThis.foundry = { utils: { escapeHTML: (s) => String(s ?? "") } };
  globalThis.game = { i18n: { localize: identityLocalize } };
  try {
    const actor = makeActor({
      nivel: 6,
      treino: 2,
      atributos: { int: { base: 3, racial: 0, bonus: 0, value: 3 } },
      pericias: {
        ofi1: { label: "Ofício (Ferreiro)", atributo: "int", treinado: true, st: true, outros: 0, bonus: [], condi: 0, value: 8 },
      },
      sourcePericias: { ofi1: { outros: 0 } },
    });
    const bd = resolveStatBreakdown("skill:ofi1", actor, { localize: identityLocalize });
    const html = buildStatBreakdownTooltipHTML(bd, { sheetId: "s1", actorUuid: "Actor.1" });
    assert.ok(html.includes("fa-solid fa-dice-d20"));
    assert.ok(html.includes("Ofício (Ferreiro)"));
    assert.ok(html.includes(">+8<"));
    assert.ok(html.includes("PARAGON.Breakdown.PinHintRoll"));
  } finally {
    if (prevFoundry === undefined) delete globalThis.foundry;
    else globalThis.foundry = prevFoundry;
    if (prevGame === undefined) delete globalThis.game;
    else globalThis.game = prevGame;
  }
});

test("Skill: R1 parity (save fallback to semataque, final override reconciliation, opposing indirect ability mixed, fractions, 1d4 guard, and _renderCache single-pass)", () => {
  // 1. Resistance skill falls through to semataque when resistencia pool is empty
  const actorFallback = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { con: { base: 2, racial: 0, bonus: 0, value: 2 } },
    modificadores: { pericias: { resistencia: [], semataque: ["-2"] } },
    appliedEffects: [
      { name: "Exaustão", isTemporary: true, system: { changes: [{ key: "system.modificadores.pericias.semataque", type: "add", value: "-2", phase: "initial" }] } },
    ],
    pericias: {
      fort: { label: "Fortitude", atributo: "con", treinado: true, outros: 0, bonus: [], condi: 0, value: 4 },
    },
    sourcePericias: { fort: { outros: 0 } },
  });
  const resFallback = buildSkillBreakdown(actorFallback, "fort", { localize: identityLocalize });
  assert.equal(resFallback.state, "debuffed");
  assert.equal(resFallback.groups.find((g) => g.id === "unattributed"), undefined);
  assert.ok(resFallback.groups.find((g) => g.id === "effects").entries.some((e) => e.label === "Exaustão" && e.numeric === -2));

  // 2. Final-phase override on skill.value supersedes pre-final temp buffs (perm override -> neutral; temp override -> buffed)
  const actorPermOvr = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Buff Inicial", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.outros", type: "add", value: "2", phase: "initial" }] } },
      { name: "Fixo 12", isTemporary: false, system: { changes: [{ key: "system.pericias.acro.value", type: "override", value: "12", phase: "final" }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: true, outros: 2, bonus: [], condi: 0, value: 12 },
    },
    sourcePericias: { acro: { outros: 0 } },
  });
  const resPermOvr = buildSkillBreakdown(actorPermOvr, "acro", { localize: identityLocalize });
  assert.equal(resPermOvr.state, "neutral");
  assert.equal(resPermOvr.groups.find((g) => g.id === "unattributed"), undefined);

  const actorTempOvr = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Forma Perfeita", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.value", type: "override", value: "20", phase: "final" }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: true, outros: 0, bonus: [], condi: 0, value: 20 },
    },
    sourcePericias: { acro: { outros: 0 } },
  });
  const resTempOvr = buildSkillBreakdown(actorTempOvr, "acro", { localize: identityLocalize });
  assert.equal(resTempOvr.state, "buffed");
  assert.equal(resTempOvr.groups.find((g) => g.id === "unattributed"), undefined);

  // 3. Opposing temporary effects on key ability (+2 / -2) preserve "mixed" state on skill, and initial .value is preserved behind final override
  const actorMixedAttr = makeActor({
    nivel: 4,
    treino: 0,
    sourceAtributos: { con: { base: 2, racial: 0, bonus: 0 } },
    atributos: { con: { base: 2, racial: 0, bonus: 0, value: 9 } },
    appliedEffects: [
      { name: "CON +2", isTemporary: true, system: { changes: [{ key: "system.atributos.con.bonus", type: "add", value: "2", phase: "initial" }] } },
      { name: "CON -2", isTemporary: true, system: { changes: [{ key: "system.atributos.con.bonus", type: "add", value: "-2", phase: "initial" }] } },
      { name: "CON InitVal +3", isTemporary: false, system: { changes: [{ key: "system.atributos.con.value", type: "add", value: "3", phase: "initial" }] } },
      { name: "CON FinalOvr 9", isTemporary: false, system: { changes: [{ key: "system.atributos.con.value", type: "override", value: "9", phase: "final" }] } },
    ],
    pericias: {
      // half(2) + preFinalCon(2 + 3 + 2 - 2 = 5) = 7
      fort: { label: "Fortitude", atributo: "con", treinado: false, outros: 0, bonus: [], condi: 0, value: 7 },
    },
    sourcePericias: { fort: { outros: 0 } },
  });
  const resMixedAttr = buildSkillBreakdown(actorMixedAttr, "fort", { localize: identityLocalize });
  assert.equal(resMixedAttr.state, "mixed");
  assert.equal(resMixedAttr.groups.find((g) => g.id === "unattributed"), undefined);

  // 4. Fractional +0.5 + +0.5 bonuses combine to +1 before truncation -> buffed with 0 unattributed
  const actorFrac = makeActor({
    nivel: 4,
    treino: 0,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Meio A", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.bonus", type: "add", value: "0.5", phase: "initial" }] } },
      { name: "Meio B", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.bonus", type: "add", value: "0.5", phase: "initial" }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: ["0.5", "0.5"], condi: 0, value: 5 },
    },
    sourcePericias: { acro: { outros: 0 } },
  });
  const resFrac = buildSkillBreakdown(actorFrac, "acro", { localize: identityLocalize });
  assert.equal(resFrac.state, "buffed");
  assert.equal(resFrac.groups.find((g) => g.id === "unattributed"), undefined);

  // 5. Unresolved dice term `1d4` suppresses confident pip -> neutral
  const actorDice = makeActor({
    nivel: 4,
    treino: 0,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Temp +2", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.outros", type: "add", value: "2", phase: "initial" }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 2, bonus: ["1d4"], condi: 0, value: 1 },
    },
    sourcePericias: { acro: { outros: 0 } },
  });
  assert.equal(buildSkillBreakdown(actorDice, "acro", { localize: identityLocalize }).state, "neutral");

  // 6. _renderCache evaluates shouldApplyChange only once across multiple skills and memoizes repeated skill calls
  let eligibilityCalls = 0;
  const actorCache = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { con: { base: 2, racial: 0, bonus: 0, value: 2 }, des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      {
        name: "Wildcard",
        isTemporary: true,
        shouldApplyChange: () => {
          eligibilityCalls++;
          return true;
        },
        system: { changes: [{ key: "system.pericias.*.condi", type: "add", value: "-2", phase: "initial" }] },
      },
    ],
    pericias: {
      fort: { label: "Fortitude", atributo: "con", treinado: true, outros: 0, bonus: [], condi: -2, value: 4 },
      refl: { label: "Reflexos", atributo: "des", treinado: true, outros: 0, bonus: [], condi: -2, value: 4 },
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: -2, value: 2 },
    },
    sourcePericias: { fort: { outros: 0 }, refl: { outros: 0 }, acro: { outros: 0 } },
  });
  const sharedCache = {};
  const f1 = buildSkillBreakdown(actorCache, "fort", { localize: identityLocalize, _renderCache: sharedCache });
  const f2 = buildSkillBreakdown(actorCache, "fort", { localize: identityLocalize, _renderCache: sharedCache });
  buildSkillBreakdown(actorCache, "refl", { localize: identityLocalize, _renderCache: sharedCache });
  buildSkillBreakdown(actorCache, "acro", { localize: identityLocalize, _renderCache: sharedCache });
  assert.strictEqual(f1, f2);
  assert.equal(eligibilityCalls, 1);
});

test("Skill: R2 parity (temp ability override delta, displaced semataque routing, final condi override, temp training, phase-accurate eligibility & replacementData, final fractional buff, cached isSuppressed)", () => {
  // 1. Temporary override lowering FOR 5 -> 2 must classify Luta as debuffed (not buffed)
  const actorAttrOvr = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { for: { base: 5, racial: 0, bonus: 0, value: 2 } },
    sourceAtributos: { for: { base: 5, racial: 0, bonus: 0 } },
    appliedEffects: [
      {
        name: "Fraqueza",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.for.value", type: "override", value: "2", phase: "initial" }] },
      },
    ],
    pericias: {
      luta: { label: "Luta", atributo: "for", treinado: true, outros: 0, bonus: [], condi: 0, value: 6 },
    },
    sourcePericias: { luta: { outros: 0, treinado: true } },
  });
  const lutaBd = buildSkillBreakdown(actorAttrOvr, "luta", { localize: identityLocalize });
  assert.strictEqual(lutaBd.state, "debuffed");
  assert.ok(lutaBd.groups[0].entries[1].detail.includes("Fraqueza (="));

  // 2. Temporary resistencia +1 displacing permanent semataque +5 lowers Fortitude by 4 -> debuffed
  const actorDisplace = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { con: { base: 2, racial: 0, bonus: 0, value: 2 } },
    modificadores: { pericias: { geral: [], resistencia: ["1"], semataque: ["5"], ataque: [], atr: {} } },
    appliedEffects: [
      {
        name: "Aura Temporária",
        isTemporary: true,
        system: { changes: [{ key: "system.modificadores.pericias.resistencia", type: "add", value: "1", phase: "initial" }] },
      },
      {
        name: "Bônus Permanente",
        isTemporary: false,
        system: { changes: [{ key: "system.modificadores.pericias.semataque", type: "add", value: "5", phase: "initial" }] },
      },
    ],
    pericias: {
      fort: { label: "Fortitude", atributo: "con", treinado: true, outros: 0, bonus: [], condi: 0, value: 7 },
    },
    sourcePericias: { fort: { outros: 0, treinado: true } },
  });
  const fortDisplaced = buildSkillBreakdown(actorDisplace, "fort", { localize: identityLocalize });
  assert.strictEqual(fortDisplaced.state, "debuffed");

  // 3. Final-phase non-additive .condi override does not leak into pre-final breakdown
  const actorFinalCondi = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { con: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      {
        name: "Condição Final",
        isTemporary: true,
        system: { changes: [{ key: "system.pericias.fort.condi", type: "override", value: "-2", phase: "final" }] },
      },
    ],
    pericias: {
      fort: { label: "Fortitude", atributo: "con", treinado: true, outros: 0, bonus: [], condi: -2, value: 6 },
    },
    sourcePericias: { fort: { outros: 0, treinado: true, condi: 0 } },
  });
  const fortFinalCondi = buildSkillBreakdown(actorFinalCondi, "fort", { localize: identityLocalize });
  assert.strictEqual(fortFinalCondi.state, "neutral");
  assert.strictEqual(fortFinalCondi.groups.find((g) => g.id === "unattributed"), undefined);

  // 4. Temporary initial-phase .treinado override attributes training to the effect -> buffed
  const actorTempTrain = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      {
        name: "Memória Emprestada",
        isTemporary: true,
        system: { changes: [{ key: "system.pericias.acro.treinado", type: "override", value: "true", phase: "initial" }] },
      },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: true, outros: 0, bonus: [], condi: 0, value: 6 },
    },
    sourcePericias: { acro: { outros: 0, treinado: false } },
  });
  const acroTrain = buildSkillBreakdown(actorTempTrain, "acro", { localize: identityLocalize });
  assert.strictEqual(acroTrain.state, "buffed");
  assert.ok(acroTrain.groups.find((g) => g.id === "effects")?.entries.some((e) => e.label === "Memória Emprestada" && e.numeric === 2));

  // 5. Phase-accurate final eligibility under _renderCache + getReplacementData(data) + final fractional +0.5 buff
  let suppressedReads = 0;
  const eligEffect = {
    name: "Foco Final",
    isTemporary: true,
    get isSuppressed() {
      suppressedReads++;
      return false;
    },
    getReplacementData: (data) => ({ half: data?.meionivel ?? 0 }),
    shouldApplyChange: (_ch, { phase, replacementData }) => phase !== "final" || (replacementData?.des ?? 0) >= 4,
    system: {
      changes: [
        { key: "system.pericias.acro.value", type: "add", value: "0.5", phase: "final" },
      ],
    },
  };
  const actorPhaseElig = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { des: { base: 2, racial: 0, bonus: 2, value: 4 } },
    sourceAtributos: { des: { base: 2, racial: 0, bonus: 0 } },
    appliedEffects: [
      {
        name: "Bônus DES",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "2", phase: "initial" }] },
      },
      eligEffect,
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0.75, bonus: [], condi: 0, value: 6.5 },
      furt: { label: "Furtividade", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 6 },
    },
    sourcePericias: { acro: { outros: 0.75, treinado: false }, furt: { outros: 0, treinado: false } },
  });
  const cache = {};
  const acroPhase = buildSkillBreakdown(actorPhaseElig, "acro", { localize: identityLocalize, _renderCache: cache });
  buildSkillBreakdown(actorPhaseElig, "furt", { localize: identityLocalize, _renderCache: cache });
  assert.strictEqual(acroPhase.state, "buffed");
  assert.strictEqual(acroPhase.groups.find((g) => g.id === "unattributed"), undefined);
  assert.strictEqual(suppressedReads, 1);
});

test("Skill: R3 parity (initial probeRollData for outros, permanent final multiply erasing temp, cross-ability upstream temp, training no-op & removal, zero-valued resistencia displacement, explicit effects cache)", () => {
  // 1. Initial-phase .outros += @for reads probeRollData (base+racial = -1), NOT post-bonus (+2)
  const actorInitFormula = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { for: { base: -1, racial: 0, bonus: 3, value: 2 } },
    sourceAtributos: { for: { base: -1, racial: 0, bonus: 0 } },
    appliedEffects: [
      {
        name: "Força Permanente",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "3", phase: "initial" }] },
      },
      {
        name: "Instinto",
        isTemporary: true,
        system: { changes: [{ key: "system.pericias.luta.outros", type: "add", value: "@for", phase: "initial" }] },
      },
    ],
    pericias: {
      luta: { label: "Luta", atributo: "for", treinado: true, outros: -1, bonus: [], condi: 0, value: 5 },
    },
    sourcePericias: { luta: { outros: 0, treinado: true } },
  });
  const initBd = buildSkillBreakdown(actorInitFormula, "luta", { localize: identityLocalize });
  assert.strictEqual(initBd.state, "debuffed");
  assert.strictEqual(initBd.groups.find((g) => g.id === "unattributed"), undefined);
  assert.ok(initBd.groups.find((g) => g.id === "effects")?.entries.some((e) => e.label === "Instinto" && e.numeric === -1));

  // 2. Permanent final .value multiply 0 erases earlier temporary +2 -> neutral
  const actorMul0 = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      {
        name: "Foco Temp",
        isTemporary: true,
        system: { changes: [{ key: "system.pericias.acro.outros", type: "add", value: "2", phase: "initial" }] },
      },
      {
        name: "Nulificador",
        isTemporary: false,
        system: { changes: [{ key: "system.pericias.acro.value", type: "multiply", value: "0", phase: "final" }] },
      },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 2, bonus: [], condi: 0, value: 0 },
    },
    sourcePericias: { acro: { outros: 0, treinado: false } },
  });
  const mul0Bd = buildSkillBreakdown(actorMul0, "acro", { localize: identityLocalize });
  assert.strictEqual(mul0Bd.state, "neutral");

  // 3. Cross-ability upstream temp DES +2 consumed by permanent FOR bonus -> Luta is buffed
  const actorCrossAtr = makeActor({
    nivel: 4,
    treino: 2,
    atributos: {
      des: { base: 1, racial: 0, bonus: 2, value: 3 },
      for: { base: 2, racial: 0, bonus: 2, value: 4 },
    },
    sourceAtributos: {
      des: { base: 1, racial: 0, bonus: 0 },
      for: { base: 2, racial: 0, bonus: 0 },
    },
    appliedEffects: [
      {
        name: "Agilidade Temp",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "2", phase: "initial", priority: 10 }] },
      },
      {
        name: "Conversão",
        isTemporary: false,
        system: { changes: [{ key: "system.atributos.for.bonus", type: "add", value: "@atributos.des.bonus", phase: "initial", priority: 20 }] },
      },
    ],
    pericias: {
      luta: { label: "Luta", atributo: "for", treinado: true, outros: 0, bonus: [], condi: 0, value: 8 },
    },
    sourcePericias: { luta: { outros: 0, treinado: true } },
  });
  const crossBd = buildSkillBreakdown(actorCrossAtr, "luta", { localize: identityLocalize });
  assert.strictEqual(crossBd.state, "buffed");

  // 4. Training: permanent grant + redundant temp no-op stays neutral; temp removal -> debuffed
  const actorTrainNoop = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      {
        name: "Treino Perm",
        isTemporary: false,
        system: { changes: [{ key: "system.pericias.acro.treinado", type: "override", value: "1", phase: "initial", priority: 10 }] },
      },
      {
        name: "Treino Temp Redundante",
        isTemporary: true,
        system: { changes: [{ key: "system.pericias.acro.treinado", type: "override", value: "1", phase: "initial", priority: 20 }] },
      },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: true, outros: 0, bonus: [], condi: 0, value: 6 },
    },
    sourcePericias: { acro: { outros: 0, treinado: false } },
  });
  assert.strictEqual(buildSkillBreakdown(actorTrainNoop, "acro", { localize: identityLocalize }).state, "neutral");

  const actorTrainLost = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      {
        name: "Amnésia",
        isTemporary: true,
        system: { changes: [{ key: "system.pericias.acro.treinado", type: "override", value: "0", phase: "initial" }] },
      },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 4 },
    },
    sourcePericias: { acro: { outros: 0, treinado: true } },
  });
  const lostBd = buildSkillBreakdown(actorTrainLost, "acro", { localize: identityLocalize });
  assert.strictEqual(lostBd.state, "debuffed");
  assert.strictEqual(lostBd.groups.find((g) => g.id === "unattributed"), undefined);

  // 5. Zero-valued temporary resistencia "0" displacing permanent semataque "5" -> debuffed
  const actorZeroRes = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { con: { base: 2, racial: 0, bonus: 0, value: 2 } },
    modificadores: { pericias: { geral: [], resistencia: ["0"], semataque: ["5"], ataque: [], atr: {} } },
    appliedEffects: [
      {
        name: "Selo Zero",
        isTemporary: true,
        system: { changes: [{ key: "system.modificadores.pericias.resistencia", type: "add", value: "0", phase: "initial" }] },
      },
      {
        name: "Sem Ataque Perm",
        isTemporary: false,
        system: { changes: [{ key: "system.modificadores.pericias.semataque", type: "add", value: "5", phase: "initial" }] },
      },
    ],
    pericias: {
      fort: { label: "Fortitude", atributo: "con", treinado: true, outros: 0, bonus: [], condi: 0, value: 6 },
    },
    sourcePericias: { fort: { outros: 0, treinado: true } },
  });
  assert.strictEqual(buildSkillBreakdown(actorZeroRes, "fort", { localize: identityLocalize }).state, "debuffed");

  // 6. Explicit options.effects array is cached in _renderCache (1 isSuppressed read across multiple skills)
  let explicitSuppressedReads = 0;
  const explicitEffects = [
    {
      name: "Shared Effect",
      isTemporary: false,
      get isSuppressed() {
        explicitSuppressedReads++;
        return false;
      },
      system: { changes: [{ key: "system.pericias.fort.outros", type: "add", value: "1", phase: "initial" }] },
    },
  ];
  const actorExplicit = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { con: { base: 2, racial: 0, bonus: 0, value: 2 }, des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    pericias: {
      fort: { label: "Fortitude", atributo: "con", treinado: true, outros: 1, bonus: [], condi: 0, value: 7 },
      refl: { label: "Reflexos", atributo: "des", treinado: true, outros: 0, bonus: [], condi: 0, value: 6 },
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 4 },
    },
    sourcePericias: { fort: { outros: 0, treinado: true }, refl: { outros: 0, treinado: true }, acro: { outros: 0, treinado: false } },
  });
  const sheetCache = {};
  buildSkillBreakdown(actorExplicit, "fort", { localize: identityLocalize, effects: explicitEffects, _renderCache: sheetCache });
  buildSkillBreakdown(actorExplicit, "refl", { localize: identityLocalize, effects: explicitEffects, _renderCache: sheetCache });
  buildSkillBreakdown(actorExplicit, "acro", { localize: identityLocalize, effects: explicitEffects, _renderCache: sheetCache });
  assert.strictEqual(explicitSuppressedReads, 1);
});

test("Skill: R4 parity (min:0 final value, PenaltyField subtract, BooleanField XOR/AND, attributes.treino replay, skill.bonus @path, exact counterfactual states)", () => {
  // 1. SkillData.value min:0 clamp on final .value change (zero unattributed) + permanent clamp erasing temp
  const actorMinZero = makeActor({
    nivel: 2,
    treino: 2,
    atributos: { des: { base: 1, racial: 0, bonus: 0, value: 1 } },
    appliedEffects: [
      {
        name: "Exaustão Severa",
        isTemporary: true,
        system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "-5", phase: "final" }] },
      },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 0 },
    },
    sourcePericias: { acro: { outros: 0, treinado: false } },
  });
  const resMinZero = buildSkillBreakdown(actorMinZero, "acro", { localize: identityLocalize });
  assert.strictEqual(resMinZero.state, "debuffed");
  assert.strictEqual(resMinZero.groups.find((g) => g.id === "unattributed"), undefined);

  // 2. PenaltyField subtract (-1 - (-3) = +2 -> clean() calls _cast(-Math.abs) -> -2, debuffed)
  const actorPdaSub = makeActor({
    nivel: 4,
    treino: 2,
    pda: -2,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      {
        name: "Sobrecarga de Armadura",
        isTemporary: true,
        system: {
          changes: [
            { key: "system.attributes.defesa.pda", type: "subtract", value: "3", phase: "initial" },
          ],
        },
      },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, pda: true, outros: 0, bonus: [], condi: 0, value: 2 },
    },
    sourcePericias: { acro: { outros: 0, treinado: false } },
  });
  actorPdaSub._source.system.attributes = { defesa: { pda: -1 } };
  const resPdaSub = buildSkillBreakdown(actorPdaSub, "acro", { localize: identityLocalize });
  assert.strictEqual(resPdaSub.state, "debuffed");
  assert.strictEqual(resPdaSub.groups.find((g) => g.id === "unattributed"), undefined);

  // 3. BooleanField subtract (XOR: true XOR true -> false) and multiply (AND: true && false -> false)
  const actorBoolXor = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { con: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      {
        name: "Amnésia",
        isTemporary: true,
        system: { changes: [{ key: "system.pericias.fort.treinado", type: "subtract", value: "true", phase: "initial" }] },
      },
    ],
    pericias: {
      fort: { label: "Fortitude", atributo: "con", treinado: false, outros: 0, bonus: [], condi: 0, value: 4 },
    },
    sourcePericias: { fort: { outros: 0, treinado: true } },
  });
  const resBoolXor = buildSkillBreakdown(actorBoolXor, "fort", { localize: identityLocalize });
  assert.strictEqual(resBoolXor.state, "debuffed");
  assert.strictEqual(resBoolXor.groups.find((g) => g.id === "unattributed"), undefined);

  // 4. Initial-phase temp attributes.treino (+2 -> buffed & attributed) + final override on attributes.treino ignored
  const actorTreino = makeActor({
    nivel: 4,
    treino: 99,
    atributos: { con: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      {
        name: "Foco Temporário",
        isTemporary: true,
        system: { changes: [{ key: "system.attributes.treino", type: "add", value: "2", phase: "initial" }] },
      },
      {
        name: "Override Tardio",
        isTemporary: false,
        system: { changes: [{ key: "system.attributes.treino", type: "override", value: "99", phase: "final" }] },
      },
    ],
    pericias: {
      fort: { label: "Fortitude", atributo: "con", treinado: true, outros: 0, bonus: [], condi: 0, value: 8 },
    },
    sourcePericias: { fort: { outros: 0, treinado: true } },
  });
  const resTreino = buildSkillBreakdown(actorTreino, "fort", { localize: identityLocalize });
  assert.strictEqual(resTreino.state, "buffed");
  assert.strictEqual(resTreino.groups.find((g) => g.id === "unattributed"), undefined);
  assert.ok(resTreino.groups.find((g) => g.id === "effects")?.entries.some((e) => e.label === "Foco Temporário" && e.numeric === 2));

  // 5. skill.bonus[] with initial @for substitution + final subtract does not lose attribution
  const actorBonusAt = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { for: { base: 3, racial: 0, bonus: 0, value: 3 }, des: { base: 1, racial: 0, bonus: 0, value: 1 } },
    appliedEffects: [
      {
        name: "Força Atlética",
        isTemporary: true,
        system: { changes: [{ key: "system.pericias.acro.bonus", type: "add", value: "@for", phase: "initial" }] },
      },
      {
        name: "Remoção Final",
        isTemporary: false,
        system: { changes: [{ key: "system.pericias.acro.bonus", type: "subtract", value: "3", phase: "final" }] },
      },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 6 },
    },
    sourcePericias: { acro: { outros: 0, treinado: false, bonus: [] } },
  });
  const resBonusAt = buildSkillBreakdown(actorBonusAt, "acro", { localize: identityLocalize });
  assert.strictEqual(resBonusAt.state, "buffed");
  assert.strictEqual(resBonusAt.groups.find((g) => g.id === "unattributed"), undefined);
  assert.ok(resBonusAt.groups.find((g) => g.id === "effects")?.entries.some((e) => e.label === "Força Atlética" && e.numeric === 3));

  // 6a. Counterfactual: temp outros +3 followed by temp outros = 2 -> buffed (not mixed)
  const actorOverrideBuff = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      {
        name: "Bônus +3",
        isTemporary: true,
        system: { changes: [{ key: "system.pericias.acro.outros", type: "add", value: "3", phase: "initial", priority: 20 }] },
      },
      {
        name: "Fixa 2",
        isTemporary: true,
        system: { changes: [{ key: "system.pericias.acro.outros", type: "override", value: "2", phase: "initial", priority: 50 }] },
      },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 2, bonus: [], condi: 0, value: 6 },
    },
    sourcePericias: { acro: { outros: 0, treinado: false } },
  });
  assert.strictEqual(buildSkillBreakdown(actorOverrideBuff, "acro", { localize: identityLocalize }).state, "buffed");

  // 6b. Counterfactual: permanent final multiply ×-1 turns temp +2 into net debuff -> debuffed
  // (using preFinal = -4 -> temp +2 makes -2 -> ×-1 = 2; perm -4 ×-1 = 4 -> 2 < 4 -> debuffed, both >= 0)
  const actorSignFlip = makeActor({
    nivel: 0,
    treino: 0,
    atributos: { des: { base: -4, racial: 0, bonus: 0, value: -4 } },
    appliedEffects: [
      {
        name: "Bônus Invertido",
        isTemporary: true,
        system: { changes: [{ key: "system.pericias.acro.outros", type: "add", value: "2", phase: "initial" }] },
      },
      {
        name: "Espelho Perm",
        isTemporary: false,
        system: { changes: [{ key: "system.pericias.acro.value", type: "multiply", value: "-1", phase: "final" }] },
      },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 2, bonus: [], condi: 0, value: 2 },
    },
    sourcePericias: { acro: { outros: 0, treinado: false } },
  });
  assert.strictEqual(buildSkillBreakdown(actorSignFlip, "acro", { localize: identityLocalize }).state, "debuffed");

  // 6c. Counterfactual: integer +1 crossing -0.5 -> +0.5 (both Math.trunc === 0) -> neutral
  const actorZeroCross = makeActor({
    nivel: 0,
    treino: 0,
    atributos: { des: { base: 0, racial: 0, bonus: 0, value: 0 } },
    appliedEffects: [
      {
        name: "Fração Perm",
        isTemporary: false,
        system: { changes: [{ key: "system.pericias.acro.outros", type: "add", value: "-0.5", phase: "initial" }] },
      },
      {
        name: "Inteiro +1",
        isTemporary: true,
        system: { changes: [{ key: "system.pericias.acro.outros", type: "add", value: "1", phase: "initial" }] },
      },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0.5, bonus: [], condi: 0, value: 0 },
    },
    sourcePericias: { acro: { outros: 0, treinado: false } },
  });
  assert.strictEqual(buildSkillBreakdown(actorZeroCross, "acro", { localize: identityLocalize }).state, "neutral");

  // 6d. Counterfactual: permanent final upgrade 10 erases earlier final temp +2 -> neutral
  const actorFinalUpgrade = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      {
        name: "Bônus Final Temp",
        isTemporary: true,
        system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "2", phase: "final", priority: 20 }] },
      },
      {
        name: "Piso Perm 10",
        isTemporary: false,
        system: { changes: [{ key: "system.pericias.acro.value", type: "upgrade", value: "10", phase: "final", priority: 40 }] },
      },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 10 },
    },
    sourcePericias: { acro: { outros: 0, treinado: false } },
  });
  assert.strictEqual(buildSkillBreakdown(actorFinalUpgrade, "acro", { localize: identityLocalize }).state, "neutral");
});

test("Skill: R5 parity (BooleanField strict string cast, ArrayField native negative ref, final global override, @treino probe isolation, cross-ability formula & pda toggle counterfactuals, redundant opposing groups)", () => {
  // 1. BooleanField._cast: "1" casts to false in Foundry v14 -> removes training -> debuffed, 0 unattributed
  const actorBoolStr = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { con: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      {
        name: "Override String 1",
        isTemporary: true,
        system: { changes: [{ key: "system.pericias.fort.treinado", type: "override", value: "1", phase: "initial" }] },
      },
    ],
    pericias: {
      fort: { label: "Fortitude", atributo: "con", treinado: false, outros: 0, bonus: [], condi: 0, value: 4 },
    },
    sourcePericias: { fort: { outros: 0, treinado: true } },
  });
  const resBoolStr = buildSkillBreakdown(actorBoolStr, "fort", { localize: identityLocalize });
  assert.strictEqual(resBoolStr.state, "debuffed");
  assert.strictEqual(resBoolStr.groups.find((g) => g.id === "unattributed"), undefined);

  // 2. ArrayField native string substitution: @for = -2 resolves to "-2" (not "(-2)") so subtract removes "-2"
  const actorNegSub = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { for: { base: -2, racial: 0, bonus: 0, value: -2 }, des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      {
        name: "Remove Penalidade",
        isTemporary: true,
        system: { changes: [{ key: "system.pericias.acro.bonus", type: "subtract", value: "@for", phase: "initial" }] },
      },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 4 },
    },
    sourcePericias: { acro: { outros: 0, treinado: false, bonus: ["-2"] } },
  });
  const resNegSub = buildSkillBreakdown(actorNegSub, "acro", { localize: identityLocalize });
  assert.strictEqual(resNegSub.state, "buffed");
  assert.strictEqual(resNegSub.groups.find((g) => g.id === "unattributed"), undefined);

  // 3. Final override on global pool semataque does NOT leak into pre-final receipt
  const actorFinalPool = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    modificadores: { pericias: { geral: [], resistencia: [], semataque: ["9"], ataque: [], atr: {} } },
    appliedEffects: [
      {
        name: "Pool Inicial",
        isTemporary: false,
        system: { changes: [{ key: "system.modificadores.pericias.semataque", type: "add", value: "2", phase: "initial" }] },
      },
      {
        name: "Override Final Pool",
        isTemporary: false,
        system: { changes: [{ key: "system.modificadores.pericias.semataque", type: "override", value: "9", phase: "final" }] },
      },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 6 },
    },
    sourcePericias: { acro: { outros: 0, treinado: false } },
  });
  const resFinalPool = buildSkillBreakdown(actorFinalPool, "acro", { localize: identityLocalize });
  assert.strictEqual(resFinalPool.groups.find((g) => g.id === "unattributed"), undefined);
  assert.ok(resFinalPool.groups.find((g) => g.id === "effects")?.entries.some((e) => e.label === "Pool Inicial" && e.numeric === 2));

  // 4. Initial outros += @treino uses level-derived 2 even when a final override sets treino = 99
  const actorTreinoProbe = makeActor({
    nivel: 4,
    treino: 99,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      {
        name: "Bônus por Treino",
        isTemporary: true,
        system: { changes: [{ key: "system.pericias.acro.outros", type: "add", value: "@treino", phase: "initial" }] },
      },
      {
        name: "Treino Final 99",
        isTemporary: false,
        system: { changes: [{ key: "system.attributes.treino", type: "override", value: "99", phase: "final" }] },
      },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 2, bonus: [], condi: 0, value: 6 },
    },
    sourcePericias: { acro: { outros: 0, treinado: false } },
  });
  const resTreinoProbe = buildSkillBreakdown(actorTreinoProbe, "acro", { localize: identityLocalize });
  assert.strictEqual(resTreinoProbe.state, "buffed");
  assert.strictEqual(resTreinoProbe.groups.find((g) => g.id === "unattributed"), undefined);

  // 5. Cross-ability formula counterfactual: permanent resistencia `@car` + temp +2 CAR -> Fortitude (CON) is buffed
  const actorCrossCar = makeActor({
    nivel: 4,
    treino: 2,
    atributos: {
      con: { base: 1, racial: 0, bonus: 0, value: 1 },
      car: { base: 2, racial: 0, bonus: 2, value: 4 },
    },
    modificadores: { pericias: { geral: [], resistencia: ["@car"], semataque: [], ataque: [], atr: {} } },
    appliedEffects: [
      {
        name: "Aura de Carisma",
        isTemporary: false,
        system: { changes: [{ key: "system.modificadores.pericias.resistencia", type: "add", value: "@car", phase: "initial" }] },
      },
      {
        name: "Esplendor da Águia",
        isTemporary: true,
        system: { changes: [{ key: "system.atributos.car.bonus", type: "add", value: "2", phase: "initial" }] },
      },
    ],
    pericias: {
      fort: { label: "Fortitude", atributo: "con", treinado: false, outros: 0, bonus: [], condi: 0, value: 7 },
    },
    sourcePericias: { fort: { outros: 0, treinado: false } },
  });
  assert.strictEqual(buildSkillBreakdown(actorCrossCar, "fort", { localize: identityLocalize }).state, "buffed");

  // 6. Temporary structural .pda toggle (false -> true with armor penalty -2) -> debuffed
  const actorPdaToggle = makeActor({
    nivel: 4,
    treino: 2,
    pda: -2,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    items: [
      { name: "Cota de Malha", type: "equipamento", system: { tipo: "pesada", equipado: true, armadura: { penalidade: -2 } } },
    ],
    appliedEffects: [
      {
        name: "Desajeitado",
        isTemporary: true,
        system: { changes: [{ key: "system.pericias.acro.pda", type: "override", value: "true", phase: "initial" }] },
      },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, pda: true, outros: 0, bonus: [], condi: 0, value: 2 },
    },
    sourcePericias: { acro: { outros: 0, treinado: false, pda: false } },
  });
  assert.strictEqual(buildSkillBreakdown(actorPdaToggle, "acro", { localize: identityLocalize }).state, "debuffed");

  // 7. Opposing redundant groups (2x temp upgrade +2 on outros + 2x temp downgrade -2 on condi) -> mixed
  const actorRedundantMixed = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Up A", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.outros", type: "upgrade", value: "2", phase: "initial" }] } },
      { name: "Up B", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.outros", type: "upgrade", value: "2", phase: "initial" }] } },
      { name: "Down A", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.condi", type: "downgrade", value: "-2", phase: "initial" }] } },
      { name: "Down B", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.condi", type: "downgrade", value: "-2", phase: "initial" }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 2, bonus: [], condi: -2, value: 4 },
    },
    sourcePericias: { acro: { outros: 0, treinado: false, condi: 0 } },
  });
  assert.strictEqual(buildSkillBreakdown(actorRedundantMixed, "acro", { localize: identityLocalize }).state, "mixed");
});

test("Skill: R6 parity (preBonusVal counterfactual, final-only treino isolation, @pericia alias isolation, strict unresolved @ref skip, actor size replay, per-ability redundant groups)", () => {
  // 1. preBonusVal vs preFinalVal in counterfactual: base DES 2, perm DES +3, temp DES +1, global @des (reads pre-bonus 2) -> buffed (not debuffed)
  const actorPreBonus = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { des: { base: 2, racial: 0, bonus: 4, value: 6 } },
    modificadores: { pericias: { geral: ["@des"], resistencia: [], semataque: [], ataque: [], atr: {} } },
    appliedEffects: [
      { name: "DES Perm +3", isTemporary: false, system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "3", phase: "initial" }] } },
      { name: "DES Temp +1", isTemporary: true, system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "1", phase: "initial" }] } },
      { name: "Global DES", isTemporary: false, system: { changes: [{ key: "system.modificadores.pericias.geral", type: "add", value: "@des", phase: "initial" }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 10 },
    },
    sourcePericias: { acro: { outros: 0, treinado: false } },
  });
  assert.strictEqual(buildSkillBreakdown(actorPreBonus, "acro", { localize: identityLocalize }).state, "buffed");

  // 2. Final-only treino = 99 does not leak into buildExcludedRollData when excluding a DES buff
  const actorFinalTreinoDes = makeActor({
    nivel: 4,
    treino: 99,
    atributos: { des: { base: 2, racial: 0, bonus: 1, value: 3 } },
    appliedEffects: [
      { name: "DES Temp +1", isTemporary: true, system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "1", phase: "initial" }] } },
      { name: "Treino Final 99", isTemporary: false, system: { changes: [{ key: "system.attributes.treino", type: "override", value: "99", phase: "final" }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: ["@treino"], condi: 0, value: 7 },
    },
    sourcePericias: { acro: { outros: 0, treinado: false, bonus: ["@treino"] } },
  });
  assert.strictEqual(buildSkillBreakdown(actorFinalTreinoDes, "acro", { localize: identityLocalize }).state, "buffed");

  // 3. Final global pool override does not leak via @pericia rollData alias
  const actorPericiaAlias = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    modificadores: { pericias: { geral: ["9"], resistencia: [], semataque: [], ataque: [], atr: {} } },
    appliedEffects: [
      { name: "Pool Init +1", isTemporary: false, system: { changes: [{ key: "system.modificadores.pericias.geral", type: "add", value: "1", phase: "initial" }] } },
      { name: "Pool Final 9", isTemporary: false, system: { changes: [{ key: "system.modificadores.pericias.geral", type: "override", value: "9", phase: "final" }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: ["@pericia"], condi: 0, value: 6 },
    },
    sourcePericias: { acro: { outros: 0, treinado: false, bonus: ["@pericia"] } },
  });
  actorPericiaAlias.getRollData = () => ({ meionivel: 2, treino: 2, des: 2, tamanho: 0, pericia: 9, atributos: { des: { value: 2 } } });
  const resAlias = buildSkillBreakdown(actorPericiaAlias, "acro", { localize: identityLocalize });
  assert.strictEqual(resAlias.groups.find((g) => g.id === "unattributed"), undefined);

  // 4. Unresolved @noSuchField in .treinado is skipped (keeps trained) + strict resolved match on ArrayField subtract
  const actorUnresolvedBool = makeActor({
    nivel: 4,
    treino: 2,
    atributos: { con: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Bad Ref", isTemporary: true, system: { changes: [{ key: "system.pericias.fort.treinado", type: "override", value: "@noSuchField", phase: "initial" }] } },
    ],
    pericias: {
      fort: { label: "Fortitude", atributo: "con", treinado: true, outros: 0, bonus: [], condi: 0, value: 6 },
    },
    sourcePericias: { fort: { outros: 0, treinado: true } },
  });
  const resUnresolved = buildSkillBreakdown(actorUnresolvedBool, "fort", { localize: identityLocalize });
  assert.strictEqual(resUnresolved.state, "neutral");
  assert.strictEqual(resUnresolved.groups.find((g) => g.id === "unattributed"), undefined);

  // 5. Actor size (system.tracos.tamanho): initial temp med -> peq buffs Furtividade (+2); final med -> peq does not leak
  const actorSizeInit = makeActor({
    nivel: 4,
    treino: 2,
    tamanho: "peq",
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Encolher", isTemporary: true, system: { changes: [{ key: "system.tracos.tamanho", type: "override", value: "peq", phase: "initial" }] } },
    ],
    pericias: {
      furt: { label: "Furtividade", atributo: "des", treinado: false, size: true, outros: 0, bonus: [], condi: 0, value: 6 },
    },
    sourcePericias: { furt: { outros: 0, treinado: false, size: true } },
  });
  actorSizeInit._source.system.tracos = { tamanho: "med" };
  const resSizeInit = buildSkillBreakdown(actorSizeInit, "furt", { localize: identityLocalize });
  assert.strictEqual(resSizeInit.state, "buffed");
  assert.strictEqual(resSizeInit.groups.find((g) => g.id === "unattributed"), undefined);

  const actorSizeFinal = makeActor({
    nivel: 4,
    treino: 2,
    tamanho: "peq",
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Encolher Tardio", isTemporary: true, system: { changes: [{ key: "system.tracos.tamanho", type: "override", value: "peq", phase: "final" }] } },
    ],
    pericias: {
      furt: { label: "Furtividade", atributo: "des", treinado: false, size: true, outros: 0, bonus: [], condi: 0, value: 4 },
    },
    sourcePericias: { furt: { outros: 0, treinado: false, size: true } },
  });
  actorSizeFinal._source.system.tracos = { tamanho: "med" };
  const resSizeFinal = buildSkillBreakdown(actorSizeFinal, "furt", { localize: identityLocalize });
  assert.strictEqual(resSizeFinal.state, "neutral");
  assert.strictEqual(resSizeFinal.groups.find((g) => g.id === "unattributed"), undefined);

  // 6. Per-ability redundant opposing groups: 2x CON +2 upgrade + 2x CAR -2 downgrade feeding @con+@car -> mixed
  const actorPerAbilMixed = makeActor({
    nivel: 4,
    treino: 2,
    atributos: {
      des: { base: 2, racial: 0, bonus: 0, value: 2 },
      con: { base: 0, racial: 0, bonus: 2, value: 2 },
      car: { base: 0, racial: 0, bonus: -2, value: -2 },
    },
    appliedEffects: [
      { name: "CON Up A", isTemporary: true, system: { changes: [{ key: "system.atributos.con.bonus", type: "upgrade", value: "2", phase: "initial" }] } },
      { name: "CON Up B", isTemporary: true, system: { changes: [{ key: "system.atributos.con.bonus", type: "upgrade", value: "2", phase: "initial" }] } },
      { name: "CAR Dn A", isTemporary: true, system: { changes: [{ key: "system.atributos.car.bonus", type: "downgrade", value: "-2", phase: "initial" }] } },
      { name: "CAR Dn B", isTemporary: true, system: { changes: [{ key: "system.atributos.car.bonus", type: "downgrade", value: "-2", phase: "initial" }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: ["@con + @car"], condi: 0, value: 4 },
    },
    sourcePericias: { acro: { outros: 0, treinado: false, bonus: ["@con + @car"] } },
  });
  assert.strictEqual(buildSkillBreakdown(actorPerAbilMixed, "acro", { localize: identityLocalize }).state, "mixed");
});

test("Skill: R7 parity (@pericia counterfactual alias, @tamanho initial isolation, final structural isolation, additive wildcard condi)", () => {
  // 1. Temp +2 in geral pool + permanent final .value -= @pericia cancel out -> neutral
  const actorPericiaCancel = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    modificadores: { pericias: { geral: ["2"], resistencia: [], semataque: [], ataque: [], atr: {} } },
    appliedEffects: [
      { name: "Inspiração", isTemporary: true, system: { changes: [{ key: "system.modificadores.pericias.geral", type: "add", value: "2", phase: "initial" }] } },
      { name: "Contrapeso", isTemporary: false, system: { changes: [{ key: "system.pericias.acro.value", type: "subtract", value: "@pericia", phase: "final" }] } },
    ],
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 4 } },
    sourcePericias: { acro: { outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2, pericia: 2 },
  });
  const resCancel = buildSkillBreakdown(actorPericiaCancel, "acro", { localize: identityLocalize });
  assert.strictEqual(resCancel.state, "neutral");

  // 2. Actor size 'med' (0) + temp initial outros += @tamanho + permanent final tracos.tamanho='peq' (+2)
  //    In T20, initial outros evaluates @tamanho as 0 (not +2), so no phantom unattributed and state='neutral'
  const actorSizeLeak = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    tracos: { tamanho: "peq" },
    appliedEffects: [
      { name: "Bônus Tamanho", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.outros", type: "add", value: "@tamanho", phase: "initial" }] } },
      { name: "Encolher Final", isTemporary: false, system: { changes: [{ key: "system.tracos.tamanho", type: "override", value: "peq", phase: "final" }] } },
    ],
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 4 } },
    sourcePericias: { acro: { outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2, tamanho: 2 },
  });
  actorSizeLeak._source.system.tracos = { tamanho: "med" };
  const allEntries = (b) => b.groups.flatMap((g) => g.entries);

  const resSizeLeak = buildSkillBreakdown(actorSizeLeak, "acro", { localize: identityLocalize });
  assert.strictEqual(resSizeLeak.state, "neutral");
  assert.ok(!allEntries(resSizeLeak).some((r) => r.label === "PARAGON.Breakdown.Unattributed"));

  // 3a. Final-phase .atributo override (des -> for) does not affect prepareSkill -> receipt keeps DES and zero unattributed
  const actorFinalAttr = makeActor({
    nivel: 4,
    atributos: {
      for: { base: 5, racial: 0, bonus: 0, value: 5 },
      des: { base: 2, racial: 0, bonus: 0, value: 2 },
    },
    appliedEffects: [
      { name: "Troca Final", isTemporary: false, system: { changes: [{ key: "system.pericias.acro.atributo", type: "override", value: "for", phase: "final" }] } },
    ],
    pericias: { acro: { label: "Acrobacia", atributo: "for", treinado: false, outros: 0, bonus: [], condi: 0, value: 4 } },
    sourcePericias: { acro: { atributo: "des", outros: 0, treinado: false, bonus: [] } },
  });
  const resFinalAttr = buildSkillBreakdown(actorFinalAttr, "acro", { localize: identityLocalize });
  assert.ok(!allEntries(resFinalAttr).some((r) => r.label === "PARAGON.Breakdown.Unattributed"));
  assert.ok(allEntries(resFinalAttr).some((r) => r.label.includes("DES")));

  // 3b. Final-phase tracos.tamanho override on Furtividade + temp initial outros +1 stays buffed (not suppressed to neutral)
  const actorFinalSizeBuff = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    tracos: { tamanho: "peq" },
    appliedEffects: [
      { name: "Encolher Final", isTemporary: false, system: { changes: [{ key: "system.tracos.tamanho", type: "override", value: "peq", phase: "final" }] } },
      { name: "Passo Leve", isTemporary: true, system: { changes: [{ key: "system.pericias.furt.outros", type: "add", value: "1", phase: "initial" }] } },
    ],
    pericias: { furt: { label: "Furtividade", atributo: "des", treinado: false, size: true, outros: 1, bonus: [], condi: 0, value: 5 } },
    sourcePericias: { furt: { atributo: "des", size: true, outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2, tamanho: 2 },
  });
  actorFinalSizeBuff._source.system.tracos = { tamanho: "med" };
  const resFinalSizeBuff = buildSkillBreakdown(actorFinalSizeBuff, "furt", { localize: identityLocalize });
  assert.strictEqual(resFinalSizeBuff.state, "buffed");
  assert.ok(!allEntries(resFinalSizeBuff).some((r) => r.label === "PARAGON.Breakdown.Unattributed"));
});

test("Skill: R8 parity (shared wildcard condi cache immutability, @pericia/@resistencia in skill.bonus, @tamanho with ability exclusion & non-size formula)", () => {
  const allEntries = (b) => b.groups.flatMap((g) => g.entries);

  // 1. Shared wildcard condi cache must NOT be mutated by another skill's final .value override (both build orders)
  const makeSharedActor = () => makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 }, con: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Abalado", isTemporary: true, isCondition: true, system: { changes: [{ key: "system.pericias.*.condi", type: "add", value: "-2", phase: "initial" }] } },
      { name: "Fixo", isTemporary: false, system: { changes: [{ key: "system.pericias.fort.value", type: "override", value: "20", phase: "final" }] } },
    ],
    pericias: {
      fort: { label: "Fortitude", atributo: "con", treinado: false, outros: 0, bonus: [], condi: -2, value: 20 },
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: -2, value: 2 },
    },
    sourcePericias: {
      fort: { atributo: "con", outros: 0, treinado: false, bonus: [], condi: 0 },
      acro: { atributo: "des", outros: 0, treinado: false, bonus: [], condi: 0 },
    },
  });

  // Order A: fort first, then acro
  const cacheA = {};
  const actorA = makeSharedActor();
  buildSkillBreakdown(actorA, "fort", { localize: identityLocalize, _renderCache: cacheA });
  const acroA = buildSkillBreakdown(actorA, "acro", { localize: identityLocalize, _renderCache: cacheA });
  assert.strictEqual(acroA.state, "debuffed");
  assert.ok(!allEntries(acroA).some((r) => r.label === "PARAGON.Breakdown.Unattributed"));
  assert.ok(!allEntries(acroA).some((r) => r.label === "Abalado" && r.superseded));

  // Order B: acro first, then fort -> acro cached result remains unmutated
  const cacheB = {};
  const actorB = makeSharedActor();
  const acroB = buildSkillBreakdown(actorB, "acro", { localize: identityLocalize, _renderCache: cacheB });
  buildSkillBreakdown(actorB, "fort", { localize: identityLocalize, _renderCache: cacheB });
  assert.ok(!allEntries(acroB).some((r) => r.label === "Abalado" && r.superseded));
  assert.strictEqual(allEntries(acroB).find((r) => r.label === "Abalado")?.numeric, -2);

  // 2a. Temp geral +2 canceled by skill.bonus[] '-1 * @pericia' -> neutral
  const actorBonusCancel = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    modificadores: { pericias: { geral: ["2"], resistencia: [], semataque: [], ataque: [], atr: {} } },
    appliedEffects: [
      { name: "Inspiração", isTemporary: true, system: { changes: [{ key: "system.modificadores.pericias.geral", type: "add", value: "2", phase: "initial" }] } },
    ],
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: ["-1 * @pericia"], condi: 0, value: 4 } },
    sourcePericias: { acro: { atributo: "des", outros: 0, treinado: false, bonus: ["-1 * @pericia"] } },
    rollData: { meionivel: 2, des: 2, pericia: 2 },
  });
  assert.strictEqual(buildSkillBreakdown(actorBonusCancel, "acro", { localize: identityLocalize }).state, "neutral");

  // 2b. Temp resistencia +2 consumed by non-save acro via final '+@resistencia' -> buffed
  const actorCrossPool = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    modificadores: { pericias: { geral: [], resistencia: ["2"], semataque: [], ataque: [], atr: {} } },
    appliedEffects: [
      { name: "Manto", isTemporary: true, system: { changes: [{ key: "system.modificadores.pericias.resistencia", type: "add", value: "2", phase: "initial" }] } },
      { name: "Eco", isTemporary: false, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "@resistencia", phase: "final" }] } },
    ],
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 6 } },
    sourcePericias: { acro: { atributo: "des", outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2, resistencia: 2 },
  });
  assert.strictEqual(buildSkillBreakdown(actorCrossPool, "acro", { localize: identityLocalize }).state, "buffed");

  // 3a. Temp DES +1 with final-only size override on Furtividade -> buffed (not flipped to debuffed when excluding DES)
  const actorDesWithFinalSize = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 1, value: 3 } },
    tracos: { tamanho: "peq" },
    appliedEffects: [
      { name: "Agilidade", isTemporary: true, system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "1", phase: "initial" }] } },
      { name: "Encolher Final", isTemporary: false, system: { changes: [{ key: "system.tracos.tamanho", type: "override", value: "peq", phase: "final" }] } },
    ],
    pericias: { furt: { label: "Furtividade", atributo: "des", treinado: false, size: true, outros: 0, bonus: [], condi: 0, value: 5 } },
    sourcePericias: { furt: { atributo: "des", size: true, outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 3, tamanho: 2 },
  });
  actorDesWithFinalSize._source.system.tracos = { tamanho: "med" };
  assert.strictEqual(buildSkillBreakdown(actorDesWithFinalSize, "furt", { localize: identityLocalize }).state, "buffed");

  // 3b. Non-size skill with '@tamanho' bonus + temporary size override to 'peq' (+2) -> buffed
  const actorTamanhoFormula = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    tracos: { tamanho: "peq" },
    appliedEffects: [
      { name: "Reduzir", isTemporary: true, system: { changes: [{ key: "system.tracos.tamanho", type: "override", value: "peq", phase: "initial" }] } },
    ],
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, size: false, outros: 0, bonus: ["@tamanho"], condi: 0, value: 6 } },
    sourcePericias: { acro: { atributo: "des", size: false, outros: 0, treinado: false, bonus: ["@tamanho"] } },
    rollData: { meionivel: 2, des: 2, tamanho: 2 },
  });
  actorTamanhoFormula._source.system.tracos = { tamanho: "med" };
  assert.strictEqual(buildSkillBreakdown(actorTamanhoFormula, "acro", { localize: identityLocalize }).state, "buffed");
});

test("Skill: R9 parity (atr.* alias isolation & counterfactual, pool-only @tamanho tracking, deterministic temp .atributo swap)", () => {
  const allEntries = (b) => b.groups.flatMap((g) => g.entries);

  // 1a. Temp geral +2 canceled by atr.des = '-1 * @pericia' -> neutral
  const actorAtrAliasCancel = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    modificadores: { pericias: { geral: ["2"], resistencia: [], semataque: [], ataque: [], atr: { des: ["-1 * @pericia"] } } },
    appliedEffects: [
      { name: "Inspiração", isTemporary: true, system: { changes: [{ key: "system.modificadores.pericias.geral", type: "add", value: "2", phase: "initial" }] } },
    ],
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 4 } },
    sourcePericias: { acro: { atributo: "des", outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2, pericia: 2 },
  });
  assert.strictEqual(buildSkillBreakdown(actorAtrAliasCancel, "acro", { localize: identityLocalize }).state, "neutral");

  // 1b. Final-phase geral override must NOT leak into atr.des = '@pericia' -> zero unattributed
  const actorFinalGeralAtr = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    modificadores: { pericias: { geral: ["5"], resistencia: [], semataque: [], ataque: [], atr: { des: ["@pericia"] } } },
    appliedEffects: [
      { name: "Final Geral", isTemporary: false, system: { changes: [{ key: "system.modificadores.pericias.geral", type: "override", value: "5", phase: "final" }] } },
    ],
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 4 } },
    sourcePericias: { acro: { atributo: "des", outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2, pericia: 5 },
  });
  actorFinalGeralAtr._source.system.modificadores = { pericias: { geral: [], resistencia: [], semataque: [], ataque: [], atr: { des: ["@pericia"] } } };
  const resFinalGeralAtr = buildSkillBreakdown(actorFinalGeralAtr, "acro", { localize: identityLocalize });
  assert.ok(!allEntries(resFinalGeralAtr).some((r) => r.label === "PARAGON.Breakdown.Unattributed"));

  // 2. Pool-only '@tamanho' in geral + temporary size change med -> peq (+2) on non-size skill -> buffed
  const actorPoolTamanho = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    tracos: { tamanho: "peq" },
    modificadores: { pericias: { geral: ["@tamanho"], resistencia: [], semataque: [], ataque: [], atr: {} } },
    appliedEffects: [
      { name: "Reduzir", isTemporary: true, system: { changes: [{ key: "system.tracos.tamanho", type: "override", value: "peq", phase: "initial" }] } },
    ],
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, size: false, outros: 0, bonus: [], condi: 0, value: 6 } },
    sourcePericias: { acro: { atributo: "des", size: false, outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2, tamanho: 2 },
  });
  actorPoolTamanho._source.system.tracos = { tamanho: "med" };
  actorPoolTamanho._source.system.modificadores = { pericias: { geral: ["@tamanho"], resistencia: [], semataque: [], ataque: [], atr: {} } };
  assert.strictEqual(buildSkillBreakdown(actorPoolTamanho, "acro", { localize: identityLocalize }).state, "buffed");

  // 3. Deterministic temporary .atributo swap (DES +2 -> FOR +4) -> buffed (not suppressed to neutral)
  const actorTempAttrSwap = makeActor({
    nivel: 4,
    atributos: {
      for: { base: 4, racial: 0, bonus: 0, value: 4 },
      des: { base: 2, racial: 0, bonus: 0, value: 2 },
    },
    appliedEffects: [
      { name: "Força Bruta", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.atributo", type: "override", value: "for", phase: "initial" }] } },
    ],
    pericias: { acro: { label: "Acrobacia", atributo: "for", treinado: false, outros: 0, bonus: [], condi: 0, value: 6 } },
    sourcePericias: { acro: { atributo: "des", outros: 0, treinado: false, bonus: [] } },
  });
  const resSwap = buildSkillBreakdown(actorTempAttrSwap, "acro", { localize: identityLocalize });
  assert.strictEqual(resSwap.state, "buffed");
  assert.ok(!allEntries(resSwap).some((r) => r.label === "PARAGON.Breakdown.Unattributed"));
});

test("Skill: R10 parity — swapped ability uncertainty, sequential aliases, transitive/braced @tamanho, @-referenced .atributo", () => {
  const allEntries = (res) => res.groups.flatMap((g) => g.entries);

  // 1. Temporary .atributo swap away from an ability carrying a non-deterministic dice AE -> neutral (uncertain)
  const actorUncertainOrigin = makeActor({
    nivel: 4,
    atributos: {
      for: { base: 2, racial: 0, bonus: 0, value: 4 },
      sab: { base: 5, racial: 0, bonus: 0, value: 5 },
    },
    appliedEffects: [
      { name: "Força Caótica", isTemporary: false, system: { changes: [{ key: "system.atributos.for.value", type: "add", value: "1d4", phase: "initial" }] } },
      { name: "Foco Temporário", isTemporary: true, system: { changes: [{ key: "system.pericias.atle.atributo", type: "override", value: "sab", phase: "initial" }] } },
    ],
    pericias: { atle: { label: "Atletismo", atributo: "sab", treinado: false, outros: 0, bonus: [], condi: 0, value: 7 } },
    sourcePericias: { atle: { atributo: "for", outros: 0, treinado: false, bonus: [] } },
  });
  assert.strictEqual(buildSkillBreakdown(actorUncertainOrigin, "atle", { localize: identityLocalize }).state, "neutral");

  // 2. Sequential global aliases: geral = @des (with DES bonus), atr.des = @pericia -> no unexplained delta
  const actorSeqAlias = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 2, value: 4 } },
    appliedEffects: [
      { name: "Bônus DES", isTemporary: false, system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "2", phase: "initial" }] } },
    ],
    modificadores: { pericias: { geral: ["@des"], resistencia: [], semataque: [], ataque: [], atr: { des: ["@pericia"] } } },
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 10 } },
    sourcePericias: { acro: { atributo: "des", outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 4, pericia: 4 },
  });
  actorSeqAlias._source.system.modificadores = { pericias: { geral: ["@des"], resistencia: [], semataque: [], ataque: [], atr: { des: ["@pericia"] } } };
  const resSeq = buildSkillBreakdown(actorSeqAlias, "acro", { localize: identityLocalize });
  assert.ok(!allEntries(resSeq).some((r) => r.label === "PARAGON.Breakdown.Unattributed"));

  // 2b. semataque = -1 * @pericia exactly cancels a temporary geral bonus -> neutral
  const actorCancelAlias = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Buff Geral Temp", isTemporary: true, system: { changes: [{ key: "system.modificadores.pericias.geral", type: "add", value: "2", phase: "initial" }] } },
    ],
    modificadores: { pericias: { geral: ["2"], resistencia: [], semataque: ["-1 * @pericia"], ataque: [], atr: {} } },
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 4 } },
    sourcePericias: { acro: { atributo: "des", outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2, pericia: 2, semataque: -2 },
  });
  actorCancelAlias._source.system.modificadores = { pericias: { geral: [], resistencia: [], semataque: ["-1 * @pericia"], ataque: [], atr: {} } };
  assert.strictEqual(buildSkillBreakdown(actorCancelAlias, "acro", { localize: identityLocalize }).state, "neutral");

  // 3. Indirect @tamanho via non-routed ataque pool (atr.des = @ataque, ataque = @tamanho) AND braced @{tamanho}
  const actorIndirectSize = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    tracos: { tamanho: "peq" },
    appliedEffects: [
      { name: "Encolher", isTemporary: true, system: { changes: [{ key: "system.tracos.tamanho", type: "override", value: "peq", phase: "initial" }] } },
    ],
    modificadores: { pericias: { geral: [], resistencia: [], semataque: [], ataque: ["@tamanho"], atr: { des: ["@ataque"] } } },
    pericias: { acro: { label: "Acrobacia", atributo: "des", size: false, treinado: false, outros: 0, bonus: [], condi: 0, value: 6 } },
    sourcePericias: { acro: { atributo: "des", size: false, outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2, tamanho: 2, ataque: 2 },
  });
  actorIndirectSize._source.system.tracos = { tamanho: "med" };
  actorIndirectSize._source.system.modificadores = { pericias: { geral: [], resistencia: [], semataque: [], ataque: ["@tamanho"], atr: { des: ["@ataque"] } } };
  assert.strictEqual(buildSkillBreakdown(actorIndirectSize, "acro", { localize: identityLocalize }).state, "buffed");

  const actorBracedSize = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    tracos: { tamanho: "peq" },
    appliedEffects: [
      { name: "Encolher", isTemporary: true, system: { changes: [{ key: "system.tracos.tamanho", type: "override", value: "peq", phase: "initial" }] } },
    ],
    modificadores: { pericias: { geral: [], resistencia: [], semataque: [], ataque: [], atr: { des: ["@{tamanho}"] } } },
    pericias: { acro: { label: "Acrobacia", atributo: "des", size: false, treinado: false, outros: 0, bonus: [], condi: 0, value: 6 } },
    sourcePericias: { acro: { atributo: "des", size: false, outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2, tamanho: 2 },
  });
  actorBracedSize._source.system.tracos = { tamanho: "med" };
  actorBracedSize._source.system.modificadores = { pericias: { geral: [], resistencia: [], semataque: [], ataque: [], atr: { des: ["@{tamanho}"] } } };
  assert.strictEqual(buildSkillBreakdown(actorBracedSize, "acro", { localize: identityLocalize }).state, "buffed");

  // 4. @-referenced .atributo override (@pericias.fort.atributo -> "con") exposes temporary atr.con pool
  const actorRefAttr = makeActor({
    nivel: 4,
    atributos: {
      for: { base: 3, racial: 0, bonus: 0, value: 3 },
      des: { base: 1, racial: 0, bonus: 0, value: 1 },
      con: { base: 1, racial: 0, bonus: 0, value: 1 },
    },
    appliedEffects: [
      { name: "Vigor Perm", isTemporary: false, system: { changes: [{ key: "system.pericias.acro.atributo", type: "override", value: "@pericias.fort.atributo", phase: "initial", priority: 10 }] } },
      { name: "Força Temp", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.atributo", type: "override", value: "for", phase: "initial", priority: 50 }] } },
      { name: "Bônus CON Temp", isTemporary: true, system: { changes: [{ key: "system.modificadores.pericias.atr.con", type: "add", value: "2", phase: "initial" }] } },
    ],
    modificadores: { pericias: { geral: [], resistencia: [], semataque: [], ataque: [], atr: { con: ["2"] } } },
    pericias: {
      fort: { label: "Fortitude", atributo: "con", treinado: false, outros: 0, bonus: [], condi: 0, value: 5 },
      acro: { label: "Acrobacia", atributo: "for", treinado: false, outros: 0, bonus: [], condi: 0, value: 5 },
    },
    sourcePericias: {
      fort: { atributo: "con", outros: 0, treinado: false, bonus: [] },
      acro: { atributo: "des", outros: 0, treinado: false, bonus: [] },
    },
    rollData: { meionivel: 2, for: 3, des: 1, con: 1, pericias: { fort: { atributo: "con" } } },
  });
  actorRefAttr._source.system.modificadores = { pericias: { geral: [], resistencia: [], semataque: [], ataque: [], atr: { con: [] } } };
  // Full = 2 (meionivel) + 3 (for) = 5; Perm-only = 2 (meionivel) + 1 (con, no temp atr.con) = 3 -> buffed!
  assert.strictEqual(buildSkillBreakdown(actorRefAttr, "acro", { localize: identityLocalize }).state, "buffed");
});

test("Skill: R11 parity — native T20 pool order (ataque -> resistencia) and @pda alias counterfactual", () => {
  // 1. resistencia = @ataque with temporary +2 ataque effect -> Fortitude goes 3 -> 5 (buffed)
  const actorResAtk = makeActor({
    nivel: 4,
    atributos: { con: { base: 1, racial: 0, bonus: 0, value: 1 } },
    appliedEffects: [
      { name: "Ataque Temp", isTemporary: true, system: { changes: [{ key: "system.modificadores.pericias.ataque", type: "add", value: "2", phase: "initial" }] } },
    ],
    modificadores: { pericias: { geral: [], resistencia: ["@ataque"], semataque: [], ataque: ["2"], atr: {} } },
    pericias: { fort: { label: "Fortitude", atributo: "con", treinado: false, outros: 0, bonus: [], condi: 0, value: 5 } },
    sourcePericias: { fort: { atributo: "con", outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, con: 1, ataque: 2, resistencia: 2 },
  });
  actorResAtk._source.system.modificadores = { pericias: { geral: [], resistencia: ["@ataque"], semataque: [], ataque: [], atr: {} } };
  assert.strictEqual(buildSkillBreakdown(actorResAtk, "fort", { localize: identityLocalize }).state, "buffed");

  // 2. Skill with pda: true and bonus: ["-1 * @pda"] stays at 4 with or without temp -2 PDA -> neutral
  const actorPdaCancel = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    defesa: { pda: -2 },
    appliedEffects: [
      { name: "Armadura Pesada Temp", isTemporary: true, system: { changes: [{ key: "system.attributes.defesa.pda", type: "add", value: "-2", phase: "initial" }] } },
    ],
    pericias: { acro: { label: "Acrobacia", atributo: "des", pda: true, treinado: false, outros: 0, bonus: ["-1 * @pda"], condi: 0, value: 4 } },
    sourcePericias: { acro: { atributo: "des", pda: true, outros: 0, treinado: false, bonus: ["-1 * @pda"] } },
    rollData: { meionivel: 2, des: 2, pda: -2 },
  });
  actorPdaCancel._source.system.attributes.defesa.pda = 0;
  assert.strictEqual(buildSkillBreakdown(actorPdaCancel, "acro", { localize: identityLocalize }).state, "neutral");
});

test("Skill: R12 parity — pre-equipment @pda in global pools, unpublished alias isolation, O(1) independent pool reuse", () => {
  const allEntries = (res) => res.groups.flatMap((g) => g.entries);

  // 1. Armor -2 + temp PDA -1 with resistencia -> @ataque -> @pda:
  // Global pools read pre-equipment PDA (-1, not -3), so Fortitude = meionivel(2) + con(1) + res(-1) = 2 (debuffed, no unattributed)
  const actorPreEquipPda = makeActor({
    nivel: 4,
    atributos: { con: { base: 1, racial: 0, bonus: 0, value: 1 } },
    defesa: { pda: -3 },
    items: [
      { id: "arm1", name: "Cota de Malha", type: "equipamento", system: { tipo: "pesada", equipado: true, armadura: { value: 6, penalidade: -2 } } },
    ],
    appliedEffects: [
      { name: "Peso Mágico", isTemporary: true, system: { changes: [{ key: "system.attributes.defesa.pda", type: "add", value: "-1", phase: "initial" }] } },
    ],
    modificadores: { pericias: { geral: [], resistencia: ["@ataque"], semataque: [], ataque: ["@pda"], atr: {} } },
    pericias: { fort: { label: "Fortitude", atributo: "con", treinado: false, outros: 0, bonus: [], condi: 0, value: 2 } },
    sourcePericias: { fort: { atributo: "con", outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, con: 1, pda: -3, ataque: -1, resistencia: -1 },
  });
  actorPreEquipPda._source.system.attributes.defesa.pda = 0;
  actorPreEquipPda._source.system.modificadores = { pericias: { geral: [], resistencia: ["@ataque"], semataque: [], ataque: ["@pda"], atr: {} } };
  const resPdaPool = buildSkillBreakdown(actorPreEquipPda, "fort", { localize: identityLocalize });
  assert.strictEqual(resPdaPool.state, "debuffed");
  assert.ok(!allEntries(resPdaPool).some((r) => r.label === "PARAGON.Breakdown.Unattributed"));

  // 2. Earlier pool (geral = @ataque) must NOT read unpublished later alias (@ataque = +2)
  const actorUnpublished = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    modificadores: { pericias: { geral: ["@ataque"], resistencia: [], semataque: [], ataque: ["2"], atr: {} } },
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 4 } },
    sourcePericias: { acro: { atributo: "des", outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2, pericia: 0, ataque: 2 },
  });
  actorUnpublished._source.system.modificadores = { pericias: { geral: ["@ataque"], resistencia: [], semataque: [], ataque: ["2"], atr: {} } };
  const resUnpub = buildSkillBreakdown(actorUnpublished, "acro", { localize: identityLocalize });
  assert.ok(!allEntries(resUnpub).some((r) => r.label === "PARAGON.Breakdown.Unattributed"));
});

test("Skill: R13 parity — unpublished alias defaults to 0 in arithmetic, final-phase alias snapshot, nested @attributes.defesa.pda", () => {
  const allEntries = (res) => res.groups.flatMap((g) => g.entries);

  // 1. geral = ["@ataque + 2"] resolves unpublished @ataque as 0 -> contributes +2 (deterministic, no unattributed)
  const actorUnpubArith = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    modificadores: { pericias: { geral: ["@ataque + 2"], resistencia: [], semataque: [], ataque: ["5"], atr: {} } },
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 6 } },
    sourcePericias: { acro: { atributo: "des", outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2, pericia: 2, ataque: 5 },
  });
  actorUnpubArith._source.system.modificadores = { pericias: { geral: ["@ataque + 2"], resistencia: [], semataque: [], ataque: ["5"], atr: {} } };
  const resArith = buildSkillBreakdown(actorUnpubArith, "acro", { localize: identityLocalize });
  assert.ok(!allEntries(resArith).some((r) => r.label === "PARAGON.Breakdown.Unattributed"));

  // 2. Final .value -= @pericia with armor PDA -2 and geral = ["@pda"]:
  // During prepareSkill, geral = 0 (pre-equip PDA); during final AEs, getRollData() sees post-equip PDA (-2) so @pericia = -2 -> -= -2 adds +2 -> buffed!
  const actorFinalAlias = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    defesa: { pda: -2 },
    items: [
      { id: "arm1", name: "Cota de Malha", type: "equipamento", system: { tipo: "pesada", equipado: true, armadura: { value: 6, penalidade: -2 } } },
    ],
    appliedEffects: [
      { name: "Compensar PDA", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.value", type: "subtract", value: "@pericia", phase: "final" }] } },
    ],
    modificadores: { pericias: { geral: ["@pda"], resistencia: [], semataque: [], ataque: [], atr: {} } },
    pericias: { acro: { label: "Acrobacia", atributo: "des", pda: false, treinado: false, outros: 0, bonus: [], condi: 0, value: 6 } },
    sourcePericias: { acro: { atributo: "des", pda: false, outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2, pda: -2, pericia: -2 },
  });
  actorFinalAlias._source.system.attributes.defesa.pda = 0;
  actorFinalAlias._source.system.modificadores = { pericias: { geral: ["@pda"], resistencia: [], semataque: [], ataque: [], atr: {} } };
  const resFinalAlias = buildSkillBreakdown(actorFinalAlias, "acro", { localize: identityLocalize });
  assert.strictEqual(resFinalAlias.state, "buffed");
  assert.ok(!allEntries(resFinalAlias).some((r) => r.label === "PARAGON.Breakdown.Unattributed"));

  // 3. Nested @attributes.defesa.pda in global pool reads pre-equipment PDA (0, not -2)
  const actorNestedPda = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    defesa: { pda: -2 },
    items: [
      { id: "arm1", name: "Cota de Malha", type: "equipamento", system: { tipo: "pesada", equipado: true, armadura: { value: 6, penalidade: -2 } } },
    ],
    modificadores: { pericias: { geral: ["@attributes.defesa.pda"], resistencia: [], semataque: [], ataque: [], atr: {} } },
    pericias: { acro: { label: "Acrobacia", atributo: "des", pda: false, treinado: false, outros: 0, bonus: [], condi: 0, value: 4 } },
    sourcePericias: { acro: { atributo: "des", pda: false, outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2, pda: -2, attributes: { defesa: { pda: -2 } } },
  });
  actorNestedPda._source.system.attributes.defesa.pda = 0;
  actorNestedPda._source.system.modificadores = { pericias: { geral: ["@attributes.defesa.pda"], resistencia: [], semataque: [], ataque: [], atr: {} } };
  const resNested = buildSkillBreakdown(actorNestedPda, "acro", { localize: identityLocalize });
  assert.ok(!allEntries(resNested).some((r) => r.label === "PARAGON.Breakdown.Unattributed"));
});

test("Skill: R14 parity — self-referential final @pericias.<key>.value and pre-bonus @atributoChave during prepareSkill", () => {
  const allEntries = (res) => res.groups.flatMap((g) => g.entries);

  // 1. Final += @pericias.acro.value reads prepared value (4), NOT post-effect live value (8)
  const actorSelfRefFinal = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Dobrar Acrobacia", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "@pericias.acro.value", phase: "final" }] } },
    ],
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 8 } },
    sourcePericias: { acro: { atributo: "des", outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2, pericias: { acro: { value: 8 } } },
  });
  const resSelfRef = buildSkillBreakdown(actorSelfRefFinal, "acro", { localize: identityLocalize });
  assert.strictEqual(resSelfRef.state, "buffed");
  assert.ok(!allEntries(resSelfRef).some((r) => r.label === "PARAGON.Breakdown.Unattributed"));
  const dblRow = allEntries(resSelfRef).find((r) => r.label === "Dobrar Acrobacia");
  assert.strictEqual(dblRow?.numeric, 4);

  // 2. @atributoChave in skill.bonus[] uses pre-bonus value (2), NOT post-bonus (3)
  const actorCastKey = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 1, value: 3 } },
    appliedEffects: [
      { name: "Bônus DES", isTemporary: false, system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "1", phase: "initial" }] } },
    ],
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: ["@atributoChave"], condi: 0, value: 7 } },
    sourcePericias: { acro: { atributo: "des", outros: 0, treinado: false, bonus: ["@atributoChave"] } },
    rollData: { meionivel: 2, des: 3, atributoChave: 3 },
  });
  actorCastKey.system.attributes.conjuracao = "des";
  actorCastKey._source.system.attributes.conjuracao = "des";
  const resCastKey = buildSkillBreakdown(actorCastKey, "acro", { localize: identityLocalize });
  assert.ok(!allEntries(resCastKey).some((r) => r.label === "PARAGON.Breakdown.Unattributed"));
});

test("Skill: R15 parity — stacked final self-ref, final .condi uses finalPhaseRollData, missing Roll refs default to 0", () => {
  const allEntries = (res) => res.groups.flatMap((g) => g.entries);

  // 1. Stacked final effects: +1 (priority 10) then +@pericias.acro.value (priority 20) -> 4 -> 5 -> 10 (+5 from second)
  const actorStackedFinal = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Passo 1", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "1", phase: "final", priority: 10 }] } },
      { name: "Passo 2", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "@pericias.acro.value", phase: "final", priority: 20 }] } },
    ],
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 10 } },
    sourcePericias: { acro: { atributo: "des", outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2, pericias: { acro: { value: 10 } } },
  });
  const resStacked = buildSkillBreakdown(actorStackedFinal, "acro", { localize: identityLocalize });
  assert.strictEqual(resStacked.state, "buffed");
  assert.ok(!allEntries(resStacked).some((r) => r.label === "PARAGON.Breakdown.Unattributed"));
  assert.strictEqual(allEntries(resStacked).find((r) => r.label === "Passo 2")?.numeric, 5);

  // 2. Final .condi += @atributoChave (casting DES 2 pre-bonus, 3 post-bonus) -> residual condi is 0, state neutral
  const actorFinalCondi = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 1, value: 3 } },
    appliedEffects: [
      { name: "Bônus DES", isTemporary: false, system: { changes: [{ key: "system.atributos.des.bonus", type: "add", value: "1", phase: "initial" }] } },
      { name: "Condi Final", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.condi", type: "add", value: "@atributoChave", phase: "final" }] } },
    ],
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 3, value: 5 } },
    sourcePericias: { acro: { atributo: "des", outros: 0, treinado: false, bonus: [], condi: 0 } },
    rollData: { meionivel: 2, des: 3, atributoChave: 3 },
  });
  actorFinalCondi.system.attributes.conjuracao = "des";
  actorFinalCondi._source.system.attributes.conjuracao = "des";
  const resFinalCondi = buildSkillBreakdown(actorFinalCondi, "acro", { localize: identityLocalize });
  assert.strictEqual(resFinalCondi.state, "neutral");
  assert.ok(!allEntries(resFinalCondi).some((r) => r.label === "PARAGON.Breakdown.Unattributed"));

  // 3. Missing data reference in pool Roll formula (@atributoChave + 2 with no casting ability) -> +2 deterministic
  const actorMissingPoolRef = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    modificadores: { pericias: { geral: ["@atributoChave + 2"], resistencia: [], semataque: [], ataque: [], atr: {} } },
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 6 } },
    sourcePericias: { acro: { atributo: "des", outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2 },
  });
  actorMissingPoolRef._source.system.modificadores = { pericias: { geral: ["@atributoChave + 2"], resistencia: [], semataque: [], ataque: [], atr: {} } };
  const resMissing = buildSkillBreakdown(actorMissingPoolRef, "acro", { localize: identityLocalize });
  assert.ok(!allEntries(resMissing).some((r) => r.label === "PARAGON.Breakdown.Unattributed"));
});

test("Skill: R16 parity — final .condi self-ref, cross-skill final priority, skipped @missing AE, null Roll ref", () => {
  const allEntries = (res) => res.groups.flatMap((g) => g.entries);

  // 1. Initial .condi +1 + final .condi += @pericias.acro.condi -> residual condi is 0, state buffed
  const actorCondiSelf = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Condi Init", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.condi", type: "add", value: "1", phase: "initial" }] } },
      { name: "Condi Final", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.condi", type: "add", value: "@pericias.acro.condi", phase: "final" }] } },
    ],
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 2, value: 5 } },
    sourcePericias: { acro: { atributo: "des", outros: 0, treinado: false, bonus: [], condi: 0 } },
    rollData: { meionivel: 2, des: 2, pericias: { acro: { condi: 2, value: 5 } } },
  });
  const resCondiSelf = buildSkillBreakdown(actorCondiSelf, "acro", { localize: identityLocalize });
  assert.strictEqual(resCondiSelf.state, "buffed");
  assert.ok(!allEntries(resCondiSelf).some((r) => r.label === "PARAGON.Breakdown.TagCondition"));

  // 2. Cross-skill final priority: acro += @pericias.fort.value (p10) before fort += 3 (p20) -> acro gets +4 (not +7)
  const actorCrossSkill = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 }, con: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Acro Lê Fort", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "@pericias.fort.value", phase: "final", priority: 10 }] } },
      { name: "Fort Depois", isTemporary: true, system: { changes: [{ key: "system.pericias.fort.value", type: "add", value: "3", phase: "final", priority: 20 }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 8 },
      fort: { label: "Fortitude", atributo: "con", treinado: false, outros: 0, bonus: [], condi: 0, value: 7 },
    },
    sourcePericias: {
      acro: { atributo: "des", outros: 0, treinado: false, bonus: [] },
      fort: { atributo: "con", outros: 0, treinado: false, bonus: [] },
    },
    rollData: { meionivel: 2, des: 2, con: 2, pericias: { acro: { value: 8 }, fort: { value: 7 } } },
  });
  const resCross = buildSkillBreakdown(actorCrossSkill, "acro", { localize: identityLocalize });
  assert.strictEqual(resCross.state, "buffed");
  assert.strictEqual(allEntries(resCross).find((r) => r.label === "Acro Lê Fort")?.numeric, 4);
  assert.ok(!allEntries(resCross).some((r) => r.label === "PARAGON.Breakdown.Unattributed"));

  // 3. Valid final +1 followed by skipped +@missing -> Foundry skips @missing, state stays buffed
  const actorSkippedMissing = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Buff Válido", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "1", phase: "final", priority: 10 }] } },
      { name: "Ref Ausente", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "@missing", phase: "final", priority: 20 }] } },
    ],
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 5 } },
    sourcePericias: { acro: { atributo: "des", outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2, pericias: { acro: { value: 5 } } },
  });
  const resSkipped = buildSkillBreakdown(actorSkippedMissing, "acro", { localize: identityLocalize });
  assert.strictEqual(resSkipped.state, "buffed");
  assert.ok(!allEntries(resSkipped).some((r) => r.label === "PARAGON.Breakdown.Unattributed"));

  // 4. Present-but-null Roll reference (@optional + 2 with optional: null) -> +2 deterministic
  const actorNullRef = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    modificadores: { pericias: { geral: ["@optional + 2"], resistencia: [], semataque: [], ataque: [], atr: {} } },
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 6 } },
    sourcePericias: { acro: { atributo: "des", outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2, optional: null },
  });
  actorNullRef._source.system.modificadores = { pericias: { geral: ["@optional + 2"], resistencia: [], semataque: [], ataque: [], atr: {} } };
  const resNullRef = buildSkillBreakdown(actorNullRef, "acro", { localize: identityLocalize });
  assert.ok(!allEntries(resNullRef).some((r) => r.label === "PARAGON.Breakdown.Unattributed"));
});

test("Skill: R17 parity — peer ability override, peer counterfactual pips, later peer dice isolation, unresolved vs formula string", () => {
  const allEntries = (res) => res.groups.flatMap((g) => g.entries);

  // 1. Initial Fortitude ability override + final Acrobacia reading @pericias.fort.value (no crash, uses overridden ability)
  const actorPeerAttr = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 }, con: { base: 1, racial: 0, bonus: 0, value: 1 }, sab: { base: 4, racial: 0, bonus: 0, value: 4 } },
    appliedEffects: [
      { name: "Fort SAB", isTemporary: false, system: { changes: [{ key: "system.pericias.fort.atributo", type: "override", value: "sab", phase: "initial" }] } },
      { name: "Acro Lê Fort", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "@pericias.fort.value", phase: "final", priority: 10 }] } },
      { name: "Fort Final", isTemporary: false, system: { changes: [{ key: "system.pericias.fort.value", type: "add", value: "2", phase: "final", priority: 20 }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 10 },
      fort: { label: "Fortitude", atributo: "sab", treinado: false, outros: 0, bonus: [], condi: 0, value: 8 },
    },
    sourcePericias: {
      acro: { atributo: "des", outros: 0, treinado: false, bonus: [] },
      fort: { atributo: "con", outros: 0, treinado: false, bonus: [] },
    },
    rollData: { meionivel: 2, des: 2, con: 1, sab: 4, pericias: { acro: { value: 10 }, fort: { value: 8 } } },
  });
  const resPeerAttr = buildSkillBreakdown(actorPeerAttr, "acro", { localize: identityLocalize });
  assert.strictEqual(resPeerAttr.state, "buffed");
  assert.strictEqual(allEntries(resPeerAttr).find((r) => r.label === "Acro Lê Fort")?.numeric, 6);

  // 2. Permanent Acrobacia copies temporarily buffed Fortitude (+3) -> state buffed (not neutral)
  const actorPermCopiesTempPeer = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 }, con: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Fort Temp", isTemporary: true, system: { changes: [{ key: "system.pericias.fort.value", type: "add", value: "3", phase: "final", priority: 10 }] } },
      { name: "Acro Perm", isTemporary: false, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "@pericias.fort.value", phase: "final", priority: 20 }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 11 },
      fort: { label: "Fortitude", atributo: "con", treinado: false, outros: 0, bonus: [], condi: 0, value: 7 },
    },
    sourcePericias: {
      acro: { atributo: "des", outros: 0, treinado: false, bonus: [] },
      fort: { atributo: "con", outros: 0, treinado: false, bonus: [] },
    },
    rollData: { meionivel: 2, des: 2, con: 2, pericias: { acro: { value: 11 }, fort: { value: 7 } } },
  });
  const resPermPeer = buildSkillBreakdown(actorPermCopiesTempPeer, "acro", { localize: identityLocalize });
  assert.strictEqual(resPermPeer.state, "buffed");

  // 3. Single temp effect gives Acrobacia -1 (initial) and Fortitude +3 (final p10) while perm Acro reads Fort (p20) -> net +2 -> buffed
  const actorCombinedTemp = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 }, con: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      {
        name: "Troca",
        isTemporary: true,
        system: {
          changes: [
            { key: "system.pericias.acro.outros", type: "add", value: "-1", phase: "initial" },
            { key: "system.pericias.fort.value", type: "add", value: "3", phase: "final", priority: 10 },
          ],
        },
      },
      { name: "Acro Perm", isTemporary: false, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "@pericias.fort.value", phase: "final", priority: 20 }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: -1, bonus: [], condi: 0, value: 10 },
      fort: { label: "Fortitude", atributo: "con", treinado: false, outros: 0, bonus: [], condi: 0, value: 7 },
    },
    sourcePericias: {
      acro: { atributo: "des", outros: 0, treinado: false, bonus: [] },
      fort: { atributo: "con", outros: 0, treinado: false, bonus: [] },
    },
    rollData: { meionivel: 2, des: 2, con: 2, pericias: { acro: { value: 10 }, fort: { value: 7 } } },
  });
  const resCombined = buildSkillBreakdown(actorCombinedTemp, "acro", { localize: identityLocalize });
  assert.strictEqual(resCombined.state, "buffed");

  // 4. Later peer dice (p20) does not taint earlier deterministic Acro read (p10) -> state buffed
  const actorLaterDice = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 }, con: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Acro Lê Fort", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "@pericias.fort.value", phase: "final", priority: 10 }] } },
      { name: "Fort Dado", isTemporary: true, system: { changes: [{ key: "system.pericias.fort.value", type: "add", value: "1d4", phase: "final", priority: 20 }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 8 },
      fort: { label: "Fortitude", atributo: "con", treinado: false, outros: 0, bonus: [], condi: 0, value: 6 },
    },
    sourcePericias: {
      acro: { atributo: "des", outros: 0, treinado: false, bonus: [] },
      fort: { atributo: "con", outros: 0, treinado: false, bonus: [] },
    },
    rollData: { meionivel: 2, des: 2, con: 2, pericias: { acro: { value: 8 }, fort: { value: 6 } } },
  });
  const resLaterDice = buildSkillBreakdown(actorLaterDice, "acro", { localize: identityLocalize });
  assert.strictEqual(resLaterDice.state, "buffed");

  // 5. @missing + 1d4 is skipped by Foundry (keeps buffed), whereas @formula = "2 + 3" is non-deterministic (not silently dropped)
  const actorMissingDice = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Buff", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "1", phase: "final", priority: 10 }] } },
      { name: "Ausente Dado", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "@missing + 1d4", phase: "final", priority: 20 }] } },
    ],
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 5 } },
    sourcePericias: { acro: { atributo: "des", outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2, pericias: { acro: { value: 5 } } },
  });
  const resMissingDice = buildSkillBreakdown(actorMissingDice, "acro", { localize: identityLocalize });
  assert.strictEqual(resMissingDice.state, "buffed");

  const actorFormulaString = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Formula String", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "@formula", phase: "final", priority: 10 }] } },
    ],
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 9 } },
    sourcePericias: { acro: { atributo: "des", outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2, formula: "2 + 3", pericias: { acro: { value: 9 } } },
  });
  const resFormulaStr = buildSkillBreakdown(actorFormulaString, "acro", { localize: identityLocalize });
  assert.ok(allEntries(resFormulaStr).some((r) => r.label === "Formula String" && r.kind === "note"));
});

test("Skill: R18 parity — peer ability/wildcard counterfactuals, absent peer unresolved, peer boolean training formula, inspected field taint", () => {
  const allEntries = (res) => res.groups.flatMap((g) => g.entries);

  // 1. Permanent Acro reads Fort while temporary +3 CON raises Fort -> state buffed (not neutral)
  const actorPeerAbilityTemp = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 }, con: { base: 2, racial: 0, bonus: 3, value: 5 } },
    appliedEffects: [
      { name: "Vigor Temp", isTemporary: true, system: { changes: [{ key: "system.atributos.con.bonus", type: "add", value: "3", phase: "initial" }] } },
      { name: "Acro Perm", isTemporary: false, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "@pericias.fort.value", phase: "final" }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 11 },
      fort: { label: "Fortitude", atributo: "con", treinado: false, outros: 0, bonus: [], condi: 0, value: 7 },
    },
    sourcePericias: {
      acro: { atributo: "des", outros: 0, treinado: false, bonus: [] },
      fort: { atributo: "con", outros: 0, treinado: false, bonus: [] },
    },
    rollData: { meionivel: 2, des: 2, con: 5, pericias: { acro: { value: 11 }, fort: { value: 7 } } },
  });
  const resPeerAbility = buildSkillBreakdown(actorPeerAbilityTemp, "acro", { localize: identityLocalize });
  assert.strictEqual(resPeerAbility.state, "buffed");

  // 2. Permanent Acro reads @pericias.fort.condi with temporary wildcard +3 condi -> state buffed
  const actorPeerWildcardCondi = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 }, con: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Wildcard Condi", isTemporary: true, system: { changes: [{ key: "system.pericias.*.condi", type: "add", value: "3", phase: "initial" }] } },
      { name: "Acro Condi", isTemporary: false, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "@pericias.fort.condi", phase: "final" }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 3, value: 10 },
      fort: { label: "Fortitude", atributo: "con", treinado: false, outros: 0, bonus: [], condi: 3, value: 7 },
    },
    sourcePericias: {
      acro: { atributo: "des", outros: 0, treinado: false, bonus: [], condi: 0 },
      fort: { atributo: "con", outros: 0, treinado: false, bonus: [], condi: 0 },
    },
    rollData: { meionivel: 2, des: 2, con: 2, pericias: { acro: { condi: 3, value: 10 }, fort: { condi: 3, value: 7 } } },
  });
  const resWildCondi = buildSkillBreakdown(actorPeerWildcardCondi, "acro", { localize: identityLocalize });
  assert.strictEqual(resWildCondi.state, "buffed");

  // 3. Absent peer @pericias.absent.value + 10 stays unresolved/skipped; temp override to 5 shows buffed (not debuffed)
  const actorAbsentPeer = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Perm Ausente", isTemporary: false, system: { changes: [{ key: "system.pericias.acro.value", type: "override", value: "@pericias.absent.value + 10", phase: "final", priority: 10 }] } },
      { name: "Temp Override", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.value", type: "override", value: "5", phase: "final", priority: 20 }] } },
    ],
    pericias: { acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 5 } },
    sourcePericias: { acro: { atributo: "des", outros: 0, treinado: false, bonus: [] } },
    rollData: { meionivel: 2, des: 2, pericias: { acro: { value: 5 } } },
  });
  const resAbsent = buildSkillBreakdown(actorAbsentPeer, "acro", { localize: identityLocalize });
  assert.strictEqual(resAbsent.state, "buffed");

  // 4. Peer training override via @flag -> true contributes +2 to peer pre-final (6 instead of 4)
  const actorPeerTrainFormula = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 }, con: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Treino Flag", isTemporary: false, system: { changes: [{ key: "system.pericias.fort.treinado", type: "override", value: "@flag", phase: "initial" }] } },
      { name: "Acro Lê Fort", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "@pericias.fort.value", phase: "final", priority: 10 }] } },
      { name: "Fort Final", isTemporary: false, system: { changes: [{ key: "system.pericias.fort.value", type: "add", value: "2", phase: "final", priority: 20 }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 10 },
      fort: { label: "Fortitude", atributo: "con", treinado: true, outros: 0, bonus: [], condi: 0, value: 8 },
    },
    sourcePericias: {
      acro: { atributo: "des", outros: 0, treinado: false, bonus: [] },
      fort: { atributo: "con", outros: 0, treinado: false, bonus: [] },
    },
    rollData: { meionivel: 2, des: 2, con: 2, flag: true, pericias: { acro: { value: 10 }, fort: { value: 8 } } },
  });
  const resPeerTrain = buildSkillBreakdown(actorPeerTrainFormula, "acro", { localize: identityLocalize });
  assert.strictEqual(allEntries(resPeerTrain).find((r) => r.label === "Acro Lê Fort")?.numeric, 6);
  assert.ok(!allEntries(resPeerTrain).some((r) => r.label === "PARAGON.Breakdown.Unattributed"));

  // 5. Inspected field dice taints downstream peer read: Acro += 1d4 -> Fort = Acro -> Acro = Fort + 2 (last override is note/nondeterministic)
  const actorTaintBack = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 }, con: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "Passo 1 Dado", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "1d4", phase: "final", priority: 10 }] } },
      { name: "Passo 2 Fort", isTemporary: false, system: { changes: [{ key: "system.pericias.fort.value", type: "override", value: "@pericias.acro.value", phase: "final", priority: 20 }] } },
      { name: "Passo 3 Volta", isTemporary: false, system: { changes: [{ key: "system.pericias.acro.value", type: "override", value: "@pericias.fort.value + 2", phase: "final", priority: 30 }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 7 },
      fort: { label: "Fortitude", atributo: "con", treinado: false, outros: 0, bonus: [], condi: 0, value: 5 },
    },
    sourcePericias: {
      acro: { atributo: "des", outros: 0, treinado: false, bonus: [] },
      fort: { atributo: "con", outros: 0, treinado: false, bonus: [] },
    },
    rollData: { meionivel: 2, des: 2, con: 2, pericias: { acro: { value: 7 }, fort: { value: 5 } } },
  });
  const resTaintBack = buildSkillBreakdown(actorTaintBack, "acro", { localize: identityLocalize });
  const passo3 = allEntries(resTaintBack).find((r) => r.label === "Passo 3 Volta");
  assert.strictEqual(passo3?.kind, "note");
  assert.strictEqual(passo3?.numeric, null);
});

test("Skill: R19 parity — peer resistencia counterfactual fallback, peer pda/size toggles, selfTainted preserved across literal add", () => {
  const allEntries = (res) => res.groups.flatMap((g) => g.entries);

  // 1. Perm semataque +5, temp resistencia +1, Acro reads Fort: removing temp restores semataque +5 (18 -> 14 => debuffed)
  const actorResFallback = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 }, con: { base: 2, racial: 0, bonus: 0, value: 2 } },
    modificadores: { pericias: { geral: [], resistencia: ["1"], semataque: ["5"], ataque: [], atr: {} } },
    appliedEffects: [
      { name: "Res Temp", isTemporary: true, system: { changes: [{ key: "system.modificadores.pericias.resistencia", type: "add", value: "1", phase: "initial" }] } },
      { name: "Acro Perm", isTemporary: false, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "@pericias.fort.value", phase: "final" }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 14 },
      fort: { label: "Fortitude", atributo: "con", treinado: false, outros: 0, bonus: [], condi: 0, value: 5 },
    },
    sourcePericias: {
      acro: { atributo: "des", outros: 0, treinado: false, bonus: [] },
      fort: { atributo: "con", outros: 0, treinado: false, bonus: [] },
    },
    rollData: { meionivel: 2, des: 2, con: 2, semataque: 5, resistencia: 1, pericias: { acro: { value: 14 }, fort: { value: 5 } } },
  });
  actorResFallback._source.system.modificadores = { pericias: { geral: [], resistencia: [], semataque: ["5"], ataque: [], atr: {} } };
  const resResFallback = buildSkillBreakdown(actorResFallback, "acro", { localize: identityLocalize });
  assert.strictEqual(resResFallback.state, "debuffed");

  // 2. Temp -2 PDA affecting only Fort (pda: true) while Acro (pda: false) reads Fort -> debuffed
  const actorPeerPda = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 }, con: { base: 2, racial: 0, bonus: 0, value: 2 } },
    defesa: { pda: -2 },
    appliedEffects: [
      { name: "Peso Temp", isTemporary: true, system: { changes: [{ key: "system.attributes.defesa.pda", type: "add", value: "-2", phase: "initial" }] } },
      { name: "Acro Perm", isTemporary: false, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "@pericias.fort.value", phase: "final" }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, pda: false, value: 6 },
      fort: { label: "Fortitude", atributo: "con", treinado: false, outros: 0, bonus: [], condi: 0, pda: true, value: 2 },
    },
    sourcePericias: {
      acro: { atributo: "des", outros: 0, treinado: false, bonus: [], pda: false },
      fort: { atributo: "con", outros: 0, treinado: false, bonus: [], pda: true },
    },
    rollData: { meionivel: 2, des: 2, con: 2, pda: -2, pericias: { acro: { value: 6 }, fort: { value: 2 } } },
  });
  actorPeerPda._source.system.attributes.defesa = { pda: 0 };
  const resPeerPda = buildSkillBreakdown(actorPeerPda, "acro", { localize: identityLocalize });
  assert.strictEqual(resPeerPda.state, "debuffed");

  // 3. Temp enabling Fort .size at Small (+2) while Acro reads Fort -> buffed
  const actorPeerSize = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 }, con: { base: 2, racial: 0, bonus: 0, value: 2 } },
    tracos: { tamanho: "peq" },
    appliedEffects: [
      { name: "Tam Fort", isTemporary: true, system: { changes: [{ key: "system.pericias.fort.size", type: "override", value: "true", phase: "initial" }] } },
      { name: "Acro Perm", isTemporary: false, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "@pericias.fort.value", phase: "final" }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, size: false, value: 10 },
      fort: { label: "Fortitude", atributo: "con", treinado: false, outros: 0, bonus: [], condi: 0, size: true, value: 6 },
    },
    sourcePericias: {
      acro: { atributo: "des", outros: 0, treinado: false, bonus: [], size: false },
      fort: { atributo: "con", outros: 0, treinado: false, bonus: [], size: false },
    },
    rollData: { meionivel: 2, des: 2, con: 2, tamanho: 2, pericias: { acro: { value: 10 }, fort: { value: 6 } } },
  });
  const resPeerSize = buildSkillBreakdown(actorPeerSize, "acro", { localize: identityLocalize });
  assert.strictEqual(resPeerSize.state, "buffed");

  // 4. Dice -> literal +1 -> Fort = Acro -> Acro = Fort + 2: taint preserved through +1 so final override stays non-deterministic note
  const actorTaintAdd = makeActor({
    nivel: 4,
    atributos: { des: { base: 2, racial: 0, bonus: 0, value: 2 }, con: { base: 2, racial: 0, bonus: 0, value: 2 } },
    appliedEffects: [
      { name: "P1 Dado", isTemporary: true, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "1d4", phase: "final", priority: 10 }] } },
      { name: "P2 Literal", isTemporary: false, system: { changes: [{ key: "system.pericias.acro.value", type: "add", value: "1", phase: "final", priority: 15 }] } },
      { name: "P3 Fort", isTemporary: false, system: { changes: [{ key: "system.pericias.fort.value", type: "override", value: "@pericias.acro.value", phase: "final", priority: 20 }] } },
      { name: "P4 Volta", isTemporary: false, system: { changes: [{ key: "system.pericias.acro.value", type: "override", value: "@pericias.fort.value + 2", phase: "final", priority: 30 }] } },
    ],
    pericias: {
      acro: { label: "Acrobacia", atributo: "des", treinado: false, outros: 0, bonus: [], condi: 0, value: 8 },
      fort: { label: "Fortitude", atributo: "con", treinado: false, outros: 0, bonus: [], condi: 0, value: 6 },
    },
    sourcePericias: {
      acro: { atributo: "des", outros: 0, treinado: false, bonus: [] },
      fort: { atributo: "con", outros: 0, treinado: false, bonus: [] },
    },
    rollData: { meionivel: 2, des: 2, con: 2, pericias: { acro: { value: 8 }, fort: { value: 6 } } },
  });
  const resTaintAdd = buildSkillBreakdown(actorTaintAdd, "acro", { localize: identityLocalize });
  const p4 = allEntries(resTaintAdd).find((r) => r.label === "P4 Volta");
  assert.strictEqual(p4?.kind, "note");
  assert.strictEqual(p4?.numeric, null);
});





