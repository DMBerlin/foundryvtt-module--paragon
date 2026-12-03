# Paragon

Ficha alternativa de personagem para **Tormenta20** no **Foundry VTT v14+**, inspirada em CRPGs como *Pathfinder: Wrath of the Righteous*, com estética **Clay & Ember** (alinhada ao módulo [Lorekeeper](https://github.com/DMBerlin/foundryvtt-module--lorekeeper)) e alternância individual entre modo **Janela** e **Tela Cheia** (`Alt+C`).

## Instalação no Foundry VTT

No gerenciador de módulos do Foundry VTT (**Add-on Modules → Install Module**), cole a URL do manifesto abaixo em **Manifest URL**:

```text
https://github.com/DMBerlin/foundryvtt-module--paragon/releases/latest/download/module.json
```

### Compatibilidade
- **Foundry VTT:** v14+ (verificado em `14.370`)
- **Sistema:** [Tormenta20](https://foundryvtt.com/packages/tormenta20) `1.6.6`+ (verificado em `1.6.7`)

## Destaques

- **Inventário em 3 Colunas (WotR):**
  - **Coluna 1 (Herói):** retrato, atributos com rolagem rápida, classes, PV/PM responsivos, card de ataque principal, Defesa & Resistências, Outras Características (com editor nativo `DialogV2` de **Resistências a Dano** e `TraitSelector`) e Proficiências.
  - **Coluna 2 (Equipamento):** Paper Doll com drag-and-drop, prévia do token em grade tática pulsante, barra de 10 slots sincronizada com a hotbar do Foundry e barra de Carga.
  - **Coluna 3 (Mochila):** alternância Grade / Lista, filtros por categoria, moedas e opção de cliente para ocultar visualmente itens já exibidos no Paper Doll.
- **Tooltips Ricos & Aprimoramentos:** hover detalhado fixável/rolável (`T` ou clique do meio) com chips de materiais especiais, melhorias, encantamentos, inovações e maldições do Tormenta20 `1.6.7`.
- **Menu de Contexto v14 (Clay & Ember):** clique direito em qualquer item para Equipar/Desequipar, Usar/Rolar, Mostrar no chat, Editar, Duplicar ou Excluir.
- **Combate:** PV/PM/Defesa, Resistências & Iniciativa, Armas & Ataques, painel de **Condições** (com proteção contra remoção acidental de efeitos externos/sustentados) e Efeitos Ativos.
- **Perícias, Poderes & Grimório:** busca ao vivo em tempo real, criação/exclusão de Ofícios, filtros dinâmicos de poderes, card de CD Magia com sincronização e filtro de magias preparadas.
- **Biografia & Diário:** editores `<prose-mirror>` nativos do Foundry v14 para Biografia, Entrada de Diário, 4 Cadernos com abas e Anotações Rápidas.

## Desenvolvimento Local

```bash
make check    # Valida module.json, arquivos declarados, chaves i18n, templates e sintaxe JS
make package  # Gera e verifica dist/module.zip e dist/module.json para GitHub Release
make link     # Cria symlink no Foundry local para desenvolvimento com F5
```

## Licença

Distribuído sob a licença [MIT](LICENSE).
