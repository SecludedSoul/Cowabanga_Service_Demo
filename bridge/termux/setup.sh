#!/data/data/com.termux/files/usr/bin/bash
# One-time setup of the Cowabunga Print Bridge inside Termux. Run it from the folder that holds index.mjs, .env and
# the files of bridge/termux/ (e.g. copied there from the Mac):   bash setup.sh
# It installs Node.js, copies the bridge to ~/bridge, protects .env (the token) and installs the start-on-boot script.
set -e
SRC="$(cd "$(dirname "$0")" && pwd)"
for f in index.mjs run-bridge.sh stop-bridge.sh start-on-boot.sh; do
  [ -f "$SRC/$f" ] || { echo "Missing $SRC/$f"; exit 1; }
done
if ! command -v node >/dev/null 2>&1; then
  pkg update -y -o Dpkg::Options::=--force-confnew
  pkg install -y -o Dpkg::Options::=--force-confnew nodejs-lts
fi
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)' || { echo "Node 18 or newer is needed"; exit 1; }
mkdir -p "$HOME/bridge" "$HOME/.termux/boot"
cp "$SRC/index.mjs" "$SRC/run-bridge.sh" "$SRC/stop-bridge.sh" "$HOME/bridge/"
if [ -f "$SRC/.env" ] && [ "$SRC" != "$HOME/bridge" ]; then
  cp "$SRC/.env" "$HOME/bridge/.env"
  rm -f "$SRC/.env"   # never leave the token in shared storage
fi
[ -f "$HOME/bridge/.env" ] || echo "Note: create $HOME/bridge/.env (see bridge/.env.example) before starting."
[ -f "$HOME/bridge/.env" ] && chmod 600 "$HOME/bridge/.env"
cp "$SRC/start-on-boot.sh" "$HOME/.termux/boot/start-bridge"
chmod 700 "$HOME/bridge/run-bridge.sh" "$HOME/bridge/stop-bridge.sh" "$HOME/.termux/boot/start-bridge"
echo "Done. Node $(node -v). Start now with:  ~/bridge/run-bridge.sh &   (log: tail -f ~/bridge/bridge.log)"
