import test from "node:test";
import assert from "node:assert/strict";
import {
  buildAbilityBreakdown,
  buildDefenseBreakdown,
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
        ...(sourceAtributos ? { atributos: sourceAtributos } : {}),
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

