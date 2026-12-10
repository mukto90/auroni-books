#!/usr/bin/env bash
# Turn the textbook PDFs into page images.
# Usage: npm run pages                         (reads ./pdf)
#        npm run pages -- /path/to/books.zip   (or another folder of PDFs)
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/.." && pwd)
SRC=${1:-"$ROOT/pdf"}
OUT="$ROOT/public/books"
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

if [[ -f $SRC ]]; then
  unzip -q "$SRC" -d "$TMP/pdf"
  SRC="$TMP/pdf"
fi

render_page() {
  local pdf=$1 page=$2 dir=$3 tmp=$4
  local name png
  name=$(printf %03d "$page")
  png="$tmp/$(basename "$dir")-$name"
  pdftoppm -f "$page" -l "$page" -singlefile -scale-to-x 1200 -scale-to-y -1 -png "$pdf" "$png"
  ffmpeg -loglevel error -y -i "$png.png" -c:v libwebp -quality 82 "$dir/$name.webp"
  rm "$png.png"
}
export -f render_page

render_book() {
  local id=$1 file=$2
  local pdf="$SRC/$file" dir="$OUT/$id" pages
  pages=$(pdfinfo "$pdf" | awk '/^Pages:/ {print $2}')
  mkdir -p "$dir"
  echo "$id: $pages pages"
  seq 1 "$pages" | xargs -P "$(nproc)" -I{} bash -c 'render_page "$1" "$2" "$3" "$4"' _ "$pdf" {} "$dir" "$TMP"
  ffmpeg -loglevel error -y -i "$dir/001.webp" -vf scale=480:-2 -c:v libwebp -quality 85 "$dir/cover.webp"
}

render_book bangla  "Class 1 Bangla_compressed.pdf"
render_book english "Class 1 English_compressed (1).pdf"
render_book math-bn "Class 1 Math_compressed (3).pdf"
render_book math-en "class 1 math_compressed.pdf"
echo "Done: $OUT"
