# Diretrizes para Agentes de IA (`AGENTS.md`) — Paragon

Este documento orienta qualquer agente de IA (Gemini, Claude, Copilot, Cursor, etc.) a desenvolver, corrigir bugs e publicar releases no módulo **Paragon** para **Foundry VTT v14+** e **Tormenta20 (`1.6.6+`)**.

---

## 1. Visão & Integridade Conceitual

- **Projeto:** **Paragon** (`id: "paragon"`, repositório `DMBerlin/foundryvtt-module--paragon`).
- **O que é:** Uma **ficha alternativa de personagem para Tormenta20 (Foundry VTT v14+)**, inspirada em CRPGs como *Pathfinder: Wrath of the Righteous* (layout de Inventário em 3 colunas com Paper Doll e prévia do token em grade tática), no tema **Clay & Ember** (alinhado ao módulo `lorekeeper`), com alternância por jogador entre modo Janela e Tela Cheia (`Alt+C`).
- **Stack:** **Vanilla ES Modules (`.mjs`) + CSS puro + Handlebars (`.hbs`)** — zero bundler, zero build step.

---

## 2. Arquitetura Técnica (Foundry VTT v14+ & Tormenta20 1.6.x)

- **Sheet Principal (`scripts/sheets/paragon-sheet.mjs`):** `ParagonCharacterSheet` estende `HandlebarsApplicationMixin(ActorSheetV2)` com 6 abas (`inventory`, `combat`, `skills`, `powers`, `spells`, `biography`).
- **Tooltips Ricos (`scripts/tooltip.mjs`):** cards no hover fixáveis/roláveis (`T` ou clique do meio) para armas, equipamentos, consumíveis, tesouros, poderes e magias, exibindo métricas, propriedades e chips de aprimoramentos/materiais/encantamentos/inovações/maldições do Tormenta20 `1.6.7`.
- **Menu de Contexto (`foundry.applications.ux.ContextMenu` v14):** vinculado uma única vez em `_onFirstRender` em `[data-item-id]`, com classe `paragon-context-menu` (tema Clay & Ember), ações dinâmicas via `label`/`visible`/`onClick` e helper local `#sendItemToChat` (evitando bugs de `ItemT20#displayCard`).
- **ProseMirror (`<prose-mirror>` nativo v14):** na aba Biografia & Diário, preserva layout flex nativo do `foundry2.css`, delega `<secret-block>` para `_onRevealSecret`, adia rerenders enquanto há editor aberto e detecta conflitos concorrentes via baselines duplos (`raw` + `serialized`).
- **Configurações de Cliente (`scripts/paragon.mjs`):**
  - `displayMode` (`windowed` | `fullscreen`);
  - `hideEquippedInBackpack` (`true` por padrão — estritamente cosmético, ocultando apenas IDs renderizados no Paper Doll sem alterar carga nem contagem total).
- **Localização (`lang/pt-BR.json`):** `module.json` mapeia `"en"` e `"pt-BR"` para `lang/pt-BR.json` (espelhando o Tormenta20). Todas as chaves `PARAGON.*` usadas em `scripts/` e `templates/` são validadas automaticamente por `make check`.

---

## 3. Mapa de Arquivos

```text
├── module.json                  # Manifesto Foundry v14+ (Tormenta20 1.6.6+)
├── CHANGELOG.md                 # Keep a Changelog + SemVer (gerenciado por tools/changelog.mjs)
├── Makefile                     # Validação, package, bundle, symlink e deploy local
├── LICENSE                      # MIT
├── README.md                    # Documentação e instalação via manifesto público
├── AGENTS.md                    # Este guia operacional
├── .github/
│   ├── workflows/               # CI (push/PR) e Release (tag vX.Y.Z -> GitHub Release)
│   └── skills/                  # Skills do repositório (commit, release)
├── tools/
│   ├── changelog.mjs            # CLI para Unreleased, SemVer, release e notas
│   ├── check.mjs                # Validação estática (manifesto, arquivos, chaves i18n, templates)
│   └── package.sh               # Empacota dist/module.zip e dist/module.json para Release
├── lang/pt-BR.json              # Traduções PT-BR
├── scripts/
│   ├── constants.mjs            # MODULE_ID, SETTINGS, TABS, filtros e constantes T20
│   ├── paragon.mjs              # Hooks init/collapseSidebar/renderHotbar, settings e keybinding
│   ├── tooltip.mjs              # Builder HTML dos tooltips ricos e upgrades T20 1.6.7
│   └── sheets/paragon-sheet.mjs # ParagonCharacterSheet (ActorSheetV2)
├── templates/paragon-sheet.hbs  # Template principal das 6 abas
└── styles/paragon.css           # Tema Clay & Ember e layouts responsivos
```

---

## 4. Fluxo de Desenvolvimento, Foundry Local & Validação

Este repositório usa **Git `bare` + `worktrees`** (`.bare/` + `.git` + worktrees irmãos como `main/`, `feat-*/`).

- `make check` — roda `tools/check.mjs` e `node --check` em todos os `.mjs`. **Obrigatório passar com 0 erros antes de qualquer commit.**
- `make package` — gera e valida `dist/module.zip` e `dist/module.json` para GitHub Release.
- `make link` — cria symlink do worktree atual direto em `~/Library/Application Support/FoundryVTT/Data/modules/paragon` para reload instantâneo com `F5`.
- `make deploy` — gera bundle limpo em `dist/paragon/` + `dist/paragon.zip` e aponta o symlink do Foundry local para o bundle.

---

## 5. Skills do Repositório (`.github/skills/`)

Todo agente deve consultar e respeitar as skills registradas em `.github/skills/<nome>/SKILL.md`:

1. **`commit`** ([`.github/skills/commit/SKILL.md`](.github/skills/commit/SKILL.md)):
   - Commits atômicos, padrão *Conventional Commits*, mensagem em **linha única** e **estritamente sem `--trailer`**.
2. **`release`** ([`.github/skills/release/SKILL.md`](.github/skills/release/SKILL.md)):
   - Corta versão SemVer em `CHANGELOG.md` e `module.json` (`tools/changelog.mjs`), valida com `make package` e `make check`, cria tag assinada `vX.Y.Z`, faz `git push --atomic origin main vX.Y.Z` e acompanha `.github/workflows/release.yml` até `releases/latest/download/module.json` servir a nova versão.
