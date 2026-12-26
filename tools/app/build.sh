#!/bin/sh
# Builds "Satte Bazz.app" next to README.md. Only needed after a change in this folder:  sh tools/app/build.sh
set -e
here=$(cd "$(dirname "$0")" && pwd); root=$(cd "$here/../.." && pwd); out=${1:-$root}
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
app="$tmp/Satte Bazz.app"; icons="$tmp/icon.iconset"; mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$icons"
for cpu in arm64 x86_64; do swiftc -O $SWIFT_FLAGS -target $cpu-apple-macos12 "$here/main.swift" -o "$tmp/$cpu"; done
lipo -create "$tmp/arm64" "$tmp/x86_64" -output "$app/Contents/MacOS/SatteBazz"
for s in 16 32 128 256 512; do
  sips -z $s $s "$here/icon.png" --out "$icons/icon_${s}x${s}.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) "$here/icon.png" --out "$icons/icon_${s}x${s}@2x.png" >/dev/null
done
iconutil -c icns "$icons" -o "$app/Contents/Resources/icon.icns"
cp "$here/Info.plist" "$app/Contents/Info.plist"
plutil -insert GameFolder -string "$root" "$app/Contents/Info.plist"
codesign --force --sign - "$app"
rm -rf "$out/Satte Bazz.app"; mv "$app" "$out/"
echo "Built $out/Satte Bazz.app"
