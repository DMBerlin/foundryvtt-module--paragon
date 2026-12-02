# Paragon — PRD & Arquitetura

## 1. Objetivo

Substituir integralmente a ficha padrão de personagem do sistema **Tormenta20 (`1.6.6`–`1.6.7`)** no
**Foundry VTT v14** por uma experiência de CRPG inspirada em *Pathfinder: Wrath of the Righteous*:

- **Substituição completa:** edição, rolagem, inventário, drag & drop, poderes, grimório, efeitos
  ativos e diário — sem exigir troca de ficha durante a campanha.
- **Modo de exibição por jogador:** abre em **janela** por padrão, com opção nas configurações do
  cliente (`displayMode`: `windowed` | `fullscreen`) e botão rápido no cabeçalho, seguindo o padrão
  do `lorekeeper`.
- **Identidade visual:** tema **Clay & Ember** (`#140e0c` → `#1d1211` → `#4b1a18`, ouro pálido
  `#f3d796`, texto `#efe6d8`, `Cinzel` + `Signika`).

## 2. Arquitetura Técnica

- **Classe:** `ParagonCharacterSheet` estendendo
  `HandlebarsApplicationMixin(foundry.applications.sheets.ActorSheetV2)`.
- **Registro:** `foundry.documents.collections.Actors.registerSheet("paragon", ParagonCharacterSheet, { types: ["character"], makeDefault: false })`.
- **Regras nativas:** toda rolagem delega aos métodos oficiais do `tormenta20` (`actor.rollAtributo`,
  `actor.rollPericia`, `item.roll`, `item.rollAttack`, `item.rollDamage`, `actor.descanso`),
  preservando diálogos de aprimoramento e compatibilidade com módulos da mesa.
- **Arte *Full-Body*:** armazenada em `flags.paragon.fullBodyArt` (padrão `960×1280` WebP RGBA),
  com *fallback* para `actor.img`.

## 3. Paridade Funcional (T20 1.6.7)

1. **Cabeçalho & Recursos:** Nome, Raça, Origem, Classes/Nível, Divindade, Tamanho, Deslocamento,
   PV/PM (atual, máx, temp), Recursos Extras e Descanso.
2. **Palco Central (*WotR*):** Arte *full-body* + *Paper Doll* (Mão Principal, Mão Secundária,
   Armadura, Escudo e até 4 itens vestidos).
3. **Combate & Atributos:** 6 Atributos, Defesa detalhada, Ataques, Resistências (`Fort`/`Ref`/`Von`),
   Modificadores globais e Efeitos Ativos (`ActiveEffects`).
4. **Perícias:** Perícias padrão + Ofícios customizados, treinado, atributo-base, filtro e rolagem.
5. **Inventário & Carga:** Armas, Equipamentos, Consumíveis, Tesouros, Espaços/Sobrecarga, moedas
   (`T$`, `TO`, `TC`), CRUD de itens e Drag & Drop.
6. **Poderes & Traços:** Poderes por categoria, Proficiências, Resistências/Imunidades e Sentidos.
7. **Grimório:** Magias por círculo (1º–5º), CD, atributo-chave, custo em PM e aprimoramentos.
8. **Biografia & Diário:** Campos HTML (`biography.value`, `biography.public`, `diario` 1–5) via
   `<prose-mirror>`.

## 4. Marcos de Entrega

- **M1 — Fundação & Combate:** Shell `ActorSheetV2`, tema *Clay & Ember*, Janela/Fullscreen,
  Cabeçalho (PV/PM/Descanso), Atributos e Aba Combate.
- **M2 — Palco *WotR* & Inventário:** Arte *full-body*, *Paper Doll*, Inventário completo e Drag & Drop.
- **M3 — Perícias, Poderes, Grimório & Efeitos:** Perícias + Ofícios, Grimório, Poderes/Traços e
  `ActiveEffects`.
- **M4 — Biografia, Polimento & Release:** Diário/Bio (`ProseMirror`), Modificadores globais,
  responsividade (`1366×768`+), atalho de teclado e release ZIP.
