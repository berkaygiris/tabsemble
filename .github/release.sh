#!/usr/bin/env bash
set -euo pipefail

version=$(jq -r .version manifest.json)
tag="v$version"
if gh release view "$tag" >/dev/null 2>&1; then
  echo "$tag is already released."
  exit 0
fi

mkdir -p dist
zip="dist/tabsemble-$version.zip"
rm -f "$zip"
zip -q -X "$zip" manifest.json ./*.js popup.html popup.css icons/*.png icons/icon-small.svg

previous=$(git describe --tags --abbrev=0 2>/dev/null || true)
{
  echo "## What changed"
  echo
  if [ -n "$previous" ]; then
    git log --no-merges --reverse --format='- %s' "$previous..HEAD"
  else
    echo "First public release."
  fi
  cat <<NOTES

## Install

1. Download \`tabsemble-$version.zip\` below and unzip it.
2. Open \`chrome://extensions\` and turn on **Developer mode**.
3. Choose **Load unpacked** and select the unzipped folder.

To update, replace the files in that folder with the new ones and press the reload button on the extension's card.
NOTES
} > dist/notes.md

gh release create "$tag" "$zip" --target "$(git rev-parse HEAD)" --title "$tag" --notes-file dist/notes.md
