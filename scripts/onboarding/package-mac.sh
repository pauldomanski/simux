#!/usr/bin/env bash
# Package the public DMUX for Macs (PLAN.md T1.7): one universal app, Apple
# silicon and Intel, with DMUX's host tools, the lane scripts and the tmux
# builds inside it, and a disk image.
#
#   scripts/onboarding/package-mac.sh [--tmux DIR] [--config FILE]...
#                                     [--features LIST] [--bundles LIST] [--dry-run]
#
# Run it on a Mac, from the public tree (opensource/build.sh makes it): the
# script refuses a tree that is not the public edition, because Operator's app is
# built by his own ship chain and must stay exactly as it is.
#
# What it runs, in order:
#   1. The tmux builds, in target/dmux-tmux/, each in the folder dmux-host
#      looks in for its platform: darwin-universal, linux-x64 and linux-arm64.
#      darwin-universal is built here when it is missing; the static Linux
#      builds are made on Linux with
#        scripts/onboarding/build-tmux.sh --target linux-x86_64 --out DIR
#        scripts/onboarding/build-tmux.sh --target linux-aarch64 --out DIR
#      and handed in with --tmux DIR, which renames them. All three must be
#      there.
#   2. The universal build:
#        npm run tauri -- build --target universal-apple-darwin \
#          --config src-tauri/tauri.public.conf.json
#      That config adds the resources (host-runtime/core, host-runtime/agents,
#      scripts/lane-lifecycle.py, scripts/recent-files.py, the tmux builds and
#      their licence notices) and an ad hoc signature, so the app opens after
#      one Open Anyway.
#   3. The checks: lipo -archs reads x86_64 and arm64 for the app and for the
#      bundled tmux, and the host tools inside the app pass their SHA256SUMS.
#
# --config FILE adds a Tauri merge config after the public one (repeatable),
# --features LIST passes cargo features and --bundles LIST the bundle kinds
# (app, dmg). A release passes none of them; a test build passes its own
# config (another app name, so it never stands in for anyone's DMUX), a test
# feature and --bundles app. The app is found under the product name the
# configs give it, and its executable is read from its Info.plist.
#
# Signing and notarization (decision D1) are wired and off. The first public
# release is unsigned, so both switches stay unset:
#   DMUX_SIGN=1      sign with APPLE_SIGNING_IDENTITY (a Developer ID
#                    Application identity), the tmux builds first, with the
#                    hardened runtime, and their SHA256SUMS written again.
#   DMUX_NOTARIZE=1  also notarize, which needs DMUX_SIGN=1 and either
#                    APPLE_API_ISSUER, APPLE_API_KEY and APPLE_API_KEY_PATH, or
#                    APPLE_ID, APPLE_PASSWORD and APPLE_TEAM_ID.
# With a switch off, the Apple variables for it are cleared before the build,
# so nothing is signed with an identity or sent to Apple by accident.
#
# Exit codes: 0 done, 2 usage, 3 wrong machine, 4 a build tool is missing,
# 6 a tmux build is missing, 7 the build or a check failed, 8 not the public
# tree, 9 a signing switch is on without what it needs, 10 the in app updater
# is switched on without its key.
#
# THE IN APP UPDATER (ask 3c9f7c). The public config's plugins.updater names
# the release feed (endpoints) and the public key (pubkey) every update is
# checked against; both ship empty, so updates are off. A build whose configs
# name a feed with no key is refused, because it would ask for updates it can
# never verify; a build with both also needs TAURI_SIGNING_PRIVATE_KEY (or
# TAURI_SIGNING_PRIVATE_KEY_PATH) so tauri signs the update it makes, and is
# built with createUpdaterArtifacts on. The key itself is never made here.

set -euo pipefail

say() { printf 'package-mac: %s\n' "$*" >&2; }
refuse() { local code=$1; shift; say "$*"; exit "$code"; }

TMUX_IN=""
DRY=0
EXTRA_CONFIGS=()
FEATURES=""
BUNDLES=""
while [ $# -gt 0 ]; do
  case "$1" in
    --tmux) [ $# -ge 2 ] || refuse 2 "--tmux needs a folder"; TMUX_IN=$2; shift 2 ;;
    --config) [ $# -ge 2 ] || refuse 2 "--config needs a file"; EXTRA_CONFIGS+=("$2"); shift 2 ;;
    --features) [ $# -ge 2 ] || refuse 2 "--features needs a list"; FEATURES=$2; shift 2 ;;
    --bundles) [ $# -ge 2 ] || refuse 2 "--bundles needs a list"; BUNDLES=$2; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    -h|--help) sed -n '2,52p' "$0" | sed 's/^# \{0,1\}//' >&2; exit 2 ;;
    *) refuse 2 "unknown option: $1" ;;
  esac
