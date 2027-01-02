#!/bin/sh
# Test the actual crate without changing the parent workspace or its lockfile.
set -eu
cd "$(dirname "$0")"
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
# Keep the compile-time paths of the independent J2 inputs intact.
crate="$scratch/packages/automata-core"
models="docs/experiments/0.3.0/core/models"
mkdir -p "$crate/docs/evidence" "$scratch/$models"
cp -R Cargo.toml src tests examples "$crate/"
cp -R docs/evidence/a02 "$crate/docs/evidence/"
cp -R ../../docs/experiments/0.4.0 "$scratch/docs/experiments/"
for name in BASE TIME KEY; do
    cp "../../$models/$name.json" "$scratch/$models/"
done
cd "$crate"
cargo fmt --all -- --check
cargo test --offline -- "$@"
cargo clippy --offline --all-targets -- -D warnings
