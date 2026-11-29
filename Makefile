.PHONY: check test typecheck start

check: typecheck test

typecheck:
	npm run typecheck

test:
	npm test

start:
	npm start
