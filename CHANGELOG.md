# Changelog

Todas as mudanças notáveis do módulo **Paragon** são documentadas neste arquivo.

O formato segue [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/) e o projeto adota [Versionamento Semântico](https://semver.org/lang/pt-BR/).

## Unreleased

## v0.9.0 - 2026-12-14

**Compatibilidade:** Foundry VTT (mínimo 14, verificado 14.370) · Tormenta20 (mínimo 1.6.6, verificado 1.6.7)

### Added

- **Detalhamento visual de Perícias:** recibo interativo no hover (fixável com clique do meio ou `T`, preservando o clique esquerdo para rolagem) sobre os totais de perícias nas abas Perícias, Resumo e Combate, detalhando ½ nível, atributo-chave, treino, tamanho, penalidade de armadura, modificadores globais e efeitos ativos com indicadores de fortalecimento/penalidade.
- **Detalhamento visual de Itens (estilo BG3):** cartão rico no hover e modo fixável ao vivo (`T` ou clique do meio) para equipamentos, armas, consumíveis e tesouros, destacando valores finais efetivos (com suporte a `_source` e `armor-penalty-reduction` do `t20-community-patches`), lista de aprimoramentos/encantamentos/efeitos ativos e on-use, diagnósticos de configuração e fatos econômicos.
- **Integração com a API pública do `t20-community-patches` (`apiVersion: 1`):** adaptador defensivo `scripts/t20cp.mjs` consumindo `isActive`, `setting` e snapshots de `appliedChanges` nos detalhamentos de Defesa, CD de Magias e Perícias (evitando dupla contagem de `Caído`, acessórios suprimidos, PDA e `Fortalecimento Arcano`) e delegando a detecção de patches nos tooltips e no `skill-picker`.

### Fixed

- **Tooltips de itens:** corrigidas referências indefinidas em `item-breakdown.mjs` e `stat-breakdown.mjs` com patches do T20CP ativos e ancorado o selo `Equipada` no canto superior direito para alinhamento consistente em nomes longos.

## v0.8.0 - 2026-12-13

**Compatibilidade:** Foundry VTT (mínimo 14, verificado 14.370) · Tormenta20 (mínimo 1.6.6, verificado 1.6.7)

### Added

- **Detalhamento visual de Defesa, CD de Magias e Atributos:** recibo rico no hover (fixável ao vivo com clique do meio ou `T`, ou clique em Defesa/CD) listando base, racial, equipamentos e efeitos ativos nomeados com indicadores visuais de fortalecimento/penalidade, preservando o clique esquerdo nos atributos para rolagem.

### Removed

- **Bordas coloridas por classificação nos tooltips de itens:** removidas as variações de cor por classificação (`is-tier-*`) nos cartões de tooltip de itens.

## v0.7.0 - 2026-12-10

**Compatibilidade:** Foundry VTT (mínimo 14, verificado 14.370) · Tormenta20 (mínimo 1.6.6, verificado 1.6.7)

### Changed

- **Efeitos Ativos na Cena (aba Combate):** chips substituídos pelo mesmo estilo de cartão (`.paragon-effect-card`) da aba **Efeitos Ativos**, exibindo ícone, tags de duração/sustentado, origem e modificadores com clique em toda a área do cartão para focar o efeito e proteção contra quebra de textos longos.

## v0.6.0 - 2026-12-05

**Compatibilidade:** Foundry VTT (mínimo 14, verificado 14.370) · Tormenta20 (mínimo 1.6.6, verificado 1.6.7)

### Added

- **Barra unificada de Experiência e Nível (estilo WotR):** seção dedicada logo abaixo do nome do personagem exibindo `Experiência`, `Nível X` e o progresso dentro da faixa do nível atual (com piso e teto fixos por nível, clamp automático ao mínimo em edições, limite visual de `99%` antes de atingir o próximo nível e destaque de *Subir de nível*). Quando a configuração **Avanço por Marcos** (`tormenta20.disableExperience`) está ativa no mundo, a barra permanece preenchida em modo somente leitura com o selo **Marcos**.

### Fixed

- Removidos os chips residuais de efeitos ativos que apareciam soltos no rodapé do painel de Proficiências na aba Resumo.
- Corrigido o flash de borda claro ao perder o foco (blur) nos campos de busca, causado pela transição padrão de outline-color do Foundry v14.

## v0.5.0 - 2026-12-04

**Compatibilidade:** Foundry VTT (mínimo 14, verificado 14.370) · Tormenta20 (mínimo 1.6.6, verificado 1.6.7)

### Added

- **Tooltips fixados arrastáveis e com botão de fechar:** pressionar `T` ou usar o clique do meio em qualquer tooltip de item, poder, magia ou efeito cria um card flutuante independente do Paragon (sem auto-dismiss do Foundry ao arrastar ou mover o mouse), arrastável pelo cabeçalho com *clamp* na viewport, largura estável, empilhamento (`z-index`), botão de fechar (`×`), atalho `Esc` com restauração de foco e fechamento automático junto com a ficha.
- **Magias Favoritas para conjuradores não preparadores:** classes que não preparam magias ganham botão de estrela (`★`) nos cards de magia (persistido na flag `paragon.favoriteSpells` com gravação serializada por ator), bandeja rápida **Magias Favoritas** ao lado de **CD Magia** e filtro **Favoritas** na barra do Grimório com estados vazios dedicados.

## v0.4.0 - 2026-12-04

**Compatibilidade:** Foundry VTT (mínimo 14, verificado 14.370) · Tormenta20 (mínimo 1.6.6, verificado 1.6.7)

### Added

- **Busca ao vivo em Condições (aba Combate):** campo de busca com normalização de acentos e estado vazio acessível (`aria-live="polite"`) acima da grade de condições.
- **Cartões de Emblema (`Defesa` e `CD Magia`):** cartões verticais com marcas d'água SVG sutis (escudo heráldico para Defesa em Combate; círculo arcano para CD Magia no Grimório), alinhados em altura às suas respectivas seções.

### Changed

- **Aba Resumo:** removidos o atalho redundante de Efeitos e o recuo/linha indevido acima de Proficiências; criada seção dedicada **Perícias** com cabeçalho editorial; ícone de perícia treinada alterado de estrela para check circular (`fa-circle-check`).
- **Aba Combate:** seção *Qualidades Marciais* substituída por **Resistências** (exibindo apenas Fortitude, Reflexos e Vontade) ao lado do novo cartão de **Defesa**.
- **Aba Grimório:** cartão de **CD Magia** movido para a mesma linha de **Magias Preparadas** (título sempre acima dos ícones ou do placeholder `Nenhuma preparada`), com botão de sincronizar simétrico (`1.45rem`), botões de círculo padronizados com os filtros da barra e ícone de camadas (`fa-layer-group`) para *Todos*.
- **Barras de busca e filtros padronizados:** mesma altura, espaçamento e centralização de conteúdo em Grimório, Poderes, Efeitos e Perícias, removendo os contadores redundantes dos filtros de Efeitos.

### Fixed

- Destaque de foco das barras de busca transferido para a moldura externa (`.paragon-search-box:focus-within`) com anel suave em Clay & Ember, evitando colisão visual com o texto digitado.

## v0.3.0 - 2026-12-03

**Compatibilidade:** Foundry VTT (mínimo 14, verificado 14.370) · Tormenta20 (mínimo 1.6.6, verificado 1.6.7)

### Changed

- **Manchas de sangue dinâmicas sobre o token:** camada de sangue movida para cima do token (acompanhando *shake*, escala, proporção retangular da célula e transparência de `invisível`), com 1 a 13 respingos orgânicos proporcionais aos PV perdidos, posições aleatórias estáveis por sessão e vazamento contido além da fronteira da célula.
- **Ataques & Armas em Combate:** exibe apenas armas equipadas (sem a badge redundante `Equipada`), com ação dedicada `Desequipar` que evita alternar empunhadura de armas *Adaptáveis* ou desequipar a mão secundária.
- **Ordem das sub-abas de Personagem:** reorganizadas para `Resumo · Combate · Grimório · Poderes · Efeitos`.

### Fixed

- Removido o piscar da borda externa do `<prose-mirror>` ao clicar em **Editar** ou **Salvar** nos textos do diário, mantendo destaque de foco acessível via teclado na superfície editável e na barra de ferramentas.

## v0.2.0 - 2026-12-03

**Compatibilidade:** Foundry VTT (mínimo 14, verificado 14.370) · Tormenta20 (mínimo 1.6.6, verificado 1.6.7)

### Added

- **Layout WotR v2 (Coluna do Herói persistente & navegação em 2 níveis):** barra principal reorganizada em `Inventário`, `Personagem` (com sub-abas `Resumo`, `Combate`, `Efeitos`, `Poderes` e `Grimório` compartilhando a Coluna do Herói persistente) e `Biografia` em largura total.
- **Aba Resumo & Combate Marcial:** nova aba `Resumo` reunindo Outras Características, Resistências a Dano, Proficiências e Perícias em 2 colunas, liberando a aba `Combate` para foco marcial em 2 colunas sem duplicações.
- **Poderes & Grimório em tiles estilo WotR:** grade recolhível de 2–3 colunas em `Poderes`, medalhões circulares de círculo (`★` e `1`–`5`) em `Grimório`, bandeja rápida de Magias Preparadas e arraste nativo (`item.toDragData()`) para a hotbar do Foundry.
- **Aba Biografia em 3 zonas (Retrato de Corpo Inteiro + Master-Detail):** coluna de retrato de corpo inteiro (`fullBodyArt` com seletor, reset e fallback encadeado), barra lateral de entradas (`Biografia`, `Diário de Campanha`, `Cadernos 1–4` respeitando `disableJournal` e `Anotações Rápidas`) e painel amplo de editor único com proteção de rascunhos e gravações concorrentes.
- **Sistema de Efeitos em 3 camadas (Tormenta20 1.6.7):** modelo unificado (`scripts/effects.mjs`) alimentando o palco do token, a faixa de efeitos ativos/sustentados em `Combate` e a aba dedicada `Efeitos` em 4 seções (`Ativos`, `Efeitos de Uso`, `Passivos`, `Inativos`) com `Sempre Aplicar`, `ActiveEffectWizard`, chips humanizados de modificadores/dano e botão `Fim de Cena` restrito ao Mestre.
- **Palco do Token Dinâmico:** feedback visual de PV (ferimentos, pulso, shake e números flutuantes), dessaturação progressiva do token por PM, trilha de condições/efeitos ativos com tooltips nativos e atalho prioritário `T` para fixar tooltips.
- **Ordenação não destrutiva da Mochila:** seletor de ordenação na Mochila, ocultando automaticamente a opção `Equipados primeiro` quando `hideEquippedInBackpack` estiver ativo.

### Fixed

- Normalização de margem e altura uniforme nos cards em grade de Poderes e Magias, corrigindo diferença de dimensão no último item da lista.
- Estabilização das barras de busca filtradas, scrollbars em janelas estreitas e respeito a `[hidden]` em contêineres grid/flex.
- Refinamento do highlight de foco nos títulos editáveis de cadernos e do hover compacto nos botões da barra do `<prose-mirror>`.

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
