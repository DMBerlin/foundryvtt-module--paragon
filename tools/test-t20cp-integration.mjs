import test from "node:test";
import assert from "node:assert/strict";

import {
  getT20CPApi,
  getT20CPAppliedChanges,
  getT20CPSetting,
  isT20CPFeatureActive,
  isT20CPSkillPickerPower,
  T20CP_MODULE_ID,
} from "../scripts/t20cp.mjs";
import {
  buildDefenseBreakdown,
  buildSkillBreakdown,
  buildSpellDCBreakdown,
} from "../scripts/stat-breakdown.mjs";

const localize = (key) => key;

test("t20cp adapter: supports apiVersion 1, legacy status fallback, and fails safe on missing/throwing API", () => {
  assert.equal(getT20CPApi(new Map()), null);
  assert.equal(isT20CPFeatureActive("spell-dc-bonus", { api: null }), false);
  assert.equal(getT20CPSetting("skill-picker", "skillPicker", { api: null }), undefined);
  assert.equal(getT20CPAppliedChanges({}, { api: null }), null);

  // apiVersion 1
  const v1Api = {
    apiVersion: 1,
    isActive: (id) => id === "spell-dc-bonus" || id === "skill-picker",
    setting: (id, key) => (id === "skill-picker" && key === "skillPickerRule" ? "on" : undefined),
    appliedChanges: (actor) => ({ changes: [], suppressed: [], contributions: [{ actorId: actor.id }] }),
  };
  const modules = new Map([[T20CP_MODULE_ID, { active: true, api: v1Api }]]);
  assert.equal(getT20CPApi(modules), v1Api);
  assert.equal(isT20CPFeatureActive("spell-dc-bonus", { modules }), true);
  assert.equal(isT20CPFeatureActive("unknown", { modules }), false);
  assert.equal(getT20CPSetting("skill-picker", "skillPickerRule", { modules }), "on");
  assert.deepEqual(getT20CPAppliedChanges({ id: "a1" }, { modules }), {
    changes: [],
    suppressed: [],
    contributions: [{ actorId: "a1" }],
  });

  // Legacy fallback (< 1.5 without apiVersion)
  const legacyApi = {
    status: [
      { id: "armor-penalty-reduction", state: "applied-guarded" },
      { id: "suppressed-usage-effects", state: "applied-unverified" },
      { id: "prone-defense", state: "disabled" },
    ],
  };
  assert.equal(isT20CPFeatureActive("armor-penalty-reduction", { api: legacyApi }), true);
  assert.equal(isT20CPFeatureActive("suppressed-usage-effects", { api: legacyApi }), true);
  assert.equal(isT20CPFeatureActive("prone-defense", { api: legacyApi }), false);
  assert.equal(getT20CPSetting("skill-picker", "skillPicker", { api: legacyApi }), undefined);
  assert.equal(getT20CPAppliedChanges({ id: "a1" }, { api: legacyApi }), null);

  // Throwing API fails safe
  const throwingApi = {
    apiVersion: 1,
    isActive: () => { throw new Error("boom"); },
    setting: () => { throw new Error("boom"); },
    appliedChanges: () => { throw new Error("boom"); },
  };
  assert.equal(isT20CPFeatureActive("spell-dc-bonus", { api: throwingApi }), false);
  assert.equal(getT20CPSetting("skill-picker", "skillPicker", { api: throwingApi }), undefined);
  assert.equal(getT20CPAppliedChanges({ id: "a1" }, { api: throwingApi }), null);

  // isT20CPSkillPickerPower: matches official powers, keeps fallback for custom homebrew powers
  assert.equal(isT20CPSkillPickerPower({ type: "poder", name: "Treinamento em Perícia" }), true);
  assert.equal(isT20CPSkillPickerPower({ type: "poder", name: "Versatil", _stats: { compendiumSource: "Compendium.tormenta20.poderes.Item.9QQnUgUh5ThF96Cd" } }), true);
  assert.equal(isT20CPSkillPickerPower({ type: "poder", name: "Meu Poder Homebrew", system: { automationtags: ["pericia"] } }), false);
});

