#!/bin/sh
set -eu

project_dir=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd -P)
cd "$project_dir/agent-plugin"
version=$(node -p "require('./package.json').version")
release_dir="$project_dir/release/$version"
archive="colinap-dsh-scene-flow-agent-$version.tgz"
zip="流程梳理智能体-Mac-$version.zip"
work_dir=$(mktemp -d "${TMPDIR:-/tmp}/scene-flow-agent-release.XXXXXX")
trap 'rm -rf "$work_dir"' EXIT HUP INT TERM
installer_dir="$work_dir/${zip%.zip}"
mkdir -p "$release_dir" "$installer_dir"

node scripts/build-client.mjs
npm pack --ignore-scripts --pack-destination "$work_dir"
tar -tzf "$work_dir/$archive" > "$work_dir/contents"
for required in package/package.json package/index.mjs package/client.js package/cordis.patch.yml \
  package/icon.svg package/locale/zh.json package/locale/en.json package/README.md package/LICENSE package/NOTICE \
  package/shared/graph.mjs package/shared/log.mjs package/vendor/LICENSE package/vendor/NOTICE.md \
  package/server/diagnostics.mjs package/server/model.mjs package/server/prompt.mjs \
  package/server/service.mjs package/server/session-history.mjs package/server/speech.mjs package/server/store.mjs \
  package/server/node-input.mjs package/server/scopes.mjs package/server/layout-state.mjs \
  package/shared/diagram-limits.mjs package/shared/flow-layout-limits.mjs package/server/diagram-pdf.mjs package/server/pdf-renderer.mjs \
  package/client/diagram/flow.mjs package/client/diagram/router.mjs package/client/diagram/render.mjs \
  package/client/diagram/mind-map.mjs package/client/diagram/vendor/markmap-layout.mjs \
  package/shared/mind-tree.mjs package/server/mind-map.mjs package/server/mind-turn.mjs package/vendor/MARKMAP-LICENSES.txt \
  package/client/diagram/vendor/LICENSE package/client/diagram/vendor/NOTICE.md \
  package/client/diagram/vendor/metrics.mjs package/client/diagram/vendor/layout.mjs package/client/diagram/vendor/svg.mjs; do
  grep -Fxq "$required" "$work_dir/contents"
done
if grep -Ev '^package/(index\.mjs|client\.js|package\.json|cordis\.patch\.yml|icon\.svg|README\.md|NOTICE|LICENSE|client/diagram/vendor/(LICENSE|NOTICE\.md)|(server|shared)/[^/]+\.mjs|client/diagram/(flow|router|render|mind-map|vendor/(metrics|layout|svg|markmap-layout))\.mjs|locale/(en|zh)\.json|vendor/(LICENSE|NOTICE\.md|MARKMAP-LICENSES\.txt))$' "$work_dir/contents"; then
  printf '%s\n' '安装包包含交付清单以外的文件。' >&2
  exit 1
fi

cp "$work_dir/$archive" "$installer_dir/$archive"
install -m 755 "$project_dir/scripts/安装流程梳理智能体.command" "$installer_dir/安装流程梳理智能体.command"
cp "$project_dir/agent-plugin/README.md" "$installer_dir/使用说明.md"
cp "$project_dir/agent-plugin/LICENSE" "$installer_dir/LICENSE.txt"
cp "$project_dir/agent-plugin/NOTICE" "$installer_dir/NOTICE.txt"
cp "$project_dir/agent-plugin/vendor/LICENSE" "$installer_dir/FlowChart-LICENSE.txt"
cd "$work_dir"
python3 - "$zip" "${installer_dir##*/}" <<'PY'
from pathlib import Path
from sys import argv
from zipfile import ZIP_DEFLATED, ZipFile

with ZipFile(argv[1], 'w', compression=ZIP_DEFLATED) as archive:
    for entry in sorted(Path(argv[2]).iterdir()):
        archive.write(entry)
PY
/usr/bin/unzip -tq "$zip"
install -m 644 "$archive" "$release_dir/$archive"
install -m 644 "$zip" "$release_dir/$zip"
cd "$release_dir"
/usr/bin/shasum -a 256 "$archive" "$zip" > SHA256.txt
