#!/usr/bin/env bash
set -euo pipefail

root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
cd "$root/port/tiktok-live-studio"

# Keep the official bundle intact in the source archive while applying the
# Linux-only device fallback to the local app copy.
python3 - "$PWD/resources/app/electron/main-bundle.js" <<'PY'
import pathlib
import sys

path = pathlib.Path(sys.argv[1])
text = path.read_text()
replacements = {
    'deviceId:(t==null?void 0:t.id)||tc,id:du':
        'deviceId:(t==null?void 0:t.id)||process.env.TLS_WINE_AUDIO_INPUT_ID||tc,id:du',
    'deviceId:(t==null?void 0:t.id)||tc,id:Qn':
        'deviceId:(t==null?void 0:t.id)||process.env.TLS_WINE_AUDIO_OUTPUT_ID||tc,id:Qn',
}
for old, new in replacements.items():
    if new in text:
        continue
    if old not in text:
        raise SystemExit(f"unsupported main-bundle.js: missing {old}")
    text = text.replace(old, new, 1)
path.write_text(text)
PY

if [[ -z "${TLS_WINE_AUDIO_INPUT_ID:-}" ]]; then
  export TLS_WINE_AUDIO_INPUT_ID='{0.0.1.00000000}.{05D122E4-B58D-4352-9C69-770A5A260C7B}'
fi
if [[ -z "${TLS_WINE_AUDIO_OUTPUT_ID:-}" ]]; then
  export TLS_WINE_AUDIO_OUTPUT_ID='{0.0.0.00000000}.{DFC92608-0E31-4700-942F-8FD085F4F25A}'
fi
exec ./tiktok-live-studio --no-sandbox "$@"
