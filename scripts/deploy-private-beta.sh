#!/usr/bin/env bash
set -euo pipefail
# B is the only beta release target. Never unpack the legacy branch over it.
if [[ -z "${BASH_SOURCE[0]:-}" || ! -f "${BASH_SOURCE[0]}" ]]; then
  echo "Legacy archive deployment retired. Use the B release controller." >&2
  exit 78
fi
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec /usr/bin/python3 -I -B "$here/beta_b/controller.py" "$@"
