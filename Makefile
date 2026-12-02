MODULE_ID    := paragon
FOUNDRY_DATA ?= $(HOME)/Library/Application Support/FoundryVTT/Data
MODULE_LINK  := $(FOUNDRY_DATA)/modules/$(MODULE_ID)

.DEFAULT_GOAL := help

.PHONY: help link unlink check

help: ## Mostra os alvos disponíveis
	@grep -E '^[a-zA-Z_-]+:.*## ' $(MAKEFILE_LIST) | \
		awk 'BEGIN {FS = ":.*## "}; {printf "  %-10s %s\n", $$1, $$2}'

link: ## Cria symlink deste worktree em FoundryVTT/Data/modules/paragon
	@test -d "$(FOUNDRY_DATA)/modules" || { echo "Pasta não encontrada: $(FOUNDRY_DATA)/modules"; exit 1; }
	@if [ -e "$(MODULE_LINK)" ] && [ ! -L "$(MODULE_LINK)" ]; then \
		echo "Já existe uma pasta real em $(MODULE_LINK); remova-a antes."; exit 1; fi
	@ln -sfn "$(CURDIR)" "$(MODULE_LINK)"
	@echo "Ligado: $(MODULE_LINK) -> $(CURDIR)"

unlink: ## Remove o symlink do Foundry local
	@if [ -L "$(MODULE_LINK)" ]; then rm "$(MODULE_LINK)"; echo "Symlink removido."; fi

check: ## Valida sintaxe JS e JSON do módulo
	@node -e 'JSON.parse(require("fs").readFileSync("module.json","utf8")); JSON.parse(require("fs").readFileSync("lang/pt-BR.json","utf8")); console.log("JSON OK");'
	@for f in $$(find scripts -name '*.mjs'); do node --check "$$f" || exit 1; done && echo "JS OK"
