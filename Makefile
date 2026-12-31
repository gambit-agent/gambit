.PHONY: help check test build install clean

.DEFAULT_GOAL := check

help:
	@printf "Gambit development targets:\n"
	@printf "  make check     Check types, rules and tests\n"
	@printf "  make test      Run the tests\n"
	@printf "  make build     Build out/gambit\n"
	@printf "  make install   Build and copy it to ~/.local/bin (or GAMBIT_BIN_DIR)\n"
	@printf "  make clean     Remove out/\n"

check:
	blood check
	blood lint
	blood test

test:
	blood test

# Stands in for clang: most functions become small, and the hot ones stay fast. See docs/architecture.md.
# Blood asks a compiler only once who it is, so there is one for each list and each change of the helper.
TUNE = $(CURDIR)/out/tune-$(shell cat blood/tune/*.blood blood/tune/functions.txt | cksum | cut -d ' ' -f 1)-clang

build:
	mkdir -p out
	blood build gambit.tune.main --release -o "$(TUNE)"
	GAMBIT_CLANG="$${GAMBIT_CLANG:-$$BLOOD_CC}" BLOOD_CC="$(TUNE)" blood build gambit.app.main --release -o out/gambit

install: build
	./out/gambit install

clean:
	rm -rf out
