#!/bin/sh
# Uncompressed size inside a container: `docker images` sums compressed + unpacked on the containerd store.
set -eu
[ $# -eq 2 ] || { echo "usage: size.sh <image> <maxMB>" >&2; exit 64; }
out=$(docker run --rm --entrypoint du "$1" -sxm /)
mb=${out%%[[:space:]]*}
echo "image $1: $mb MB (budget $2)"
[ "$mb" -le "$2" ]
