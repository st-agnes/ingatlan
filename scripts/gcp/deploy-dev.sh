#!/usr/bin/env bash
# Deploy only the prepared test environment. Works with Cloud Shell ADC or GitHub OIDC.
set -euo pipefail
set +x
umask 077

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$repo_root"
config_path='.local/gcp/dev-config.json'
image_digest=''
google_geocoding=false
startup_diagnostics=false
while (($#)); do
  case "$1" in
    --config) config_path="${2:?Missing config path}"; shift 2 ;;
    --image) image_digest="${2:?Missing image digest}"; shift 2 ;;
    --google-geocoding) google_geocoding=true; shift ;;
    --startup-diagnostics) startup_diagnostics=true; shift ;;
    *) echo 'Usage: bash scripts/gcp/deploy-dev.sh [--config FILE] [--image REGISTRY_IMAGE@sha256:DIGEST] [--google-geocoding] [--startup-diagnostics]' >&2; exit 2 ;;
  esac
done
for tool in node gcloud timeout; do command -v "$tool" >/dev/null || { echo "$tool is required." >&2; exit 1; }; done
node -e 'if (Number(process.versions.node.split(".")[0]) < 22) { console.error("Node.js 22+ is required for the pinned deployment tools."); process.exit(1); }'

mkdir -p .local/gcp
deployment_tmp="$(mktemp -d "$repo_root/.local/gcp/deployment.XXXXXX")"
trap 'rm -rf "$deployment_tmp"' EXIT
node --input-type=module - "$config_path" "$deployment_tmp/config.json" "$google_geocoding" <<'NODE'
import {writeFile} from 'node:fs/promises';
import {readDevConfig, validateDevConfig} from './scripts/gcp/prepare-site.mjs';
const original = await readDevConfig(process.argv[2]);
// Only the resource name is added. The key is resolved by Cloud Run using the
// runtime identity, without reading it here or rewriting the stored manifest.
const config = validateDevConfig(process.argv[4] === 'true'
  ? {...original, googleGeocodingSecret: 'otthonra-geocoding-dev'} : original);