test("SpellDC: respects T20CP spell-dc-bonus (attributes.cd + AE attribution + residual reconciliation)", () => {
  const cdEffect = {
    id: "ef-cd",
    name: "Manto do Fascínio",
    isTemporary: true,
    disabled: false,
    statuses: new Set(),
    changes: [{ key: "system.attributes.cd", mode: 2, value: "2" }],
  };
  const actor = {
    system: {
      attributes: {
        nivel: { value: 6 },
        conjuracao: "int",
        cd: 16, // 10 + 3 (halfLevel) + 2 (AE) + 1 (Fortalecimento Arcano)
      },
      atributos: {
        int: { value: 4, base: 4, racial: 0, bonus: 0 },
      },
    },
    items: [
      { type: "magia", system: { resistencia: { txt: "Vontade reduz à metade", atributo: "int", bonus: 0, cd: 20 } } },
    ],
    appliedEffects: [cdEffect],
  };

  // Without spell-dc-bonus: native T20 ignores attributes.cd (10 + 3 + 4 = 17)
  const nativeBd = buildSpellDCBreakdown(actor, {
    localize,
    t20cp: { isActive: () => false, applied: null },
  });
  assert.equal(nativeBd.total, 17);
  assert.equal(nativeBd.state, "neutral");
  assert.equal(nativeBd.meta.divergentCount, 1);
  assert.ok(nativeBd.notes.includes("PARAGON.Breakdown.SpellCDGlobalEffectNote"));

  // With spell-dc-bonus: uses attributes.cd + mod (16 + 4 = 20), attributes AE, reconciles +1 residual
  const patchedBd = buildSpellDCBreakdown(actor, {
    localize,
    t20cp: { isActive: (id) => id === "spell-dc-bonus", applied: null },
  });
  assert.equal(patchedBd.total, 20);
  assert.equal(patchedBd.state, "buffed");
  assert.equal(patchedBd.meta.divergentCount, 0);
  assert.ok(!patchedBd.notes.includes("PARAGON.Breakdown.SpellCDGlobalEffectNote"));

  const effGroup = patchedBd.groups.find((g) => g.id === "effects");
  assert.ok(effGroup);
  assert.equal(effGroup.entries[0].label, "Manto do Fascínio");
  assert.equal(effGroup.entries[0].numeric, 2);
  assert.equal(effGroup.entries[0].kind, "additive");

  const unattr = patchedBd.groups.find((g) => g.id === "unattributed");
  assert.ok(unattr);
  assert.equal(unattr.entries[0].numeric, 1);

  // Final-phase temporary attributes.cd change is attributed and buffs state when spell-dc-bonus is active
  const finalCdActor = {
    system: {
      attributes: { nivel: { value: 4 }, conjuracao: "int", cd: 14 },
      atributos: { int: { value: 3, base: 3, racial: 0, bonus: 0 } },
    },
    items: [],
    appliedEffects: [{
      id: "ef-final-cd",
      name: "Foco Final",
      isTemporary: true,
      disabled: false,
      statuses: new Set(),
      changes: [{ key: "system.attributes.cd", mode: 2, value: "2", phase: "final" }],
    }],
  };
  const finalCdBd = buildSpellDCBreakdown(finalCdActor, {
    localize,
    t20cp: { isActive: (id) => id === "spell-dc-bonus", applied: null },
  });
  assert.equal(finalCdBd.total, 17);
  assert.equal(finalCdBd.state, "buffed");
  assert.equal(finalCdBd.groups.find((g) => g.id === "unattributed"), undefined);

  // Final-phase temporary override on attributes.cd is attributed and buffs state
  const overrideCdActor = {
    system: {
      attributes: { nivel: { value: 4 }, conjuracao: "int", cd: 14 },
      atributos: { int: { value: 3, base: 3, racial: 0, bonus: 0 } },
    },
    items: [],
    appliedEffects: [{
      id: "ef-override-cd",
      name: "CD Fixa",
      isTemporary: true,
      disabled: false,
      statuses: new Set(),
      changes: [{ key: "system.attributes.cd", mode: 5, value: "14", phase: "final" }],
    }],
  };
  const overrideCdBd = buildSpellDCBreakdown(overrideCdActor, {
    localize,
    t20cp: { isActive: (id) => id === "spell-dc-bonus", applied: null },
  });
  assert.equal(overrideCdBd.total, 17);
  assert.equal(overrideCdBd.state, "buffed");
  assert.equal(overrideCdBd.groups.find((g) => g.id === "unattributed"), undefined);

  // Suppressed temporary CD change is excluded from both live and permanent replays
  const suppressedCdActor = {
    system: {
      attributes: { nivel: { value: 4 }, conjuracao: "int", cd: 15 },
      atributos: { int: { value: 3, base: 3, racial: 0, bonus: 0 } },
    },
    items: [],
    appliedEffects: [
      { id: "ef-cd-perm", name: "Foco Arcano", isTemporary: false, disabled: false, statuses: new Set(), changes: [{ key: "system.attributes.cd", mode: 2, value: "3" }] },
      { id: "ef-cd-temp", name: "Foco Menor", isTemporary: true, disabled: false, statuses: new Set(), changes: [{ key: "system.attributes.cd", mode: 2, value: "2" }] },
    ],
  };
  const suppressedCdBd = buildSpellDCBreakdown(suppressedCdActor, {
    localize,
    t20cp: {
      isActive: (id) => id === "spell-dc-bonus",
      applied: {
        changes: [],
        suppressed: [{ key: "system.attributes.cd", effectId: "ef-cd-temp", phase: "initial", type: "add", rawValue: "2", value: 2, reason: "not-stacking" }],
        contributions: [],
      },
    },
  });
  assert.equal(suppressedCdBd.total, 18);
  assert.equal(suppressedCdBd.state, "neutral");
  assert.equal(suppressedCdBd.groups.find((g) => g.id === "unattributed"), undefined);

  // Fortalecimento Arcano (+1) is included in pre-AE CD baseline: temp final override 12 lowers 13 -> 12 (debuffed)
  const fortArcOverrideActor = {
    system: {
      attributes: { nivel: { value: 4 }, conjuracao: "int", cd: 12 },
      atributos: { int: { value: 3, base: 3, racial: 0, bonus: 0 } },
    },
    items: [],
    appliedEffects: [{
      id: "ef-override-12",
      name: "CD Reduzida",
      isTemporary: true,
      disabled: false,
      statuses: new Set(),
      changes: [{ key: "system.attributes.cd", mode: 5, value: "12", phase: "final" }],
    }],
  };
  const fortArcOverrideBd = buildSpellDCBreakdown(fortArcOverrideActor, {
    localize,
    t20cp: {
      isActive: (id) => id === "spell-dc-bonus",
      applied: {
        changes: [],
        suppressed: [],
        contributions: [{ path: "system.attributes.cd", owner: "spell-dc-bonus", label: "Fortalecimento Arcano", value: 1 }],
      },
    },
  });
  assert.equal(fortArcOverrideBd.total, 15);
  assert.equal(fortArcOverrideBd.state, "debuffed");
  assert.equal(fortArcOverrideBd.groups.find((g) => g.id === "unattributed"), undefined);

  // Self-referential @attributes.cd formula evaluates against the replayed CD (12), not the finished CD (13)
  const selfRefCdActor = {
    system: {
      attributes: { nivel: { value: 4 }, conjuracao: "int", cd: 13 },
      atributos: { int: { value: 3, base: 3, racial: 0, bonus: 0 } },
    },
    getRollData() {
      return { nivel: 4, int: 3, attributes: { cd: 13 } };
    },
    items: [],
    appliedEffects: [{
      id: "ef-self-cd",
      name: "Equilíbrio Arcano",
      isTemporary: true,
      disabled: false,
      statuses: new Set(),
      changes: [{ key: "system.attributes.cd", mode: 2, value: "25 - 2 * @attributes.cd" }],
    }],
  };
  const selfRefCdBd = buildSpellDCBreakdown(selfRefCdActor, {
    localize,
    t20cp: { isActive: (id) => id === "spell-dc-bonus", applied: null },
  });
  assert.equal(selfRefCdBd.total, 16);
  assert.equal(selfRefCdBd.state, "buffed");
  assert.equal(selfRefCdBd.groups.find((g) => g.id === "unattributed"), undefined);
  assert.equal(selfRefCdBd.groups.find((g) => g.id === "effects").entries.find((e) => e.label === "Equilíbrio Arcano").numeric, 1);

  // Priority ordering: temp +2 (p20) listed before perm override 12 (p10) -> override runs first, then +2 -> CD 14 (buffed)
  const prioCdActor = {
    system: {
      attributes: { nivel: { value: 4 }, conjuracao: "int", cd: 14 },
      atributos: { int: { value: 3, base: 3, racial: 0, bonus: 0 } },
    },
    items: [],
    appliedEffects: [
      { id: "ef-cd-p20", name: "Foco Temp", isTemporary: true, disabled: false, statuses: new Set(), changes: [{ key: "system.attributes.cd", mode: 2, value: "2", priority: 20 }] },
      { id: "ef-cd-p10", name: "Base Fixa", isTemporary: false, disabled: false, statuses: new Set(), changes: [{ key: "system.attributes.cd", mode: 5, value: "12", priority: 10 }] },
    ],
  };
  const prioCdBd = buildSpellDCBreakdown(prioCdActor, {
    localize,
    t20cp: { isActive: (id) => id === "spell-dc-bonus", applied: null },
  });
  assert.equal(prioCdBd.total, 17);
  assert.equal(prioCdBd.state, "buffed");
  assert.equal(prioCdBd.groups.find((g) => g.id === "unattributed"), undefined);
});

