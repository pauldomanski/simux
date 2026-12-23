#!/usr/bin/env bash
# Build the tmux DMUX ships inside the app (PLAN.md A12, T1.3; packaged by T1.7).
#
#   build-tmux.sh --target darwin-universal --out DIR   on a Mac: one universal
#                                                       binary, arm64 and x86_64
#   build-tmux.sh --target linux-x86_64 --out DIR       static, with a musl C
#   build-tmux.sh --target linux-aarch64 --out DIR      compiler (CC, or musl-gcc,
#                                                       or zig)
#
# Options: --work DIR (build folder, default a temporary one), --sources DIR
# (tarballs already fetched; each is still checked), --force (replace a
# non-empty output folder), --dry-run (check everything and print the plan,
# fetch and build nothing).
#
# Output, in DIR/<target>/: tmux, VERSION, SHA256SUMS (the line dmux-host
# checks before it installs tmux), and LICENSES/ with the notices of tmux,
# libevent and, for Linux, ncurses, or for the Mac, utf8proc and jemalloc. On
# macOS tmux links the system's own ncurses, which every Mac has, and nothing
# else outside the system (the build checks).
#
# The Linux builds are linked with -s, so they carry no symbol table or debug
# information, and SHA256SUMS, written last, pins the stripped binary. The Mac
# build is left as its linker makes it.
#
# Every source is checked against the sha256 below before it is unpacked; the
# same pins live in host-runtime/core/manifest.json, and a test holds the two
# equal. Nothing here runs under sudo, and the script refuses to run as root.
#
# Exit codes: 0 done, 2 usage, 3 wrong machine for the target, 4 a build tool
# is missing, 5 a source failed its checksum, 6 the output folder is not empty,
# 7 the build or its check failed.

set -euo pipefail

TMUX_VERSION="3.7c"
TMUX_URL="https://github.com/tmux/tmux/releases/download/3.7c/tmux-3.7c.tar.gz"
TMUX_SHA256="7c60cae9a0e25288e2e24750aafc9e8800fc7fd4555e447e1b29ee4201cfb3bf"
LIBEVENT_URL="https://github.com/libevent/libevent/releases/download/release-2.1.13-stable/libevent-2.1.13-stable.tar.gz"
LIBEVENT_SHA256="f7e9383b8c0baa81b687e5b5eecc01beefaf1b19b64151d95ed61647fe7a315c"
NCURSES_URL="https://ftp.gnu.org/gnu/ncurses/ncurses-6.5.tar.gz"
NCURSES_SHA256="136d91bc269a9a5785e5f9e980bc76ab57428f604ce3e5a5a90cebc767971cc6"
MACOS_MIN="13.0"
# The Mac build only. tmux will not configure on macOS without a choice about
# utf8proc and jemalloc, and it builds with both, as Homebrew's tmux 3.7c does
# with these same releases: utf8proc for the width of each character, jemalloc
# because 3.7c moved to it to avoid what looks like a bug in macOS's calloc
# (tmux issue 5385). The host runtime manifest names these two beside the
# other three, with the same pins and each one's licence.
UTF8PROC_URL="https://github.com/JuliaStrings/utf8proc/releases/download/v2.12.0/utf8proc-2.12.0.tar.gz"
UTF8PROC_SHA256="a393fbef160835fb315bc3e91ba8d86f7a73a7cec9e6198b6c60b848b498bfeb"
JEMALLOC_URL="https://github.com/jemalloc/jemalloc/releases/download/5.4.0/jemalloc-5.4.0.tar.bz2"
JEMALLOC_SHA256="200776fac271093e7c2f21edd6d62657ecd2be578d9328633f2a86bfa6ef4f1d"

say() { printf 'build-tmux: %s\n' "$*" >&2; }
refuse() { local code=$1; shift; say "$*"; exit "$code"; }

usage() {
  sed -n '3,13p' "$0" | sed 's/^# \{0,1\}//' >&2
  exit 2
}

