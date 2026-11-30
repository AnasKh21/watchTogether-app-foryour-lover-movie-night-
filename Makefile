.PHONY: check test typecheck start e2e

check: typecheck test

typecheck:
	npm run typecheck

test:
	npm test

start:
	npm start

e2e:
	npm run e2e
