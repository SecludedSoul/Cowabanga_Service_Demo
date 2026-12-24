#!/data/data/com.termux/files/usr/bin/sh
# Installed as ~/.termux/boot/start-bridge: Termux:Boot runs it after the phone restarts.
# (Termux:Boot must have been opened once after it was installed, or Android never starts it.)
sleep 20   # give Wi-Fi time to connect after a restart
exec "$HOME/bridge/run-bridge.sh"