TARGET=""
OUT=""
WORK=""
SOURCES=""
FORCE=0
DRY=0
while [ $# -gt 0 ]; do
  case "$1" in
    --target) [ $# -ge 2 ] || usage; TARGET=$2; shift 2 ;;
    --out) [ $# -ge 2 ] || usage; OUT=$2; shift 2 ;;
    --work) [ $# -ge 2 ] || usage; WORK=$2; shift 2 ;;
    --sources) [ $# -ge 2 ] || usage; SOURCES=$2; shift 2 ;;
    --force) FORCE=1; shift ;;
    --dry-run) DRY=1; shift ;;
    -h|--help) usage ;;
    *) say "unknown option: $1"; usage ;;
  esac
done

[ -n "$TARGET" ] || { say "--target is required"; usage; }
[ -n "$OUT" ] || { say "--out is required"; usage; }
case "$TARGET" in
  darwin-universal|linux-x86_64|linux-aarch64) ;;
  *) refuse 2 "unknown target $TARGET (use darwin-universal, linux-x86_64 or linux-aarch64)" ;;
esac

[ "$(id -u)" != 0 ] || refuse 3 "refusing to run as root; nothing here needs an administrator"

HOST_OS=${BUILD_TMUX_HOST_OS:-$(uname -s)}
HOST_ARCH=${BUILD_TMUX_HOST_ARCH:-$(uname -m)}
case "$TARGET" in
  darwin-*) [ "$HOST_OS" = Darwin ] || refuse 3 "$TARGET builds on a Mac; this machine is $HOST_OS" ;;
  linux-*) [ "$HOST_OS" = Linux ] || refuse 3 "$TARGET builds on Linux; this machine is $HOST_OS" ;;
esac

need() { command -v "$1" >/dev/null 2>&1 || refuse 4 "$TARGET needs $1, which is not on the PATH"; }
need make
need tar
# tmux's command parser is a yacc grammar, and its configure stops without one
# (Apple's command line tools carry yacc and bison; a Linux builder may not).
command -v yacc >/dev/null 2>&1 || command -v bison >/dev/null 2>&1 || command -v byacc >/dev/null 2>&1 ||
  refuse 4 "$TARGET needs yacc or bison (tmux's command parser), which is not on the PATH"
if command -v shasum >/dev/null 2>&1; then
  sha_of() { shasum -a 256 "$1" | awk '{print $1}'; }
elif command -v sha256sum >/dev/null 2>&1; then
  sha_of() { sha256sum "$1" | awk '{print $1}'; }
else
  refuse 4 "no sha256 tool (shasum or sha256sum) on the PATH"
fi

CC_FOR=""
case "$TARGET" in
  darwin-universal)
    need xcrun
    need lipo
    need clang
    need otool
    need nm
    xcrun --show-sdk-path >/dev/null 2>&1 || refuse 4 "no macOS SDK: install Apple's command line tools first"
    ;;
  linux-*)
    want=${TARGET#linux-}
    if [ -n "${CC:-}" ]; then
      CC_FOR=$CC
    elif [ "$want" = "$HOST_ARCH" ] && command -v musl-gcc >/dev/null 2>&1; then
      CC_FOR=musl-gcc
    elif command -v "$want-linux-musl-gcc" >/dev/null 2>&1; then
      CC_FOR="$want-linux-musl-gcc"
    elif command -v zig >/dev/null 2>&1; then
      CC_FOR="zig cc -target $want-linux-musl"
    else
      refuse 4 "$TARGET needs a musl C compiler: set CC, or install musl-gcc, $want-linux-musl-gcc or zig"
    fi
    ;;
esac

DEST="$OUT/$TARGET"
if [ -d "$DEST" ] && [ -n "$(ls -A "$DEST" 2>/dev/null)" ] && [ "$FORCE" != 1 ]; then
  refuse 6 "$DEST is not empty; pass --force to replace it"
fi

if [ "$DRY" = 1 ]; then
  printf 'target %s\nout %s\ntmux %s %s\nlibevent %s\n' "$TARGET" "$DEST" "$TMUX_VERSION" "$TMUX_URL" "$LIBEVENT_URL"
  case "$TARGET" in linux-*) printf 'ncurses %s\ncc %s\nstrip at the link (-s)\n' "$NCURSES_URL" "$CC_FOR" ;; *) printf 'ncurses system\nutf8proc %s\njemalloc %s\narchs arm64 x86_64\nmacos %s\n' "$UTF8PROC_URL" "$JEMALLOC_URL" "$MACOS_MIN" ;; esac
  exit 0
fi

