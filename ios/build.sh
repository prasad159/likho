#!/bin/bash
# Usage: build.sh device|plain|sim  -> Notebook.app in out/<name>/Payload
set -euo pipefail
cd "$(dirname "$0")/.."
kind=$1; app=out/$kind/Payload/Notebook.app
rm -rf "out/$kind"; mkdir -p "$app/web"
extra=""; if [ "$kind" != device ]; then sdk=iphonesimulator; target=$(uname -m)-apple-ios18.0-simulator; [ "$kind" = plain ] || extra="-D SELFTEST"; else sdk=iphoneos; target=arm64-apple-ios18.0; fi
xcrun --sdk $sdk swiftc -swift-version 5 -target $target -parse-as-library -O $extra ios/App.swift ios/Ink.swift ios/SelfTest.swift -o "$app/Notebook"
cp ios/Info.plist "$app/"
cp -R index.html manifest.webmanifest css js icons vendor "$app/web/"
for s in "180 AppIcon60x60@3x" "152 AppIcon76x76@2x~ipad" "167 AppIcon83.5x83.5@2x~ipad"; do set -- $s; sips -z $1 $1 icons/icon-512.png --out "$app/$2.png" >/dev/null; done
if [ "$kind" != device ]; then plutil -replace CFBundleSupportedPlatforms -json '["iPhoneSimulator"]' "$app/Info.plist"; codesign -s - --force "$app"; fi
