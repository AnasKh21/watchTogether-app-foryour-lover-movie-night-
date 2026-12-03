.PHONY: check test typecheck typecheck-web no-html-strings start e2e

check: typecheck typecheck-web no-html-strings test

typecheck:
	npm run typecheck

# The browser side (web/lib, web/*.js, web/games): plain JS checked with JSDoc types from shared/.
typecheck-web:
	npx tsc -p tsconfig.web.json

# The app's pages build the DOM with textContent only (names come from people).
no-html-strings:
	@if grep -rn innerHTML web/; then echo "web/ must not use innerHTML"; exit 1; fi

test:
	npm test

start:
	npm start

e2e:
	npm run e2e