need curl
if [ -z "$WORK" ]; then
  WORK=$(mktemp -d "${TMPDIR:-/tmp}/build-tmux.XXXXXX")
  trap 'rm -rf "$WORK"' EXIT
fi
mkdir -p "$WORK/src" "$WORK/dist"
SOURCES=${SOURCES:-$WORK/src}
mkdir -p "$SOURCES"

fetch() {
  local url=$1 sum=$2 file
  file="$SOURCES/$(basename "$url")"
  if [ ! -f "$file" ]; then
    say "fetching $url"
    curl -fsSL --retry 3 -o "$file.part" "$url" || refuse 7 "could not fetch $url"
    mv "$file.part" "$file"
  fi
  local got
  got=$(sha_of "$file")
  if [ "$got" != "$sum" ]; then
    rm -f "$file"
    refuse 5 "$(basename "$url") did not match its pinned sha256 (expected $sum, got $got); nothing was built"
  fi
  case "$file" in
    *.tar.bz2) tar -xjf "$file" -C "$WORK/src" ;;
    *) tar -xzf "$file" -C "$WORK/src" ;;
  esac
}

fetch "$TMUX_URL" "$TMUX_SHA256"
fetch "$LIBEVENT_URL" "$LIBEVENT_SHA256"
case "$TARGET" in
  linux-*) fetch "$NCURSES_URL" "$NCURSES_SHA256" ;;
  darwin-*) fetch "$UTF8PROC_URL" "$UTF8PROC_SHA256"; fetch "$JEMALLOC_URL" "$JEMALLOC_SHA256" ;;
esac
TMUX_SRC="$WORK/src/tmux-$TMUX_VERSION"
LIBEVENT_SRC=$(ls -d "$WORK/src"/libevent-*/ | head -n 1)
NCURSES_SRC=$(ls -d "$WORK/src"/ncurses-*/ 2>/dev/null | head -n 1 || true)
UTF8PROC_SRC=$(ls -d "$WORK/src"/utf8proc-*/ 2>/dev/null | head -n 1 || true)
JEMALLOC_SRC=$(ls -d "$WORK/src"/jemalloc-*/ 2>/dev/null | head -n 1 || true)
JOBS=${JOBS:-4}

# A failed step prints the last lines of its log, because a temporary work
# folder goes with the script.
fail_build() { # log, message
  if [ -f "$1" ] && command -v tail >/dev/null 2>&1; then
    tail -n 40 "$1" | sed 's/^/build-tmux: | /' >&2 || true
  fi
  refuse 7 "$2"
}

build_libevent() { # prefix, cc, cflags, host, extra configure words...
  local prefix=$1 cc=$2 cflags=$3 host=$4
  shift 4
  local build="$WORK/build-libevent-$host"
  rm -rf "$build"; mkdir -p "$build"
  (cd "$build" && CC="$cc" CFLAGS="$cflags" "$LIBEVENT_SRC/configure" --prefix="$prefix" --host="$host" \
    --disable-shared --enable-static --disable-openssl --disable-samples --disable-libevent-regress "$@" \
    && make -j"$JOBS" && make install) >"$build.log" 2>&1 || fail_build "$build.log" "libevent failed for $host; its log ends above"
}

build_ncurses() { # prefix, cc, host
  local build="$WORK/build-ncurses-$3"
  rm -rf "$build"; mkdir -p "$build"
  (cd "$build" && CC="$2" "$NCURSES_SRC/configure" --prefix="$1" --host="$3" --without-shared --without-cxx \
    --without-cxx-binding --without-ada --without-progs --without-tests --without-manpages --enable-widec \
    --disable-db-install \
    --with-default-terminfo-dir=/usr/share/terminfo \
    --with-terminfo-dirs=/etc/terminfo:/lib/terminfo:/usr/share/terminfo \
    && make -j"$JOBS" && make install) >"$build.log" 2>&1 || fail_build "$build.log" "ncurses failed for $3; its log ends above"
}

build_utf8proc() { # prefix, cflags, arch
  # Its Makefile builds in its own folder, so each slice builds in a copy.
  local build="$WORK/build-utf8proc-$3"
  rm -rf "$build"; cp -R "${UTF8PROC_SRC%/}" "$build"
  (cd "$build" && make libutf8proc.a CC=clang CFLAGS="$2" \
    && mkdir -p "$1/lib" "$1/include" && cp libutf8proc.a "$1/lib/" && cp utf8proc.h "$1/include/") \
    >"$build.log" 2>&1 || fail_build "$build.log" "utf8proc failed for $3; its log ends above"
}

