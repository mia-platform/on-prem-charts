SHELL := bash
.SHELLFLAGS := -eu -o pipefail -c
MAKEFLAGS += --no-builtin-rules --no-print-directory

.DEFAULT_GOAL := help

MIGRATIONS_DIR    ?= migrations
MIGRATION_SQL     := $(MIGRATIONS_DIR)/migration.sql
MIGRATION_MONGOSH := $(MIGRATIONS_DIR)/migration.mongosh.js
MONGOSH_ROLLBACK  := $(MIGRATIONS_DIR)/migration.mongosh.rollback.js
MIGRATION_LOG     ?= $(MIGRATIONS_DIR)/migration.log
BACKUP_DIR        ?= .bck
# ENV_FILE=.env.<env> loads that file first; ./.env still fills in what it leaves unset
ENV_FILE          ?=

NODE := node $(if $(ENV_FILE),--env-file=$(ENV_FILE))

# $(call require,<command>) fails with a readable message when a tool is missing
require = $(if $(shell command -v $(1) 2>/dev/null),,$(error '$(1)' is required but not installed))

# $(call mongosh,<file>) runs a script on the Console MongoDB. CONSOLE_MONGODB_URL is
# resolved as the node commands do: the environment, then ENV_FILE, then ./.env
define mongosh
url="$$($(NODE) -e 'try { process.loadEnvFile() } catch {}; process.stdout.write(process.env.CONSOLE_MONGODB_URL ?? "")')"; \
	if [ -z "$$url" ]; then echo 'missing: CONSOLE_MONGODB_URL' >&2; exit 1; fi; \
	mongosh "$$url" --quiet --file $(1)
endef

help: ## Show this help
	@awk 'BEGIN { FS = ":.*## " } \
		/^[a-zA-Z0-9_-]+:.*## / { printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2 } \
		/^## / { printf "\n\033[1m%s\033[0m\n", substr($$0, 4) }' $(MAKEFILE_LIST)
.PHONY: help

## Migration (connections from .env, or ENV_FILE=<file>: CONSOLE_MONGODB_URL, RBAC_MANAGEMENT_POSTGRES_URL, KEYCLOAK_URL, KEYCLOAK_REALM, KEYCLOAK_CLIENT_ID, KEYCLOAK_CLIENT_SECRET, USERS_ISS, SA_ISS)

migration: ## Generate the migrations in migrations/, reading both databases
	$(call require,node)
	@mkdir -p $(MIGRATIONS_DIR)
	$(NODE) src/main.ts migration \
		--out-dir $(MIGRATIONS_DIR) \
		$(ARGS) \
		2> $(MIGRATION_LOG) \
		|| { cat $(MIGRATION_LOG); exit 1; }
	@grep -v -e '\] skip:' -e '\] read ' $(MIGRATION_LOG)
.PHONY: migration

apply: ## Apply $(MIGRATION_SQL), then the MongoDB backfill (DRY_RUN=1: SQL rolled back, MongoDB skipped)
	@$(MAKE) apply-sql
	@$(if $(DRY_RUN),echo 'dry run: MongoDB backfill skipped',$(MAKE) apply-mongo)
.PHONY: apply

apply-sql: ## Apply $(MIGRATION_SQL) to rbac-management only (DRY_RUN=1 rolls it back)
	$(call require,node)
	$(NODE) src/main.ts apply --sql $(MIGRATION_SQL) $(if $(DRY_RUN),--dry-run) $(ARGS)
.PHONY: apply-sql

apply-mongo: ## Apply $(MIGRATION_MONGOSH) to the Console MongoDB only (safe to run again)
	$(call require,node)
	$(call require,mongosh)
	@$(call mongosh,$(MIGRATION_MONGOSH))
.PHONY: apply-mongo

backup: ## Dump to .bck/ every collection and table the migrations may touch (ONLY=mongo|postgres)
	$(call require,node)
	$(NODE) src/main.ts backup --backup-dir $(BACKUP_DIR) $(if $(ONLY),--only $(ONLY)) $(ARGS)
.PHONY: backup

restore: ## Restore the latest backup (FROM=<dir>, ONLY=mongo|postgres); a dry run unless YES=1
	$(call require,node)
	$(NODE) src/main.ts restore --backup-dir $(BACKUP_DIR) $(if $(FROM),--from $(FROM)) $(if $(ONLY),--only $(ONLY)) $(if $(YES),--yes) $(ARGS)
.PHONY: restore

## Rollback

rollback-sql: ## Restore rbac-management from the latest backup (FROM=<dir>); a dry run unless YES=1
	@$(MAKE) restore ONLY=postgres
.PHONY: rollback-sql

rollback-mongo: ## Undo the MongoDB backfill with $(MONGOSH_ROLLBACK)
	$(call require,node)
	$(call require,mongosh)
	@$(call mongosh,$(MONGOSH_ROLLBACK))
.PHONY: rollback-mongo

clean: ## Remove the generated migrations
	rm -rf $(MIGRATIONS_DIR)
.PHONY: clean
