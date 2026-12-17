# Source this file to put Node 22 first on PATH, or exit 1.
#
# Long benchmark launchers run in background shells that may not load nvm, so
# `node` can resolve to an old system build (v12 once made every shard die at
# startup while the launcher still exited 0). Node 22 is what the bench and
# native CUDA runs use; see .nvmrc.
pac_node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo none; }

if [[ "$(pac_node_major)" != 22 ]]; then
  pac_node22_bin=$(ls -d "${NVM_DIR:-$HOME/.nvm}"/versions/node/v22.*/bin 2>/dev/null | sort -V | tail -n 1 || true)
  if [[ -n "$pac_node22_bin" && -x "$pac_node22_bin/node" ]]; then
    export PATH="$pac_node22_bin:$PATH"
  fi
  unset pac_node22_bin
fi
if [[ "$(pac_node_major)" != 22 ]]; then
  echo "[abort] Node 22 is required; found $(command -v node || echo 'no node') ($(node --version 2>/dev/null || echo none)). Run 'nvm install 22' or 'nvm use 22'." >&2
  exit 1
fi
