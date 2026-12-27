# Print Bridge on an Android phone (Termux)

Runs the same `bridge/index.mjs` on an always-on Android phone in the shop instead of the Mac. Nothing changes on the
server or the POS. **Status: LIVE since 2026-12-27 20:34 on the shop's kitchen phone, a Xiaomi Redmi 14C (Android 16, HyperOS 3.0),
on the shop Wi-Fi at `192.168.1.102` (DHCP), bridge name `kitchen-phone`.** Checked: printer reachable from the phone, reprints
printed through it twice, the bridge came back by itself after two restarts. Not yet watched for hours with the screen off.

## What is needed
- The phone on the shop Wi-Fi (`192.168.1.x`, same network as the printer `192.168.1.242`) and always on charge.
- **Termux** and **Termux:Boot** from the same source: the official GitHub releases (`termux-app_v0.118.3+github-debug_arm64-v8a.apk`,
  `termux-boot-app_v0.8.1+github.debug.apk`, installed with `adb install` from a Mac) or both from F-Droid. Not the Play Store build.
- Node 18+ inside Termux (`setup.sh` installs `nodejs-lts`).

## Steps (as done on the Redmi 14C; English menu names of HyperOS 3)
1. Phone: **Settings > About phone >** tap **OS version** 7 times; **Settings > Additional settings > Developer options > USB debugging** on;
   connect the USB-C cable to the Mac; choose **File Transfer**; **Allow** the computer. The Mac needs Google's platform-tools
   (`~/Library/Android/sdk/platform-tools/adb`; the APKs are kept in `~/Library/Android/termux-apk/`).
2. Install both APKs. `adb install` fails on Xiaomi with `INSTALL_FAILED_USER_RESTRICTED` unless **Install via USB** is on, which needs
   a Mi account: instead `adb push` them to `/sdcard/Download/` and tap them in **File Manager** (allow this source, Install anyway).
   Delete the APKs from Downloads afterwards. Open **Termux** once (it downloads its base system) and **Termux:Boot** once.
   The GitHub build is debuggable, so from the Mac `adb shell run-as com.termux ...` acts as the Termux user: everything below
   can be done from the Mac (a helper that runs commands with Termux's environment: `env -i HOME=... PREFIX=... PATH=$PREFIX/bin
   LD_PRELOAD=$PREFIX/lib/libtermux-exec-ld-preload.so bash -c '...'`; copy files with `adb exec-in run-as com.termux sh -c 'cat > ...'`).
   A fresh Termux needs `pkg upgrade` first: right after install, `nodejs-lts` failed with `library "libcrypto.so.4" not found`.
3. Copy `bridge/index.mjs`, the four `.sh` files of this folder and a `.env` (see `bridge/.env.example`; `BRIDGE_NAME=kitchen-phone`)
   to the phone. The `.env` holds the token: push it with adb, never paste it into a chat. `setup.sh` moves it into
   `~/bridge/.env` (mode 600) and deletes the copy it was given.
4. `bash setup.sh` (from the folder the files were copied to; it can run through `run-as`), then start the bridge **typed in the
   Termux app itself**: `~/bridge/run-bridge.sh &` (prints e.g. `[1] 16519` = job number and process id). A bridge started through
   `run-as` would die with the USB session. `tail -f ~/bridge/bridge.log` must show `connected to ...`; a reprint from
   POS > Receipts must come out of the printer.
5. Xiaomi settings, for **both Termux and Termux:Boot**: **Settings > Apps > Manage apps > (app) > Run at startup** (= Autostart) on,
   **Battery saver > No restrictions**, **Other permissions > Start in background > Allow** if listed; lock the Termux card in the
   recent-apps list (padlock). Other brands have the same switches under other names.
6. Restart the phone: about 20 s after start-up the log shows `starting the bridge` and `connected to ...`. The Termux notification
   then reads "0 sessions, 1 task" (the boot script runs as a background task, not a window): that is correct.
7. Turn **USB debugging off** and unplug: with a debuggable Termux, any computer allowed over USB can read its files (incl. the token).
8. Only one bridge should run: do not start the Mac bridge at the same time (the newest connection takes the jobs).

## Daily use
- Keep the phone on charge and on the shop Wi-Fi. If the POS **Receipts** button disappears, the bridge is not connected: restart
  the phone, or open Termux and type `~/bridge/run-bridge.sh &`. Log: `tail ~/bridge/bridge.log`. Stop: `~/bridge/stop-bridge.sh`.
- Never tap **Exit** or **Release wakelock** in the Termux notification. "Wake lock held" = the CPU is kept awake (not the screen)
  so Android does not pause the bridge while the screen is off.
- Receipt and ticket layouts are built by the server (`server/src/services/printing.ts`) and header texts are Railway Variables: changing
  them never needs the phone. The phone is only touched to change `.env` (e.g. printer IP) or `bridge/index.mjs` (USB debugging on, copy, off).

## Files
- `setup.sh`: one-time install (Node, copy to `~/bridge`, protect `.env`, install `~/.termux/boot/start-bridge`).
- `run-bridge.sh`: one copy only, wake lock, ignores hangup (closing the Termux window that started it no longer stops it; before
  this, node exited 129 = SIGHUP when the window closed), restarts the bridge 5 s after it stops, log `~/bridge/bridge.log` (rotated at 1 MB).
- `stop-bridge.sh`: stops it and releases the wake lock.
- `start-on-boot.sh`: waits 20 s for Wi-Fi, then starts `run-bridge.sh`.

If the phone is lost: change `PRINT_BRIDGE_TOKEN` in Railway Variables and in the bridge's `.env`.
