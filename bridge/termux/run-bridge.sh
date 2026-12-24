#!/data/data/com.termux/files/usr/bin/sh
# Cowabunga Print Bridge on an Android phone (Termux): keeps one copy of the bridge running and restarts it
# 5 s after it stops for any reason. Output goes to ~/bridge/bridge.log (kept under about 1 MB).
# Start: ~/bridge/run-bridge.sh &      Stop: ~/bridge/stop-bridge.sh      Log: tail -f ~/bridge/bridge.log
DIR="$HOME/bridge"
LOG="$DIR/bridge.log"
cd "$DIR" || exit 1
if [ -f run.pid ] && kill -0 "$(cat run.pid)" 2>/dev/null; then
  echo "The bridge is already running (pid $(cat run.pid))."
  exit 0
fi
echo $$ > run.pid
termux-wake-lock 2>/dev/null   # keep the CPU awake while the screen is off (shows a Termux notification)
while true; do
  if [ -f "$LOG" ] && [ "$(wc -c < "$LOG")" -gt 1000000 ]; then mv "$LOG" "$LOG.old"; fi
  echo "$(date '+%Y-%m-%d %H:%M:%S') starting the bridge" >> "$LOG"
  node index.mjs >> "$LOG" 2>&1
  echo "$(date '+%Y-%m-%d %H:%M:%S') the bridge stopped (exit $?), starting again in 5 s" >> "$LOG"
  sleep 5
done