test("Defense: handles duplicate Caído (prone-defense + suppressed) and suppressed accessory without double-counting", () => {
  const proneSingleWithDup = {
    id: "ef-caido-1",
    name: "Caído",
    isTemporary: true,
    disabled: false,
    statuses: new Set(["caido"]),
    // Duplicate downgrade -5 inside the same effect: one rewritten, one suppressed
    changes: [
      { key: "system.attributes.defesa.outros", mode: 3, value: "-5" },
      { key: "system.attributes.defesa.outros", mode: 3, value: "-5" },
    ],
  };
  const actor = {
    _source: {
      system: {
        attributes: { defesa: { base: 10, atributo: "des", outros: 3 } },
      },
    },
    system: {
      attributes: {
        nivel: { value: 4 },
        // Base 10 + DES 2 + Anel 1 (+2) + Outros (+3) + Caído (-5) = 12 (Anel 2 suppressed!)
        defesa: { value: 12, base: 10, atributo: "des", outros: -2, condi: 0, bonus: [] },
      },
      atributos: { des: { value: 2, base: 2, racial: 0, bonus: 0 } },
    },
    items: [
      { id: "acc-1", name: "Anel de Proteção", type: "equipamento", system: { tipo: "acessorio", equipado: true, armadura: { value: 2, penalidade: 0 } } },
      { id: "acc-2", name: "Amuleto de Proteção", type: "equipamento", system: { tipo: "acessorio", equipado: true, armadura: { value: 2, penalidade: 0 } } },
    ],
    appliedEffects: [proneSingleWithDup],
  };

  const applied = {
    changes: [
      { key: "system.attributes.defesa.outros", effectId: "ef-caido-1", rewrittenBy: "prone-defense", type: "add", value: -5 },
    ],
    suppressed: [
      { key: "system.attributes.defesa.outros", effectId: "ef-caido-1", label: "Caído", value: -5, reason: "not-stacking" },
      { key: "system.attributes.defesa.bonus", effectId: null, item: { id: "acc-2", accessory: true }, label: "Amuleto de Proteção", value: 2, reason: "not-stacking" },
    ],
    contributions: [],
  };

  const bd = buildDefenseBreakdown(actor, {
    localize,
    settings: { equipmentSlots: false },
    t20cp: { isActive: () => true, applied },
  });
  assert.equal(bd.total, 12);
  assert.equal(bd.state, "debuffed", "winning Caído -5 debuffs Defense instead of being hidden by duplicate");
  assert.equal(bd.groups.find((g) => g.id === "unattributed"), undefined, "zero residual when suppressed accessory excluded");

  const perm = bd.groups.find((g) => g.id === "permanent").entries;
  assert.equal(perm.find((e) => e.label === "PARAGON.Breakdown.ManualOther").numeric, 3);
  assert.equal(perm.find((e) => e.label === "Anel de Proteção").numeric, 2);
  assert.equal(perm.find((e) => e.label === "Amuleto de Proteção"), undefined);

  const effs = bd.groups.find((g) => g.id === "effects").entries;
  const caidoEntries = effs.filter((e) => e.label === "Caído");
  assert.equal(caidoEntries.length, 1);
  assert.equal(caidoEntries[0].numeric, -5);

  const suppressedEntry = effs.find((e) => e.label === "Amuleto de Proteção");
  assert.equal(suppressedEntry.kind, "note");
  assert.equal(suppressedEntry.superseded, true);
  assert.equal(suppressedEntry.detail, "PARAGON.Breakdown.NotStacking");
  assert.equal(suppressedEntry.valueText, "+2");

  // Same effect with downgrade -2 then downgrade -5: only -5 matches T20CP's prone-defense rewrite
  const mixedDowngradeActor = {
    _source: { system: { attributes: { defesa: { base: 10, atributo: "des", outros: 0 } } } },
    system: {
      attributes: {
        nivel: { value: 4 },
        // Base 10 + DES 2 + downgrade -2 (-2) + rewritten add -5 (-5) = 5
        defesa: { value: 5, base: 10, atributo: "des", outros: -7, condi: 0, bonus: [] },
      },
      atributos: { des: { value: 2, base: 2, racial: 0, bonus: 0 } },
    },
    items: [],
    appliedEffects: [{
      id: "ef-mixed-prone",
      uuid: "Actor.a1.ActiveEffect.ef-mixed-prone",
      name: "Caído Composto",
      isTemporary: true,
      disabled: false,
      statuses: new Set(["caido"]),
      changes: [
        { key: "system.attributes.defesa.outros", mode: 3, value: "-2" },
        { key: "system.attributes.defesa.outros", mode: 3, value: "-5" },
      ],
    }],
  };
  const mixedProneBd = buildDefenseBreakdown(mixedDowngradeActor, {
    localize,
    settings: { equipmentSlots: false },
    t20cp: {
      isActive: () => true,
      applied: {
        changes: [
          { key: "system.attributes.defesa.outros", effectUuid: "Actor.a1.ActiveEffect.ef-mixed-prone", phase: "initial", rewrittenBy: "prone-defense", type: "add", rawValue: "-5", value: -5 },
        ],
        suppressed: [],
        contributions: [],
      },
    },
  });
  assert.equal(mixedProneBd.total, 5);
  assert.equal(mixedProneBd.state, "debuffed", "rewritten temp Caído -5 is attributed even alongside a live downgrade -2");
  assert.equal(mixedProneBd.groups.find((g) => g.id === "unattributed"), undefined);
  const mixedEffs = mixedProneBd.groups.find((g) => g.id === "effects").entries;
  assert.equal(mixedEffs.some((e) => e.label === "Caído Composto" && e.numeric === -5), true);

  // Suppressed temp defesa.bonus +2 listed before surviving perm +2 must NOT steal the surviving pool entry
  const suppressedBonusActor = {
    _source: { system: { attributes: { defesa: { base: 10, atributo: "des", outros: 0 } } } },
    system: {
      attributes: {
        nivel: { value: 4 },
        defesa: { value: 14, base: 10, atributo: "des", outros: 0, condi: 0, bonus: ["2"] },
      },
      atributos: { des: { value: 2, base: 2, racial: 0, bonus: 0 } },
    },
    items: [],
    appliedEffects: [
      { id: "ef-temp-bonus", name: "Escudo Temp", isTemporary: true, disabled: false, statuses: new Set(), changes: [{ key: "system.attributes.defesa.bonus", mode: 2, value: "2" }] },
      { id: "ef-perm-bonus", name: "Escudo Perm", isTemporary: false, disabled: false, statuses: new Set(), changes: [{ key: "system.attributes.defesa.bonus", mode: 2, value: "2" }] },
    ],
  };
  const suppressedBonusBd = buildDefenseBreakdown(suppressedBonusActor, {
    localize,
    settings: { equipmentSlots: false },
    t20cp: {
      isActive: () => true,
      applied: {
        changes: [],
        suppressed: [
          { key: "system.attributes.defesa.bonus", effectId: "ef-temp-bonus", phase: "initial", type: "add", rawValue: "2", value: 2, label: "Escudo Temp", reason: "not-stacking" },
        ],
        contributions: [],
      },
    },
  });
  assert.equal(suppressedBonusBd.total, 14);
  assert.equal(suppressedBonusBd.state, "neutral");
  assert.equal(suppressedBonusBd.groups.find((g) => g.id === "unattributed"), undefined);
  const sbEffs = suppressedBonusBd.groups.find((g) => g.id === "effects").entries;
  assert.equal(sbEffs.find((e) => e.label === "Escudo Perm").numeric, 2);
  assert.equal(sbEffs.find((e) => e.label === "Escudo Temp").superseded, true);

  // Suppressed final-phase defesa.bonus +2 must NOT strip a live initial-phase +2 from defesa.bonus[]
  const suppressedFinalBonusActor = {
    _source: { system: { attributes: { defesa: { base: 10, atributo: "des", outros: 0 } } } },
    system: {
      attributes: {
        nivel: { value: 4 },
        defesa: { value: 14, base: 10, atributo: "des", outros: 0, condi: 0, bonus: ["2", "3"] },
      },
      atributos: { des: { value: 2, base: 2, racial: 0, bonus: 0 } },
    },
    items: [],
    appliedEffects: [
      { id: "ef-init-2", name: "Aura Inicial", isTemporary: true, disabled: false, statuses: new Set(), changes: [{ key: "system.attributes.defesa.bonus", mode: 2, value: "2", phase: "initial" }] },
      { id: "ef-final-2-sup", name: "Aura Final Suprimida", isTemporary: false, disabled: false, statuses: new Set(), changes: [{ key: "system.attributes.defesa.bonus", mode: 2, value: "2", phase: "final" }] },
      { id: "ef-final-3", name: "Aura Final", isTemporary: false, disabled: false, statuses: new Set(), changes: [{ key: "system.attributes.defesa.bonus", mode: 2, value: "3", phase: "final" }] },
    ],
  };
  const suppressedFinalBonusBd = buildDefenseBreakdown(suppressedFinalBonusActor, {
    localize,
    settings: { equipmentSlots: false },
    t20cp: {
      isActive: () => true,
      applied: {
        changes: [],
        suppressed: [
          { key: "system.attributes.defesa.bonus", effectId: "ef-final-2-sup", phase: "final", type: "add", rawValue: "2", value: 2, label: "Aura Final Suprimida", reason: "not-stacking" },
        ],
        contributions: [],
      },
    },
  });
  assert.equal(suppressedFinalBonusBd.total, 14);
  assert.equal(suppressedFinalBonusBd.state, "buffed");
  assert.equal(suppressedFinalBonusBd.groups.find((g) => g.id === "unattributed"), undefined);
});