done
case "$FEATURES" in *[!A-Za-z0-9_,-]*) refuse 2 "--features takes cargo feature names, comma separated: $FEATURES" ;; esac
# The letters are spelled out, never a-z: a range in a bracket follows the locale's collation, and
# under the Mac's UTF-8 locale a-z also matched capitals, so "APP" passed (hub build, 30 Sep).
case "$BUNDLES" in *[!abcdefghijklmnopqrstuvwxyz,]*) refuse 2 "--bundles takes bundle kinds like app or app,dmg: $BUNDLES" ;; esac

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
cd "$ROOT"
PUBLIC_CONFIG=src-tauri/tauri.public.conf.json
TMUX_DIR=target/dmux-tmux
TARGETS="darwin-universal linux-x86_64 linux-aarch64"
# A build-tmux.sh target, as the folder dmux-host reads it from (its platform
# key: darwin-universal, linux-x64, linux-arm64).
bundle_name() {
  case "$1" in linux-x86_64) echo linux-x64 ;; linux-aarch64) echo linux-arm64 ;; *) echo "$1" ;; esac
}

# The public edition, and only the public edition. It is the default: a build
# with VITE_DMUX_EDITION and DMUX_EDITION unset is public. Refuse any place that
# asks for the estate edition instead.
case "${VITE_DMUX_EDITION:-}${DMUX_EDITION:-}" in
  *estate*) refuse 8 "the environment asks for the estate edition; unset VITE_DMUX_EDITION and DMUX_EDITION" ;;
esac
if grep -Eqs '^ *VITE_DMUX_EDITION *= *estate *$' .env .env.local .env.production .env.production.local; then
  refuse 8 "a .env file asks for the estate edition; remove VITE_DMUX_EDITION=estate"
fi
if grep -Eqs '^ *DMUX_EDITION *= *"estate"' .cargo/config.toml; then
  refuse 8 ".cargo/config.toml asks for the estate edition; remove its DMUX_EDITION"
fi
identifier=$(sed -n 's/^  "identifier": "\(.*\)",$/\1/p' src-tauri/tauri.conf.json)
[ -n "$identifier" ] && [ "$identifier" != "si.domanski.dmux" ] ||
  refuse 8 "the bundle identifier is '${identifier:-unset}'; the public app needs its own, so it never reads another DMUX's data"
[ -f "$PUBLIC_CONFIG" ] || refuse 8 "$PUBLIC_CONFIG is missing"
for config in ${EXTRA_CONFIGS[@]+"${EXTRA_CONFIGS[@]}"}; do
  [ -f "$config" ] || refuse 2 "--config $config is not a file"
done

# Whether the configs, in the order tauri merges them, switch the updater on.
# node reads the JSON because the build needs it anyway; a config it cannot
# read is refused rather than guessed at.
updater_state() {
  node -e '
    const fs = require("fs");
    let endpoints = [], key = "";
    for (const file of process.argv.slice(1)) {
      let conf;
      try { conf = JSON.parse(fs.readFileSync(file, "utf8")); } catch { console.log("unreadable " + file); process.exit(0); }
      const u = conf && conf.plugins && conf.plugins.updater;
      if (!u) continue;
      if ("endpoints" in u) endpoints = Array.isArray(u.endpoints) ? u.endpoints : [];
      if ("pubkey" in u) key = typeof u.pubkey === "string" ? u.pubkey : "";
    }
    const on = endpoints.some((e) => typeof e === "string" && e.trim() !== "");
    console.log(!on ? "off" : key.trim() === "" ? "nokey" : "on");
  ' "$@"
}
command -v node >/dev/null 2>&1 || refuse 4 "packaging needs node, which is not on the PATH"
UPDATES=$(updater_state "$PUBLIC_CONFIG" ${EXTRA_CONFIGS[@]+"${EXTRA_CONFIGS[@]}"})
case "$UPDATES" in
  off) ;;
  nokey) refuse 10 "the configs name an update feed but no pubkey, so this build could never check an update it downloads; set plugins.updater.pubkey or empty plugins.updater.endpoints" ;;
  on)
    [ -n "${TAURI_SIGNING_PRIVATE_KEY:-}${TAURI_SIGNING_PRIVATE_KEY_PATH:-}" ] ||
      refuse 10 "updates are switched on, so the build must sign its update: set TAURI_SIGNING_PRIVATE_KEY or TAURI_SIGNING_PRIVATE_KEY_PATH" ;;
  *) refuse 8 "the updater settings could not be read: $UPDATES" ;;
