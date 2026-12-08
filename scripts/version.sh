#!/usr/bin/env bash
# Turns a release version (from a git tag) into Android's versionName and versionCode.
# Usage: scripts/version.sh 0.2.0        -> prints "GYM_VERSION_NAME=0.2.0" and "GYM_VERSION_CODE=20000"
#        scripts/version.sh v0.2.0-beta.3 (a leading "v" is ignored)
# Accepted: MAJOR.MINOR.PATCH, optionally followed by -LABEL.N for a pre-release (e.g. -beta.1, -rc.2).
# versionCode must grow with every release, and a pre-release must sort below its final version:
#   code = (MAJOR*10000 + MINOR*100 + PATCH) * 100            for a final release
#   code = (MAJOR*10000 + MINOR*100 + PATCH) * 100 - 99 + N   for a pre-release N (1..98)
# So 0.1.0 < 0.2.0-beta.1 < 0.2.0-beta.2 < 0.2.0. MINOR and PATCH are limited to 0..99.
# Only N decides the order of pre-releases: stick to one label (e.g. always -beta.N) per version.
set -euo pipefail

v="${1:-}"
v="${v#v}"
re='^(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]?)\.(0|[1-9][0-9]?)(-[A-Za-z]+\.([1-9][0-9]?))?$'
if [[ ! "$v" =~ $re ]]; then
  echo "Bad version '$1': use MAJOR.MINOR.PATCH or MAJOR.MINOR.PATCH-label.N (e.g. 0.2.0, 0.2.0-beta.1)" >&2
  exit 1
fi
base=$(( (BASH_REMATCH[1] * 10000 + BASH_REMATCH[2] * 100 + BASH_REMATCH[3]) * 100 ))
if [[ -n "${BASH_REMATCH[4]}" ]]; then
  n=${BASH_REMATCH[5]}
  if (( n > 98 )); then echo "Bad version '$1': pre-release number must be 1..98" >&2; exit 1; fi
  code=$(( base - 99 + n ))
else
  code=$base
fi
if (( code < 2 )); then echo "Bad version '$1': must be above 0.0.0" >&2; exit 1; fi
echo "GYM_VERSION_NAME=$v"
echo "GYM_VERSION_CODE=$code"
