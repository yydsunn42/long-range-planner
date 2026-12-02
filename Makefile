.PHONY: build check test

build:
	python3 scripts/build.py

check:
	python3 scripts/build.py --check
	node --check main.js
	@set -e; for suite in tests/*.cjs; do node "$$suite"; done
	@set -e; for suite in tests/*.py; do [ ! -f "$$suite" ] || python3 -B "$$suite"; done

test: build
	$(MAKE) check

ifneq ($(wildcard scripts/release.py),)
.PHONY: release-preview
release-preview:
	python3 scripts/release.py
endif