esac

# The app's name: the productName of tauri.conf.json, or of the last config
# that sets one. Tauri names the bundle <product>.app.
product_of() { sed -n 's/^[[:space:]]*"productName":[[:space:]]*"\([^"]*\)".*/\1/p' "$1" | head -n 1; }
product=$(product_of src-tauri/tauri.conf.json)
for config in ${EXTRA_CONFIGS[@]+"${EXTRA_CONFIGS[@]}"}; do
  named=$(product_of "$config")
  [ -z "$named" ] || product=$named
done
[ -n "$product" ] || refuse 8 "no productName in src-tauri/tauri.conf.json or the configs given"
case "$product" in */*|.*) refuse 8 "the product name '$product' cannot name an app folder" ;; esac

HOST_OS=${PACKAGE_MAC_HOST_OS:-$(uname -s)}
[ "$HOST_OS" = Darwin ] || [ "$DRY" = 1 ] || refuse 3 "the Mac app builds on a Mac; this machine is $HOST_OS"

# The signing switches (D1). Off unless set to exactly 1.
SIGN=${DMUX_SIGN:-0}
NOTARIZE=${DMUX_NOTARIZE:-0}
if [ "$NOTARIZE" = 1 ] && [ "$SIGN" != 1 ]; then refuse 9 "DMUX_NOTARIZE=1 needs DMUX_SIGN=1"; fi
SIGN_CONFIG=""
if [ "$SIGN" = 1 ]; then
  [ -n "${APPLE_SIGNING_IDENTITY:-}" ] || refuse 9 "DMUX_SIGN=1 needs APPLE_SIGNING_IDENTITY"
  case "$APPLE_SIGNING_IDENTITY" in *'"'*|*'\'*) refuse 9 "APPLE_SIGNING_IDENTITY has a quote or a backslash in it" ;; esac
  SIGN_CONFIG="{\"bundle\":{\"macOS\":{\"signingIdentity\":\"$APPLE_SIGNING_IDENTITY\"}}}"
else
  unset APPLE_SIGNING_IDENTITY APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD
fi
if [ "$NOTARIZE" = 1 ]; then
  if [ -n "${APPLE_API_ISSUER:-}" ] && [ -n "${APPLE_API_KEY:-}" ] && [ -n "${APPLE_API_KEY_PATH:-}" ]; then :
  elif [ -n "${APPLE_ID:-}" ] && [ -n "${APPLE_PASSWORD:-}" ] && [ -n "${APPLE_TEAM_ID:-}" ]; then :
  else refuse 9 "DMUX_NOTARIZE=1 needs APPLE_API_ISSUER, APPLE_API_KEY and APPLE_API_KEY_PATH, or APPLE_ID, APPLE_PASSWORD and APPLE_TEAM_ID"
  fi
else
  unset APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID APPLE_API_ISSUER APPLE_API_KEY APPLE_API_KEY_PATH
fi

BUILD=(npm run tauri -- build --target universal-apple-darwin --config "$PUBLIC_CONFIG")
for config in ${EXTRA_CONFIGS[@]+"${EXTRA_CONFIGS[@]}"}; do BUILD+=(--config "$config"); done
[ -z "$SIGN_CONFIG" ] || BUILD+=(--config "$SIGN_CONFIG")
[ "$UPDATES" != on ] || BUILD+=(--config '{"bundle":{"createUpdaterArtifacts":true}}')
[ -z "$BUNDLES" ] || BUILD+=(--bundles "$BUNDLES")
[ -z "$FEATURES" ] || BUILD+=(--features "$FEATURES")

need() { command -v "$1" >/dev/null 2>&1 || refuse 4 "packaging needs $1, which is not on the PATH"; }
if [ "$DRY" != 1 ]; then
  for tool in npm lipo shasum xcrun rustup; do need "$tool"; done
  [ "$SIGN" != 1 ] || need codesign
  installed=$(rustup target list --installed)
  for t in aarch64-apple-darwin x86_64-apple-darwin; do
    printf '%s\n' "$installed" | grep -qx "$t" || refuse 4 "the universal build needs the Rust target $t: rustup target add $t"
  done
fi

# 1. The tmux builds.
if [ -n "$TMUX_IN" ]; then
  [ -d "$TMUX_IN" ] || refuse 6 "--tmux $TMUX_IN is not a folder"
  mkdir -p "$TMUX_DIR"
  for t in $TARGETS; do
    n=$(bundle_name "$t")
    for from in "$TMUX_IN/$t" "$TMUX_IN/$n"; do
      if [ -d "$from" ]; then rm -rf "${TMUX_DIR:?}/$n"; cp -R "$from" "$TMUX_DIR/$n"; break; fi
    done
  done
fi
if [ ! -x "$TMUX_DIR/darwin-universal/tmux" ]; then
  if [ "$DRY" = 1 ]; then
    say "would build: scripts/onboarding/build-tmux.sh --target darwin-universal --out $TMUX_DIR"
  else
    scripts/onboarding/build-tmux.sh --target darwin-universal --out "$TMUX_DIR" --force || refuse 7 "the tmux build for this Mac failed"
  fi
fi
missing=""
for t in $TARGETS; do
  [ "$DRY" = 1 ] && [ "$t" = darwin-universal ] && continue
  for f in tmux SHA256SUMS LICENSES; do
    [ -e "$TMUX_DIR/$(bundle_name "$t")/$f" ] || { missing="$missing $t"; break; }
  done
done
[ -z "$missing" ] || refuse 6 "tmux builds missing from $TMUX_DIR:$missing. Build each on Linux with scripts/onboarding/build-tmux.sh and pass --tmux DIR"

if [ "$DRY" = 1 ]; then
  printf 'edition: public\nidentifier: %s\nsign: %s\nnotarize: %s\nupdates: %s\nbuild: %s\napp: %s.app\n' \
    "$identifier" "$([ "$SIGN" = 1 ] && echo "$APPLE_SIGNING_IDENTITY" || echo "ad hoc (unsigned release)")" \
    "$([ "$NOTARIZE" = 1 ] && echo yes || echo no)" "$UPDATES" "${BUILD[*]}" "$product"
  exit 0
fi

# Signing a tmux build changes its bytes, so its pin is written again after.
if [ "$SIGN" = 1 ]; then
  for t in darwin-universal; do
    codesign --force --options runtime --timestamp --sign "$APPLE_SIGNING_IDENTITY" "$TMUX_DIR/$t/tmux" ||
      refuse 7 "codesign refused the $t tmux"
    (cd "$TMUX_DIR/$t" && printf '%s  tmux\n' "$(shasum -a 256 tmux | awk '{print $1}')" > SHA256SUMS)
  done
fi

# 2. The universal build.
"${BUILD[@]}" || refuse 7 "the universal build failed"

# 3. The checks.
target_dir=${CARGO_TARGET_DIR:-target}
bundle="$target_dir/universal-apple-darwin/release/bundle"
app="$bundle/macos/$product.app"
[ -d "$app" ] || refuse 7 "no app at $app"
# The executable, from the app's own Info.plist (Tauri writes it as XML;
# PlistBuddy reads any other form).
exe=$(sed -n '/<key>CFBundleExecutable<\/key>/{n;s/.*<string>\(.*\)<\/string>.*/\1/p;}' "$app/Contents/Info.plist" 2>/dev/null | head -n 1)
if [ -z "$exe" ] && [ -x /usr/libexec/PlistBuddy ]; then
  exe=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$app/Contents/Info.plist" 2>/dev/null || true)