build_jemalloc() { # prefix, cflags, host
  # Only the static library and its header are installed, so tmux cannot link
  # a shared one. An empty prefix, as Homebrew builds it, because on macOS
  # jemalloc otherwise names its functions je_mallctl and so on, and tmux
  # calls mallctl. A 16 KiB allocator page is right on Apple silicon and safe
  # on a 4 KiB Intel Mac or under Rosetta (it may be larger than the system's,
  # never smaller), so neither slice detects it.
  local build="$WORK/build-jemalloc-$3"
  rm -rf "$build"; mkdir -p "$build"
  (cd "$build" && CC=clang CFLAGS="$2" "$JEMALLOC_SRC/configure" --prefix="$1" --host="$3" \
    --with-jemalloc-prefix= --with-lg-page=14 --disable-cxx \
    && make -j"$JOBS" build_lib_static && make install_include install_lib_static) \
    >"$build.log" 2>&1 || fail_build "$build.log" "jemalloc failed for $3; its log ends above"
}

build_tmux() { # prefix of deps, cc, cflags, ldflags, host, extra configure words...
  local deps=$1 cc=$2 cflags=$3 ldflags=$4 host=$5
  shift 5
  local build="$WORK/build-tmux-$host"
  rm -rf "$build"; mkdir -p "$build"
  (cd "$build" && CC="$cc" CFLAGS="$cflags -I$deps/include -I$deps/include/ncursesw" \
    LDFLAGS="$ldflags -L$deps/lib" PKG_CONFIG_PATH="$deps/lib/pkgconfig" \
    LIBEVENT_CFLAGS="-I$deps/include" LIBEVENT_LIBS="-L$deps/lib -levent" \
    "$TMUX_SRC/configure" --host="$host" "$@" && make -j"$JOBS") >"$build.log" 2>&1 \
    || fail_build "$build.log" "tmux failed for $host; its log ends above"
  printf '%s\n' "$build/tmux"
}

