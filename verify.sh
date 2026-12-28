#!/usr/bin/env bash
set -e

export TMPDIR=/tmp
export BUN_TMPDIR=/tmp
export NODE_OPTIONS="--max-old-space-size=4096"
export KNIP_DISABLE_RAW_TRANSFER=1

echo "===================================="
echo "Running type check and build verification..."
echo "===================================="

# [1/8] Running type check (tsc --noEmit)...
echo ""
echo "[1/8] Running type check (tsc --noEmit)..."
T1=$(node -e "console.log(Date.now())")
bun x tsc --noEmit
T2=$(node -e "console.log(Date.now())")
node -e "console.log('\x1b[36m=> Type check completed in ' + (($T2 - $T1)/1000).toFixed(2) + ' seconds\x1b[0m')"

# [2/8] Running lint...
echo ""
echo "[2/8] Running lint..."
T1=$(node -e "console.log(Date.now())")
bun run lint --fix
T2=$(node -e "console.log(Date.now())")
node -e "console.log('\x1b[36m=> Lint completed in ' + (($T2 - $T1)/1000).toFixed(2) + ' seconds\x1b[0m')"

# [3/8] Running format...
echo ""
echo "[3/8] Running format..."
T1=$(node -e "console.log(Date.now())")
bun run format
bun run format:check
T2=$(node -e "console.log(Date.now())")
node -e "console.log('\x1b[36m=> Format completed in ' + (($T2 - $T1)/1000).toFixed(2) + ' seconds\x1b[0m')"

# [4/8] Running architectural dependency check (dependency-cruiser)...
echo ""
echo "[4/8] Running architectural dependency check..."
T1=$(node -e "console.log(Date.now())")
bun run lint:arch
T2=$(node -e "console.log(Date.now())")
node -e "console.log('\x1b[36m=> Architecture check completed in ' + (($T2 - $T1)/1000).toFixed(2) + ' seconds\x1b[0m')"

# [4b/8] Checking file lengths (<= 300 lines warning check)...
echo ""
echo "[4b/8] Checking file lengths (<= 300 lines warning check)..."
bun run lint:filelength

# [5/8] Running dead-code & unused-file check (knip)...
echo ""
echo "[5/8] Running dead-code & unused-file check..."
T1=$(node -e "console.log(Date.now())")
bun run lint:deadcode
T2=$(node -e "console.log(Date.now())")
node -e "console.log('\x1b[36m=> Dead-code check completed in ' + (($T2 - $T1)/1000).toFixed(2) + ' seconds\x1b[0m')"

# [5b/8] Running orphan runtime-export check...
echo ""
echo "[5b/8] Running orphan runtime-export check..."
bun run lint:orphans

# [5c/8] Running dev tooling parity audit...
echo ""
echo "[5c/8] Running dev tooling parity audit..."
bun run lint:devtools

# [5d/8] Running content parity gate...
echo ""
echo "[5d/8] Running content parity gate..."
T1=$(node -e "console.log(Date.now())")
bun run lint:parity
T2=$(node -e "console.log(Date.now())")
node -e "console.log('\x1b[36m=> Content parity gate completed in ' + (($T2 - $T1)/1000).toFixed(2) + ' seconds\x1b[0m')"

# [6/8] Running regression tests...
echo ""
echo "[6/8] Running regression tests..."
T1=$(node -e "console.log(Date.now())")
bun test --timeout 15000 --parallel --no-isolate
T2=$(node -e "console.log(Date.now())")
node -e "console.log('\x1b[36m=> Regression tests completed in ' + (($T2 - $T1)/1000).toFixed(2) + ' seconds\x1b[0m')"

# [7/8] Running build...
echo ""
echo "[7/8] Running build..."
T1=$(node -e "console.log(Date.now())")
bun run build
T2=$(node -e "console.log(Date.now())")
node -e "console.log('\x1b[36m=> Build completed in ' + (($T2 - $T1)/1000).toFixed(2) + ' seconds\x1b[0m')"

# [8/8] Running campaign validation...
echo ""
echo "[8/8] Running campaign validation..."
T1=$(node -e "console.log(Date.now())")
bun run scripts/run-validator.ts
T2=$(node -e "console.log(Date.now())")
node -e "console.log('\x1b[36m=> Campaign validation completed in ' + (($T2 - $T1)/1000).toFixed(2) + ' seconds\x1b[0m')"

echo ""
echo "[SUCCESS] All checks passed!"
exit 0
