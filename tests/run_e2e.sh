#!/usr/bin/env bash
# Run the studio E2E harness and report the PYTHON exit status, not tail's.
#
# The failure mode this guards against: `python e2e.py 2>&1 | tail -60` returns
# *tail's* exit status, so a failed test reports "exit code 0" and looks like a
# pass. That is how a real failure went unnoticed once already.
#
# Usage:  bash tests/run_e2e.sh                     # e2e_studio_test.py
#         bash tests/run_e2e.sh test_save_fallback.py
#         bash tests/run_e2e.sh test_generation_lock.py
#         bash tests/run_e2e.sh test_account_block.py
#         bash tests/run_e2e.sh test_retention.py
#         bash tests/run_e2e.sh verify_fixes.py
#         bash tests/run_e2e.sh live_adult_render_test.py   # needs the live studio + GPU
#
# MSYS PATH TRANSLATION. `python` here is a NATIVE Windows binary and does NOT
# understand MSYS paths: /c/STUDIO-4070TI/... arrives as 'C:\c\STUDIO-4070TI\...'
# and the script is "not found". `cygpath -m` (or `pwd -W`) gives the native
# forward-slash form native binaries do understand. POSIX coreutils still need
# the POSIX path, so both forms are kept.
#
# RUNNER. `test_save_fallback.py` imports the server module, which imports
# `mcp` - it must run under `uv run --with mcp python`. The E2E harness is
# stdlib-only (it self-spawns `uv run --with mcp python` for the server), so
# plain `python` is correct for it.
set -o pipefail

# `uv run` inherits this shell's environment. Hermes pins UV_PYTHON at an
# interpreter whose site-packages carry a cp314 pydantic_core in a 3.12
# environment, so `import mcp` dies and every suite fails before it
# tests anything. Unpin it here, once, for every suite.
unset UV_PYTHON VIRTUAL_ENV PYTHONHOME PYTHONPATH
unset UV_PROJECT_ENVIRONMENT UV_PYTHON_PREFERENCE CONDA_PREFIX

SCRIPT="${1:-e2e_studio_test.py}"
HERE_POSIX="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HERE_NATIVE="$(cygpath -m "$HERE_POSIX" 2>/dev/null || (cd "$HERE_POSIX" && pwd -W))"
REPO_POSIX="$(cd "$HERE_POSIX/.." && pwd)"
REPO_NATIVE="$(cygpath -m "$REPO_POSIX" 2>/dev/null || (cd "$REPO_POSIX" && pwd -W))"
LOG="${TMPDIR:-/tmp}/${SCRIPT%.py}-$(date +%Y%m%d-%H%M%S).log"

echo "=== source under test ==="
# Hash the server.py this run will execute, so a result can be tied to a
# specific source revision. A long-running harness launched BEFORE a fix keeps
# testing the old code even after the file changes on disk.
SRC_POSIX="$REPO_POSIX/mcp/uncensored_local_studio/server.py"
if [ -f "$SRC_POSIX" ]; then
  # coreutils want the POSIX path; git and python want the native one.
  echo "  server.py sha256: $(sha256sum "$SRC_POSIX" | cut -c1-16)  mtime: $(date -r "$SRC_POSIX" '+%Y-%m-%d %H:%M:%S')"
  if command -v git >/dev/null 2>&1; then
    echo "  git HEAD:         $(git -C "$REPO_NATIVE" rev-parse --short HEAD 2>/dev/null || echo n/a)"
  else
    echo "  git HEAD:         n/a (git not on PATH)"
  fi
fi

case "$SCRIPT" in
  *test_save_fallback*|*test_generation_lock*|*test_account_block*|*test_retention*|*test_mode_judge*|*test_age_gate*|*live_adult_render_test*)
    RUNNER=(uv run --no-project --with mcp python) ;;
  *)                    RUNNER=(python) ;;
esac
echo "=== runner: ${RUNNER[*]} ==="

echo "=== running $SCRIPT -> $LOG ==="
"${RUNNER[@]}" "$HERE_NATIVE/$SCRIPT" > "$LOG" 2>&1
rc=$?

tail -60 "$LOG"
echo
echo "=== REAL_EXIT_CODE=$rc (python's status, preserved) ==="
echo "=== full log: $LOG ==="
exit $rc
