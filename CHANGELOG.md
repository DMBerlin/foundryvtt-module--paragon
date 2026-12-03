# Changelog

Todas as mudanças notáveis do módulo **Paragon** são documentadas neste arquivo.

O formato segue [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto adota [Versionamento Semântico](https://semver.org/lang/pt-BR/).

## Unreleased

## v0.1.1 - 2026-12-03

**Compatibilidade:** Foundry VTT (mínimo 14, verificado 14.370) · Tormenta20 (mínimo 1.6.6, verificado 1.6.7)

### Fixed

- Arredondar valores de carga (espaços) para até 2 casas decimais, eliminando artefatos de ponto flutuante (ex.: 17.799999999999997 → 17.8).

## v0.1.0 - 2026-12-03

**Compatibilidade:** Foundry VTT (mínimo 14, verificado 14.370) · Tormenta20 (mínimo 1.6.6, verificado 1.6.7)

### Added

- Ficha alternativa de personagem para Tormenta20 (Foundry VTT v14+) no tema **Clay & Ember**, com alternância por jogador entre modo Janela e Tela Cheia (`Alt+C`).
- Aba **Inventário** em 3 colunas estilo *Pathfinder: Wrath of the Righteous* com resumo do herói, PV/PM responsivos, Paper Doll com drag-and-drop e prévia do token em grade tática pulsante, barra de 10 slots vinculada à hotbar do Foundry, barra de carga e Mochila em Grade/Lista com filtros e moedas.
- Configuração de cliente `hideEquippedInBackpack` (ativada por padrão) para ocultar visualmente da Mochila itens já exibidos no Paper Doll sem alterar carga nem contagem total.
- Card de detalhamento de itens no hover fixável e rolável (`T` ou clique do meio) com suporte a armas, equipamentos, consumíveis, tesouros, poderes, magias e chips de aprimoramentos, materiais especiais, encantamentos, inovações e maldições do Tormenta20 `1.6.7`.
- Menu de contexto nativo do Foundry v14 tematizado em Clay & Ember (`Equipar`/`Desequipar`, `Usar / Rolar`, `Mostrar no chat`, `Editar`, `Duplicar` e `Excluir`/`Excluir pilha`).
- Aba **Combate** com PV/PM/Defesa, Resistências & Iniciativa, Armas & Ataques, painel de **Condições** (com proteção contra remoção acidental de efeitos externos/sustentados) e Efeitos Ativos.
- Editor nativo `DialogV2` para **Resistências a Dano** (RD, exceção, imunidade, vulnerabilidade e por dado) em *Outras Características*, além de integração com `TraitSelector` e `ResourceConfig` do Tormenta20.
- Abas **Perícias** (grade em 2 colunas, busca ao vivo, filtro de treinadas, modo edição e criação/remoção de Ofícios), **Poderes** (agrupados por tipo com filtros dinâmicos) e **Grimório** (agrupado por círculo, card de CD Magia, sincronização de atributo-chave e filtro de magias preparadas).
- Aba **Biografia & Diário** com editores `<prose-mirror>` nativos do Foundry v14 para Biografia, Entrada de Diário, 4 Cadernos com abas e Anotações Rápidas, com proteção contra perda de rascunhos e detecção de conflito concorrente.
