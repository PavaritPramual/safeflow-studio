#!/bin/sh
# Test the actual crate without changing the parent workspace or its lockfile.
set -eu
cd "$(dirname "$0")"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
cp -R Cargo.toml src tests "$scratch/"
cd "$scratch"
cargo fmt --all -- --check
cargo test --offline -- "$@"
cargo clippy --offline --all-targets -- -D warnings