test("Skill: integrates armor-penalty-reduction PDA, suppressed accessory PDA, and condition-skill-lists synthetic condi", () => {
  const ajustadaEffect = {
    id: "ef-ajustada",
    name: "Ajustada",
    isTemporary: false,
    disabled: false,
    statuses: new Set(),
    changes: [{ key: "system.attributes.defesa.pda", mode: 2, value: "-1" }],
  };
  const actor = {
    _source: {
      system: {
        attributes: { nivel: { value: 4 }, defesa: { pda: 0 }, treino: 2 },
        tracos: { tamanho: "med" },
        modificadores: { pericias: { geral: [], semataque: [], ataque: [], resistencia: [], atr: {} } },
        pericias: {
          ladi: { label: "Ladinagem", atributo: "des", treinado: true, pda: true, size: false, outros: 0, condi: 0, bonus: [] },
        },
      },
    },
    system: {
      attributes: { nivel: { value: 4 }, defesa: { pda: -2 }, treino: 2 },
      tracos: { tamanho: "med" },
      atributos: { des: { value: 3, base: 3, racial: 0, bonus: 0 } },
      modificadores: { pericias: { geral: [], semataque: [], ataque: [], resistencia: [], atr: {} } },
      pericias: {
        // halfLevel(2) + DES(3) + treino(2) + armor(-3) + APR(+1) + Cego(-5) = 0 (suppressed acc-2 -2 PDA excluded!)
        ladi: { label: "Ladinagem", atributo: "des", treinado: true, pda: true, size: false, outros: 0, condi: -5, bonus: [], value: 0 },
      },
    },
    items: [
      {
        id: "armor-1",
        name: "Cota de Malha",
        type: "equipamento",
        system: { tipo: "pesada", equipado: true, equipado2: { slot: 1 }, armadura: { value: 6, penalidade: -3 } },
      },
      {
        id: "acc-2",
        name: "Bracelete Pesado",
        type: "equipamento",
        system: { tipo: "acessorio", equipado: true, armadura: { value: 1, penalidade: -2 } },
      },
    ],
    appliedEffects: [ajustadaEffect],
  };

  const applied = {
    changes: [
      { key: "system.pericias.ladi.condi", label: "Cego", value: -5, syntheticBy: "condition-skill-lists" },
    ],
    suppressed: [
      { key: "system.attributes.defesa.pda", effectId: "ef-ajustada", label: "Ajustada", value: "-1", reason: "redirected" },
      { key: "system.attributes.defesa.pda", effectId: null, item: { id: "acc-2", accessory: true }, label: "Bracelete Pesado", value: -2, reason: "not-stacking" },
    ],
    contributions: [
      { path: "system.attributes.defesa.pda", owner: "armor-penalty-reduction:armor-1", label: "Cota de Malha", value: 1, itemId: "armor-1", target: "item-pda" },
    ],
  };

  const bd = buildSkillBreakdown(actor, "ladi", {
    localize,
    settings: { equipmentSlots: false },
    t20cp: { isActive: () => true, applied },
  });

  assert.equal(bd.total, 0);
  assert.equal(bd.groups.find((g) => g.id === "unattributed"), undefined, "zero unattributed residual");
  assert.equal(bd.state, "debuffed", "Cego synthetic condition classifies skill as debuffed");

  const perm = bd.groups.find((g) => g.id === "permanent").entries;
  assert.equal(perm.find((e) => e.label === "Bracelete Pesado"), undefined, "suppressed accessory PDA excluded from permanent");

  const effs = bd.groups.find((g) => g.id === "effects").entries;
  assert.equal(effs.find((e) => e.detail === "PARAGON.Breakdown.ArmorPenaltyReduction").numeric, 1);
  assert.equal(effs.find((e) => e.label === "Cego").numeric, -5);
  assert.equal(effs.find((e) => e.label === "Ajustada"), undefined);
  const supPda = effs.find((e) => e.label === "Bracelete Pesado");
  assert.equal(supPda.superseded, true);
  assert.equal(supPda.detail, "PARAGON.Breakdown.NotStacking");

  // Same effect with a suppressed add -1 and a live temp override -2 on PDA: only add -1 is dropped
  const mixedPdaActor = {
    _source: {
      system: {
        attributes: { nivel: { value: 4 }, defesa: { pda: 0 }, treino: 2 },
        tracos: { tamanho: "med" },
        modificadores: { pericias: { geral: [], semataque: [], ataque: [], resistencia: [], atr: {} } },
        pericias: {
          ladi: { label: "Ladinagem", atributo: "des", treinado: true, pda: true, size: false, outros: 0, condi: 0, bonus: [] },
        },
      },
    },
    system: {
      attributes: { nivel: { value: 4 }, defesa: { pda: -2 }, treino: 2 },
      tracos: { tamanho: "med" },
      atributos: { des: { value: 3, base: 3, racial: 0, bonus: 0 } },
      modificadores: { pericias: { geral: [], semataque: [], ataque: [], resistencia: [], atr: {} } },
      pericias: {
        // halfLevel(2) + des(3) + treino(2) + pda(-2) = 5
        ladi: { label: "Ladinagem", atributo: "des", treinado: true, pda: true, size: false, outros: 0, condi: 0, bonus: [], value: 5 },
      },
    },
    items: [],
    appliedEffects: [{
      id: "ef-pda-mixed",
      name: "Sobrecarga",
      isTemporary: true,
      disabled: false,
      statuses: new Set(),
      changes: [
        { key: "system.attributes.defesa.pda", mode: 2, value: "-1" },
        { key: "system.attributes.defesa.pda", mode: 5, value: "-2" },
      ],
    }],
  };
  const mixedPdaBd = buildSkillBreakdown(mixedPdaActor, "ladi", {
    localize,
    settings: { equipmentSlots: false },
    t20cp: {
      isActive: () => true,
      applied: {
        changes: [],
        suppressed: [
          { key: "system.attributes.defesa.pda", effectId: "ef-pda-mixed", phase: "initial", type: "add", rawValue: "-1", value: -1, reason: "redirected" },
        ],
        contributions: [],
      },
    },
  });
  assert.equal(mixedPdaBd.total, 5);
  assert.equal(mixedPdaBd.state, "debuffed");
  assert.equal(mixedPdaBd.groups.find((g) => g.id === "unattributed"), undefined);
});

