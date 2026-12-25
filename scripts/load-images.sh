#!/bin/bash
# Load a release's images on the production server, before pressing Deploy:
#   ssh root@<server> 'bash -s -- 0.20.0' < scripts/load-images.sh
# They are built by .github/workflows/images.yml. Changes nothing that runs: the containers take
# the new images on Deploy.
set -euo pipefail
version="${1:?which version, as 0.20.0}"
file="day-$version-arm64.tar.gz"
from="https://github.com/Mykty-Ayan/day/releases/download/v$version"
dir=$(mktemp -d)
trap 'rm -f "$dir/$file" "$dir/$file.sha256"; rmdir "$dir"' EXIT
cd "$dir"
curl -fsSL --retry 3 -o "$file" "$from/$file"
curl -fsSL --retry 3 -o "$file.sha256" "$from/$file.sha256"
sha256sum -c "$file.sha256"
docker load -i "$file"
docker image inspect --format '{{index .RepoTags 0}} {{.Architecture}}' "day-backend:$version" "day-frontend:$version"
