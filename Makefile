.PHONY: help build typecheck compile test clean install install-local link-local

.DEFAULT_GOAL := build

help:
	@printf "Gambit development targets:\n"
	@printf "  make build          Type-check and run tests\n"
	@printf "  make typecheck      Run TypeScript checks\n"
	@printf "  make test           Run Bun tests\n"
	@printf "  make compile        Build ./gambit native binary\n"
	@printf "  make install        Compile and install to ~/.local/bin\n"
	@printf "  make install-local  Alias for make install\n"
	@printf "  make link-local     Link source checkout with bun link\n"
	@printf "  make clean          Remove compiled artifacts\n"

# Default target: verify the project compiles and tests pass (package.json `build`).
build:
	bun run build

# Run TypeScript checks.
typecheck:
	bun run typecheck

# Compile a self-contained native binary named `gambit`.
compile:
	bun run compile

# Run the test suite.
test:
	bun test

# Remove compiled artifacts.
clean:
	rm -f gambit gambit.exe

# Install the compiled binary locally to ~/.local/bin (or $GAMBIT_BIN_DIR).
install: compile
	./gambit install

# package.json names the same compile-and-install steps `install-local`.
install-local: install

# Link the source project globally via Bun (dev workflow).
link-local:
	bun run link-local
