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

build:
	mkdir -p out
	blood build gambit.app.main --release -o out/gambit

install: build
	./out/gambit install

clean:
	rm -rf out