case "$TARGET" in
  darwin-universal)
    SDK=$(xcrun --show-sdk-path)
    slices=()
    for arch in arm64 x86_64; do
      host="$arch-apple-darwin"
      [ "$arch" = arm64 ] && host="aarch64-apple-darwin"
      flags="-arch $arch -mmacosx-version-min=$MACOS_MIN -isysroot $SDK -O2"
      deps="$WORK/deps-$arch"
      # A configure check links against the SDK, which can be newer than the
      # macOS floor: Xcode 27's SDK has pipe2, macOS 26 does not, and a tmux
      # that took it crashed at its first event loop on the hub. libevent is
      # told it is absent and uses pipe; the weak import check below the loop
      # catches the next one.
      build_libevent "$deps" clang "$flags" "$host" ac_cv_func_pipe2=no
      build_utf8proc "$deps" "$flags" "$arch"
      build_jemalloc "$deps" "$flags" "$host"
      # jemalloc takes over malloc on macOS from a constructor in its zone
      # object, which nothing calls, so a plain static link would leave it
      # out and tmux would keep the system's allocator: the whole archive is
      # loaded, and the check below the loop proves the zone is there.
      slice=$(build_tmux "$deps" clang "$flags" "-arch $arch -mmacosx-version-min=$MACOS_MIN" "$host" \
        --enable-utf8proc --enable-jemalloc \
        "LIBUTF8PROC_CFLAGS=-I$deps/include" "LIBUTF8PROC_LIBS=-L$deps/lib -lutf8proc" \
        "JEMALLOC_CFLAGS=-I$deps/include" "JEMALLOC_LIBS=-Wl,-force_load,$deps/lib/libjemalloc.a")
      slices+=("$slice")
    done
    lipo -create -output "$WORK/dist/tmux" "${slices[@]}" || refuse 7 "lipo could not join the two builds"
    archs=$(lipo -archs "$WORK/dist/tmux")
    # Each chip on its own: lipo prints them in either order, one space apart.
    case " $archs " in *" arm64 "*) ;; *) refuse 7 "the universal tmux has $archs" ;; esac
    case " $archs " in *" x86_64 "*) ;; *) refuse 7 "the universal tmux has $archs" ;; esac
    # Nothing outside the system: a library from Homebrew or elsewhere would
    # be missing on the Mac it is installed on.
    foreign=$(otool -L "$WORK/dist/tmux" | awk '$0 !~ /:$/ && $1 !~ /^\/usr\/lib\// && $1 !~ /^\/System\// {print $1}')
    [ -z "$foreign" ] || refuse 7 "the universal tmux links libraries outside the system: $(printf '%s ' $foreign)"
    # A weak import is a function newer than the floor, a null call on an
    # older Mac. The one expected is jemalloc's use of the purgeable zone,
    # which every macOS since 10.6 has.
    for arch in arm64 x86_64; do
      weak=$(nm -arch "$arch" -m "$WORK/dist/tmux" | awk '/\(undefined\) weak external/ && $4 != "_malloc_default_purgeable_zone" {print $4}')
      [ -z "$weak" ] || refuse 7 "the $arch tmux imports functions newer than macOS $MACOS_MIN, which would crash on an older Mac: $(printf '%s ' $weak)"
    done
    for arch in arm64 x86_64; do
      symbols=$(nm -arch "$arch" "$WORK/dist/tmux" 2>/dev/null || true)
      case "$symbols" in
        *zone_register*) ;;
        *) refuse 7 "the $arch tmux carries no jemalloc zone, so it would keep the system's malloc" ;;
      esac
    done
    ;;
  linux-*)
    want=${TARGET#linux-}
    host="$want-linux-musl"
    deps="$WORK/deps-$want"
    build_ncurses "$deps" "$CC_FOR" "$host"
    build_libevent "$deps" "$CC_FOR" "-O2" "$host"
    # tmux's configure names ncurses by pkg-config, else by a library search
    # whose fallback adds -lncurses, which a wide character ncurses does not
    # install; every later link check then fails (forkpty first). So it is
    # handed our ncursesw by the variables its pkg-config check reads, the
    # way libevent is, and pkg-config itself sees only our folder.
    # -s strips at the link, which gcc and zig cc both do for either chip, so
    # no strip tool for the other chip is needed.
    built=$(PKG_CONFIG_LIBDIR="$deps/lib/pkgconfig" build_tmux "$deps" "$CC_FOR" "-O2" "-static -s" "$host" --enable-static \
      "LIBNCURSESW_CFLAGS=-I$deps/include/ncursesw -I$deps/include" "LIBNCURSESW_LIBS=-L$deps/lib -lncursesw")
    cp "$built" "$WORK/dist/tmux"
    ;;
esac

if [ "$TARGET" = darwin-universal ] || [ "${TARGET#linux-}" = "$HOST_ARCH" ]; then
  said=$("$WORK/dist/tmux" -V) || refuse 7 "the built tmux did not run"
  [ "$said" = "tmux $TMUX_VERSION" ] || refuse 7 "the built tmux says '$said', not tmux $TMUX_VERSION"
fi

rm -rf "$DEST"
mkdir -p "$DEST/LICENSES"
cp "$WORK/dist/tmux" "$DEST/tmux"
chmod 0755 "$DEST/tmux"
printf '%s\n' "$TMUX_VERSION" >"$DEST/VERSION"
cp "$TMUX_SRC/COPYING" "$DEST/LICENSES/tmux-COPYING"
cp "$LIBEVENT_SRC/LICENSE" "$DEST/LICENSES/libevent-LICENSE"
if [ -n "$NCURSES_SRC" ]; then
  cp "$NCURSES_SRC/COPYING" "$DEST/LICENSES/ncurses-COPYING"
fi
if [ "$TARGET" = darwin-universal ]; then
  cp "$UTF8PROC_SRC/LICENSE.md" "$DEST/LICENSES/utf8proc-LICENSE.md"
  cp "$JEMALLOC_SRC/COPYING" "$DEST/LICENSES/jemalloc-COPYING"
fi
(cd "$DEST" && printf '%s  tmux\n' "$(sha_of tmux)" >SHA256SUMS)
say "built $DEST/tmux ($(cat "$DEST/SHA256SUMS"))"
