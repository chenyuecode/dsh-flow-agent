#!/bin/sh
set -eu

fail() {
  printf '\n%s\n' "$1" >&2
  exit 1
}

app='/Applications/DeepSeek Harness.app'
dsh_cli=${DSH_CLI:-}
if [ -z "$dsh_cli" ]; then
  for candidate in "$app" "$HOME/Applications/DeepSeek Harness.app"; do
    launcher="$candidate/Contents/Resources/runtime/cli/bin/dsh"
    if [ -x "$launcher" ]; then
      dsh_cli=$launcher
      break
    fi
  done
fi
if [ -z "$dsh_cli" ]; then
  dsh_cli=$(command -v dsh || true)
fi

[ "$(/usr/bin/uname -s)" = Darwin ] || fail '此安装包适用于 macOS。'
[ -n "$dsh_cli" ] && [ -x "$dsh_cli" ] || fail '找不到 DeepSeek Harness。请将应用安装到“应用程序”后重试。'

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd -P)
set -- "$script_dir"/colinap-dsh-scene-flow-agent-*.tgz
[ "$#" -eq 1 ] && [ -f "$1" ] || fail '安装目录需要恰好一个流程梳理智能体插件包。请将安装 ZIP 完整解压至新目录后重试。'
archive=$1
package_name=${archive##*/}
manifest=$(/usr/bin/tar -xOzf "$archive" package/package.json) || fail '无法读取插件包，请重新解压安装 ZIP。'
version=$(printf '%s' "$manifest" | /usr/bin/plutil -extract version raw -o - -) || fail '插件包缺少版本号。'
name=$(printf '%s' "$manifest" | /usr/bin/plutil -extract name raw -o - -) || fail '插件包缺少名称。'
[ "$name" = '@colinap/dsh-scene-flow-agent' ] && [ "$package_name" = "colinap-dsh-scene-flow-agent-$version.tgz" ] ||
  fail '插件包名称或版本与文件名不匹配，请重新解压安装 ZIP。'

if [ -n "${DSH_HOME:-}" ]; then
  dsh_home=$DSH_HOME
else
  dsh_home="$HOME/.dsh"
fi
profile="$dsh_home/profiles/desktop"
[ -f "$profile/package.json" ] || fail '请先打开 DeepSeek Harness 一次完成初始化，然后用 ⌘Q 退出并重试。'

# Electron 的宿主在进程参数中持有正在管理的桌面配置路径。其他配置和 CLI 不占用此配置。
profile=$(CDPATH= cd -- "$profile" && pwd -P)
if /bin/ps -axww -o command= | /usr/bin/awk -v profile="$profile" \
  'index($0, "dsh-desktop-host/lib/" "index.js ") && index($0, " " profile " ") {found=1} END {exit !found}'; then
  fail '此桌面配置正在运行。请在“插件”中添加，或用 ⌘Q 完全退出 DeepSeek Harness 后重试。'
fi

# pnpm 可能从其锁文件重新读取安装源，因此将压缩包留在配置目录。
digest=$(/usr/bin/shasum -a 256 "$archive")
package_dir="$profile/local-packages/scene-flow-agent/${digest%% *}"
stored_archive="$package_dir/$package_name"
/bin/mkdir -p "$package_dir"
staged=$(/usr/bin/mktemp "$package_dir/.incoming.XXXXXX")
trap '/bin/rm -f "$staged"' EXIT HUP INT TERM
/bin/cp "$archive" "$staged"
/bin/mv -f "$staged" "$stored_archive"

printf '正在安装流程梳理智能体 %s…\n' "$version"
"$dsh_cli" plugin --profile desktop add --offline --ignore-scripts "$stored_archive"
printf '\n安装完成。重新打开 DeepSeek Harness，在左侧栏打开“流程梳理智能体”。\n'
