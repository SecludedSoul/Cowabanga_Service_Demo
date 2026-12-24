#!/data/data/com.termux/files/usr/bin/sh
# Stops the bridge started by run-bridge.sh (and lets the phone sleep normally again).
DIR="$HOME/bridge"
if [ -f "$DIR/run.pid" ]; then
  kill "$(cat "$DIR/run.pid")" 2>/dev/null
  rm -f "$DIR/run.pid"
fi
pkill -f "node index.mjs" 2>/dev/null
termux-wake-unlock 2>/dev/null
echo "$(date '+%Y-%m-%d %H:%M:%S') stopped by stop-bridge.sh" >> "$DIR/bridge.log"
echo "The bridge is stopped."
