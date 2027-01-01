#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

export TESSDATA_PREFIX="${TESSDATA_PREFIX:-/usr/share/tesseract-ocr/5/tessdata}"
export OMP_THREAD_LIMIT=1
for ocr_native_library in libtesseract.so.5 libgomp.so.1; do
  if ! command -v ldconfig >/dev/null 2>&1 || ! ldconfig -p 2>/dev/null | awk -v library="$ocr_native_library" '$1 == library { found = 1 } END { exit !found }'; then
    printf 'Native photo OCR requires %s. On Debian/Ubuntu: sudo apt-get update && sudo apt-get install --no-install-recommends libtesseract5 tesseract-ocr-eng libgomp1 fonts-dejavu-core. Rebuild the supplied devcontainer, or see docs/PHOTO-OCR.md.\n' "$ocr_native_library" >&2
    exit 1
  fi
done
if [ ! -r "$TESSDATA_PREFIX/eng.traineddata" ]; then
  echo "Native photo OCR requires readable $TESSDATA_PREFIX/eng.traineddata. Install tesseract-ocr-eng or set TESSDATA_PREFIX to its tessdata directory; see docs/PHOTO-OCR.md." >&2
  exit 1
fi
if [ "${1:-}" = '--check-photo-ocr' ]; then
  printf '%s\n' 'Native photo OCR dependencies are available.'
  exit 0
fi

if ! command -v node >/dev/null 2>&1; then
  echo 'Node.js 20+ is required. The supplied devcontainer installs Node.js 22 automatically.' >&2
  exit 1
fi
node -e 'if (Number(process.versions.node.split(".")[0]) < 20) { console.error("Node.js 20+ is required."); process.exit(1); }'
if ! command -v dotnet >/dev/null 2>&1; then
  if [ ! -x .local/dotnet/dotnet ]; then
    command -v curl >/dev/null 2>&1 || { echo 'curl is required for the .NET SDK installation.' >&2; exit 1; }
    mkdir -p .local/dotnet
    installer_path="$(mktemp)"
    trap 'rm -f "$installer_path"' EXIT
    curl --fail --location --retry 2 --connect-timeout 10 --max-time 120 https://dot.net/v1/dotnet-install.sh --output "$installer_path"
    bash "$installer_path" --channel 8.0 --install-dir "$PWD/.local/dotnet" --no-path
  fi
  export DOTNET_ROOT="$PWD/.local/dotnet"
  export PATH="$DOTNET_ROOT:$PATH"
fi
node scripts/setup-local.mjs
dotnet restore backend/Otthonra.Tests/Otthonra.Tests.csproj
dotnet build backend/Otthonra.Tests/Otthonra.Tests.csproj --no-restore
dotnet test backend/Otthonra.Tests/Otthonra.Tests.csproj --no-build
node tests/model.test.mjs
node tests/frontend.test.mjs
node tests/api.test.mjs
node tests/development.test.mjs
node tests/locations.test.mjs
printf '%s\n' 'Setup complete. Start .NET, MySQL, and the web UI with: node scripts/dev.mjs'