test("Skill: applies T20CP non-proficiency skill-value contribution AFTER truncation", () => {
  const actor = {
    _source: {
      system: {
        attributes: { nivel: { value: 1 }, defesa: { pda: 0 }, treino: 2 },
        tracos: { tamanho: "med" },
        modificadores: { pericias: { geral: [], semataque: [], ataque: [], resistencia: [], atr: {} } },
        pericias: {
          atle: { label: "Atletismo", atributo: "for", treinado: false, pda: false, size: false, outros: 0.5, condi: 0, bonus: [] },
        },
      },
    },
    system: {
      attributes: { nivel: { value: 1 }, defesa: { pda: 0 }, treino: 2 },
      tracos: { tamanho: "med" },
      atributos: { for: { value: 0, base: 0, racial: 0, bonus: 0 } },
      modificadores: { pericias: { geral: [], semataque: [], ataque: [], resistencia: [], atr: {} } },
      pericias: {
        // trunc(0 + 0 + 0.5) = 0, then non-proficiency (-2) -> -2 (NOT trunc(0.5 - 2) = -1!)
        atle: { label: "Atletismo", atributo: "for", treinado: false, pda: false, size: false, outros: 0.5, condi: 0, bonus: [], value: -2 },
      },
    },
    items: [],
    appliedEffects: [],
  };

  const applied = {
    changes: [],
    suppressed: [],
    contributions: [
      { path: "system.pericias.atle.bonus", owner: "non-proficiency", label: "Sem proficiência", value: -2, target: "skill-value" },
    ],
  };

  const bd = buildSkillBreakdown(actor, "atle", {
    localize,
    settings: { equipmentSlots: false },
    t20cp: { isActive: () => true, applied },
  });

  assert.equal(bd.total, -2);
  assert.equal(bd.groups.find((g) => g.id === "unattributed"), undefined, "post-truncation non-proficiency leaves zero residual");
  const effs = bd.groups.find((g) => g.id === "effects").entries;
  assert.equal(effs.find((e) => e.label === "Sem proficiência").numeric, -2);

  // Final-phase peer reference reads peer skill's post-truncation non-proficiency contribution
  const peerActor = {
    _source: {
      system: {
        attributes: { nivel: { value: 4 }, defesa: { pda: 0 }, treino: 2 },
        tracos: { tamanho: "med" },
        modificadores: { pericias: { geral: [], semataque: [], ataque: [], resistencia: [], atr: {} } },
        pericias: {
          fort: { label: "Fortitude", atributo: "con", treinado: true, pda: false, size: false, outros: 0, condi: 0, bonus: [] },
          acro: { label: "Acrobacia", atributo: "des", treinado: false, pda: false, size: false, outros: 0, condi: 0, bonus: [] },
        },
      },
    },
    system: {
      attributes: { nivel: { value: 4 }, defesa: { pda: 0 }, treino: 2 },
      tracos: { tamanho: "med" },
      atributos: { con: { value: 2, base: 2, racial: 0, bonus: 0 }, des: { value: 1, base: 1, racial: 0, bonus: 0 } },
      modificadores: { pericias: { geral: [], semataque: [], ataque: [], resistencia: [], atr: {} } },
      pericias: {
        // fort pre-final: halfLevel(2) + con(2) + treino(2) - non-prof(2) = 4; post-final: +3 = 7
        fort: { label: "Fortitude", atributo: "con", treinado: true, pda: false, size: false, outros: 0, condi: 0, bonus: [], value: 7 },
        // acro: halfLevel(2) + des(1) + final(@pericias.fort.value at p10 = 4) = 7
        acro: { label: "Acrobacia", atributo: "des", treinado: false, pda: false, size: false, outros: 0, condi: 0, bonus: [], value: 7 },
      },
    },
    getRollData() {
      return {
        nivel: 4, con: 2, des: 1,
        pericias: { fort: { value: 7, condi: 0 }, acro: { value: 7, condi: 0 } },
      };
    },
    items: [],
    appliedEffects: [
      {
        id: "ef-peer",
        name: "Vigor Ágil",
        isTemporary: false,
        disabled: false,
        statuses: new Set(),
        changes: [{ key: "system.pericias.acro.value", mode: 2, value: "@pericias.fort.value", phase: "final", priority: 10 }],
      },
      {
        id: "ef-fort-late",
        name: "Fortitude Tardia",
        isTemporary: false,
        disabled: false,
        statuses: new Set(),
        changes: [{ key: "system.pericias.fort.value", mode: 2, value: "3", phase: "final", priority: 20 }],
      },
    ],
  };
  const peerBd = buildSkillBreakdown(peerActor, "acro", {
    localize,
    settings: { equipmentSlots: false },
    t20cp: {
      isActive: () => true,
      applied: {
        changes: [],
        suppressed: [],
        contributions: [
          { path: "system.pericias.fort.bonus", owner: "non-proficiency", label: "Sem proficiência", value: -2, target: "skill-value" },
        ],
      },
    },
  });
  assert.equal(peerBd.total, 7);
  assert.equal(peerBd.groups.find((g) => g.id === "unattributed"), undefined);
  assert.equal(peerBd.groups.find((g) => g.id === "effects").entries.find((e) => e.label === "Vigor Ágil").numeric, 4);
});
