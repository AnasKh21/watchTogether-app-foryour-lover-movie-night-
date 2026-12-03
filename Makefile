.PHONY: check test typecheck typecheck-web start e2e

check: typecheck typecheck-web test

typecheck:
	npm run typecheck

# The browser modules (web/lib): plain JS checked with JSDoc types from shared/.
typecheck-web:
	npx tsc -p tsconfig.web.json

test:
	npm test

start:
	npm start

e2e:
	npm run e2e
