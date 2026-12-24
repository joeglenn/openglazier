#!/bin/sh
# Removes what the api never loads at runtime from a `pnpm deploy --prod` tree (sizes: plan Research).
set -eu
app=$1
p=$app/node_modules/.pnpm
find "$app/node_modules" -type f \( -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' -o -name '*.map' -o -name '*.md' \) -delete
rm -rf "$p"/@napi-rs+canvas* \
  "$p"/@prisma+client*/node_modules/@prisma/client/runtime/*wasm* \
  "$p"/@prisma+client*/node_modules/@prisma/client/runtime/*edge* \
  "$p"/pdfjs-dist*/node_modules/pdfjs-dist/build \
  "$p"/pdfjs-dist*/node_modules/pdfjs-dist/web \
  "$p"/pdfjs-dist*/node_modules/pdfjs-dist/image_decoders
# The api imports pdfjs-dist/legacy/build/pdf.mjs; og-migrate replaces the prisma CLI.
test -f "$p"/pdfjs-dist*/node_modules/pdfjs-dist/legacy/build/pdf.mjs
test ! -e "$app/node_modules/prisma"
