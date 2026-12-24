# Print Bridge on an Android phone (Termux)

Runs the same `bridge/index.mjs` on an always-on Android phone in the shop instead of the Mac. Nothing changes on the
server or the POS. **Status: written 2026-12-25, not yet tried on a phone** (the first try is planned at the shop).

## What is needed
- The phone on the shop Wi-Fi (`192.168.1.x`, same network as the printer `192.168.1.242`) and always on charge.
- **Termux** and **Termux:Boot** from the same source: the official GitHub releases (`termux-app_v0.118.3+github-debug_arm64-v8a.apk`,
  `termux-boot-app_v0.8.1+github.debug.apk`, installed with `adb install` from a Mac) or both from F-Droid. Not the Play Store build.
- Node 18+ inside Termux (`setup.sh` installs `nodejs-lts`).

## Steps
1. Phone: Developer options > USB debugging on; connect to the Mac; allow the computer.
2. Mac: `adb install` both APKs. Phone: open **Termux** once (it downloads its base system) and **Termux:Boot** once.
3. Copy `bridge/index.mjs`, the four `.sh` files of this folder and a `.env` (see `bridge/.env.example`; `BRIDGE_NAME=kitchen-phone`)
   to the phone. The `.env` holds the token: push it with adb, never paste it into a chat. `setup.sh` moves it into
   `~/bridge/.env` (mode 600) and deletes the copy it was given.
4. Termux: `bash setup.sh` (from the folder the files were copied to), then `~/bridge/run-bridge.sh &`.
   `tail -f ~/bridge/bridge.log` must show `connected to ...`. A reprint from POS > Receipts must come out of the printer.
5. Android settings: battery for Termux = **Unrestricted** / no optimisation, allow auto-start and background activity
   (names differ per brand; Infinix / XOS is known to close background apps), lock Termux in the recent-apps list.
6. Restart the phone: after about 20 s the log must show a new `connected to ...` (Termux:Boot runs `start-on-boot.sh`).
7. Stop the bridge on the Mac: only one bridge should run (the newest connection gets the jobs anyway).

## Files
- `setup.sh`: one-time install (Node, copy to `~/bridge`, protect `.env`, install `~/.termux/boot/start-bridge`).
- `run-bridge.sh`: one copy only, wake lock, restarts the bridge 5 s after it stops, log `~/bridge/bridge.log` (rotated at 1 MB).
- `stop-bridge.sh`: stops it and releases the wake lock.
- `start-on-boot.sh`: waits 20 s for Wi-Fi, then starts `run-bridge.sh`.

If the phone is lost: change `PRINT_BRIDGE_TOKEN` in Railway Variables and in the bridge's `.env`.
