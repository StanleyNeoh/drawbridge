#!/bin/bash
# Exercise the packaged app in a fresh macOS runner account.
set -euo pipefail
if [[ $# -ne 1 || ! -f "$1" ]]; then
  echo 'Expected one Drawbridge disk image' >&2
  exit 1
fi

work=$(mktemp -d)
mount="$work/volume"
app="$work/Drawbridge.app"
mounted=false
pid=
cleanup() {
  if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; fi
  if [[ "$mounted" == true ]]; then hdiutil detach "$mount"; fi
  rm -rf "$work"
}
trap cleanup EXIT

hdiutil verify "$1"
hdiutil attach -readonly -nobrowse -noautoopen -mountpoint "$mount" "$1"
mounted=true
ditto "$mount/Drawbridge.app" "$app"
codesign --verify --deep --strict --all-architectures "$app"
executable=$(plutil -extract CFBundleExecutable raw -o - "$app/Contents/Info.plist")
binary="$app/Contents/MacOS/$executable"
lipo "$binary" -verify_arch arm64 x86_64

"$binary" &
pid=$!
# Check for a visible, normal-level window without needing Accessibility access.
swift - "$pid" <<'SWIFT'
import CoreGraphics
import Darwin
import Foundation

let pid = Int(CommandLine.arguments[1])!
for _ in 0..<60 {
    guard kill(pid_t(pid), 0) == 0 else {
        print("Drawbridge exited during startup")
        exit(1)
    }
    let info = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
    if let windows = info as? [[String: Any]], windows.contains(where: {
        ($0[kCGWindowOwnerPID as String] as? Int) == pid &&
        ($0[kCGWindowLayer as String] as? Int) == 0
    }) {
        exit(0)
    }
    Thread.sleep(forTimeInterval: 0.5)
}
print("The Drawbridge window did not open")
exit(1)
SWIFT
sleep 3
kill -0 "$pid"