await writeFile(process.argv[3], JSON.stringify(config), {mode: 0o600});
if (config.googleGeocodingSecret) console.log('Google Geocoding: a szerver az otthonra-geocoding-dev titkot fogja használni.');
NODE
mapfile -t config_values < <(node --input-type=module - "$deployment_tmp/config.json" <<'NODE'
import {readDevConfig} from './scripts/gcp/prepare-site.mjs';
const config = await readDevConfig(process.argv[2]);
for (const name of ['projectId','region','serviceName','registry','connectionName','siteId','runtimeServiceAccount','mysqlSecret','jwtSecret']) console.log(config[name]);
NODE
)
[[ ${#config_values[@]} -eq 9 ]] || { echo 'Invalid development config.' >&2; exit 1; }
project_id="${config_values[0]}"; region="${config_values[1]}"; service="${config_values[2]}"
registry="${config_values[3]}"; connection="${config_values[4]}"; site_id="${config_values[5]}"
runtime_account="${config_values[6]}"; mysql_secret="${config_values[7]}"; jwt_secret="${config_values[8]}"
registry_host="${region}-docker.pkg.dev"
image_base="$registry_host/$project_id/$registry/otthonra-api"

# The bootstrap-created marker prevents this script adopting a different service.
gcloud run services describe "$service" --project "$project_id" --region "$region" --format=json > "$deployment_tmp/service.json"
node --input-type=module - "$deployment_tmp/service.json" <<'NODE'
import {readFile} from 'node:fs/promises';
const service = JSON.parse(await readFile(process.argv[2], 'utf8'));
const labels = service.metadata?.labels ?? {};
if (labels.app !== 'otthonra' || labels.environment !== 'dev' || labels['managed-by'] !== 'otthonra-bootstrap') throw new Error('This is not the bootstrap-managed Otthonra test service; refusing to deploy.');
NODE

# CI can update only the bootstrap-owned job; it cannot create or adopt one.
initializer_job='otthonra-initialize-dev'
if ! gcloud run jobs describe "$initializer_job" --project "$project_id" --region "$region" --format=json > "$deployment_tmp/initializer-existing.json" 2> "$deployment_tmp/initializer-inspection-error"; then
  printf 'Cannot inspect the managed test initializer job. If it has not been created yet, run: bash scripts/gcp/bootstrap-dev.sh --project %s . Otherwise check access to otthonra-initialize-dev. No API revision was replaced.\n' "$project_id" >&2
  exit 1
fi
node --input-type=module - "$deployment_tmp/config.json" "$deployment_tmp/initializer-existing.json" <<'NODE'
import {readFile} from 'node:fs/promises';
import {readDevConfig} from './scripts/gcp/prepare-site.mjs';
import {assertOwnedInitializer} from './scripts/gcp/prepare-initializer.mjs';
assertOwnedInitializer(await readDevConfig(process.argv[2]), JSON.parse(await readFile(process.argv[3], 'utf8')));
NODE

# Firebase must use Google ADC rather than a cached Firebase login or token.
# Its configstore uses XDG_CONFIG_HOME; Google ADC keeps its original HOME or
# GOOGLE_APPLICATION_CREDENTIALS selector. The scoped directory expires on exit.
[[ -z "${FIREBASE_TOKEN:-}" ]] || { echo 'Use Google Application Default Credentials for this test deployment; a legacy FIREBASE_TOKEN is not supported.' >&2; exit 1; }
if ! gcloud auth application-default print-access-token > /dev/null 2> "$deployment_tmp/adc-error"; then
  echo 'Google ADC is not ready. In Cloud Shell run: gcloud auth application-default login, then retry. No service or Hosting release was changed.' >&2
  exit 1
fi

if [[ -z "$image_digest" ]]; then
  command -v docker >/dev/null || { echo 'Docker is required to build the API image.' >&2; exit 1; }
  revision="$(git rev-parse HEAD)"
  [[ "$revision" =~ ^[0-9a-f]{40}$ ]] || { echo 'Deploy from a checked-out repository commit.' >&2; exit 1; }
  image_tag="$image_base:$revision"
  gcloud auth configure-docker "$registry_host" --quiet
  docker build --platform linux/amd64 --file backend/Dockerfile --tag "$image_tag" .
  bash scripts/gcp/push-image.sh "$image_tag"
  digest="$(gcloud artifacts docker images describe "$image_tag" --project "$project_id" --format='value(image_summary.digest)')"
  image_digest="$image_base@$digest"
fi
[[ "$image_digest" == "$image_base@sha256:"* ]] && [[ "${image_digest##*@sha256:}" =~ ^[0-9a-f]{64}$ ]] || {
  echo 'Only a digest-pinned image in this project’s test repository may be deployed.' >&2; exit 1;
}

web_origin="https://$site_id.web.app"
# Secret Manager's latest value is resolved at instance startup. Force a new
# revision even when a config-only repair leaves the image digest unchanged.
revision_suffix="dev-$(date -u +%Y%m%d%H%M%S)-$RANDOM"
deployment_requested_at="$(node -e 'console.log(new Date().toISOString())')"
deployment_id="$service-$revision_suffix"
node scripts/gcp/prepare-initializer.mjs --prepare "$deployment_tmp/config.json" "$deployment_tmp/initializer-existing.json" "$image_digest" "$revision_suffix" "$deployment_requested_at" "$deployment_tmp/initializer.json"
# Prepare and validate both resources before running any database mutation.
node scripts/gcp/prepare-run.mjs "$deployment_tmp/config.json" "$deployment_tmp/service.json" "$image_digest" "$revision_suffix" "$deployment_requested_at" "$deployment_tmp/cloud-run.json" "$startup_diagnostics"
gcloud run jobs replace "$deployment_tmp/initializer.json" --project "$project_id" --region "$region" --quiet
echo 'Preparing the test database before replacing the API revision.'
# No retry: a client failure does not prove that the execution failed to start.
if ! timeout --kill-after=15s 1200s gcloud run jobs execute "$initializer_job" --project "$project_id" --region "$region" --wait --quiet --format='value(metadata.name)' > "$deployment_tmp/initializer-execution-name"; then
  echo 'Test database initialization did not finish successfully within the deployment limits. Inspect the job execution before retrying; no API revision was replaced.' >&2
  exit 1
fi
execution_name="$(cat "$deployment_tmp/initializer-execution-name")"
[[ "$execution_name" =~ ^otthonra-initialize-dev-[a-z0-9]+$ ]] || {
  echo 'The initializer did not return an exact execution name. No API revision was replaced.' >&2; exit 1;
}
gcloud run jobs executions describe "$execution_name" --project "$project_id" --region "$region" --format=json > "$deployment_tmp/initializer-execution.json"
node scripts/gcp/prepare-initializer.mjs --verify "$deployment_tmp/config.json" "$deployment_tmp/initializer-execution.json" "$image_digest" "$revision_suffix" "$deployment_requested_at" "$execution_name"
gcloud run services replace "$deployment_tmp/cloud-run.json" \
  --project "$project_id" --region "$region" --quiet

api_origin="$(gcloud run services describe "$service" --project "$project_id" --region "$region" --format='value(status.url)')"
node scripts/gcp/verify-dev.mjs --api "$api_origin" --deployment-id "$deployment_id"

node scripts/gcp/prepare-site.mjs "$deployment_tmp/config.json" .local/gcp/site
firebase_version="$(node -p 'try { require("./.local/gcp/tools/node_modules/firebase-tools/package.json").version } catch { "missing" }')"
if [[ "$firebase_version" != '14.17.0' ]]; then
  command -v npm >/dev/null || { echo 'npm is required for the Firebase CLI.' >&2; exit 1; }
  npm install --prefix .local/gcp/tools --no-save --no-package-lock firebase-tools@14.17.0
fi
GOOGLE_CLOUD_QUOTA_PROJECT="$project_id" XDG_CONFIG_HOME="$deployment_tmp/firebase-config" .local/gcp/tools/node_modules/.bin/firebase deploy \
  --project "$project_id" --config "$repo_root/.local/gcp/site/firebase.json" --only hosting --non-interactive
node scripts/gcp/verify-dev.mjs --hosting "$web_origin" --deployment-id "$deployment_id"