fi
[ -n "$exe" ] && [ -f "$app/Contents/MacOS/$exe" ] || refuse 7 "no executable named by $app/Contents/Info.plist"
universal() {
  local archs
  archs=$(lipo -archs "$1") || return 1
  printf '%s: %s\n' "${1#"$app/"}" "$archs"
  case " $archs " in *" x86_64 "*) ;; *) return 1 ;; esac
  case " $archs " in *" arm64 "*) ;; *) return 1 ;; esac
}
universal "$app/Contents/MacOS/$exe" || refuse 7 "the app is not universal"
universal "$app/Contents/Resources/tmux/darwin-universal/tmux" || refuse 7 "the bundled tmux is not universal"
for t in $TARGETS; do
  [ -x "$app/Contents/Resources/tmux/$(bundle_name "$t")/tmux" ] || refuse 7 "the app is missing the $t tmux"
done
for part in core agents; do
  (cd "$app/Contents/Resources/host-runtime/$part" && shasum -a 256 -c SHA256SUMS >/dev/null) ||
    refuse 7 "the host tools in the app fail their $part pins"
done
for f in scripts/lane-lifecycle.py scripts/recent-files.py; do
  [ -f "$app/Contents/Resources/$f" ] || refuse 7 "the app is missing $f"
done
dmg=$(ls "$bundle"/dmg/*.dmg 2>/dev/null | head -n 1 || true)
printf 'app: %s\ndmg: %s\n' "$app" "${dmg:-none}"
