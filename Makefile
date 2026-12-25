# An instance on this machine. Needs Docker with Compose, and openssl for the first run.

.DEFAULT_GOAL := help

.PHONY: help up down logs

help: ## list the targets
	@awk -F ':.*## ' '/^[a-z-]+:.*## / { printf "  %-10s %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

# Fresh secrets go into the empty lines of the copy; an existing .env is never touched.
.env:
	@umask 077; awk '/^(BETTER_AUTH_SECRET|ANALYTICS_SALT|POSTGRES_PASSWORD|S3_SECRET_ACCESS_KEY)=$$/ { "openssl rand -hex 32" | getline value; close("openssl rand -hex 32"); if (value == "") exit 1; $$0 = $$0 value; value = "" } { print }' .env.example > .env.new && mv .env.new .env
	@echo "Created .env with fresh secrets"

up: .env ## build and start the instance, or apply a changed .env or a new version
	docker compose up -d --build --wait
	@echo "The instance is up: $$(sed -n 's/^BETTER_AUTH_URL=//p' .env)"

down: ## stop the instance; the data stays
	docker compose down

logs: ## follow the application's log
	docker compose logs -f app
