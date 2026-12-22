#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
simulator="${1:-booted}"
xcodebuild -project YardPrototype.xcodeproj -scheme YardPrototype -configuration Debug \
  -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
  -derivedDataPath .build CODE_SIGNING_ALLOWED=NO -quiet build
if [[ "${YARD_BUILD_ONLY:-0}" == 1 ]]; then exit 0; fi
xcrun simctl install "$simulator" .build/Build/Products/Debug-iphonesimulator/YardPrototype.app
xcrun simctl launch --terminate-running-process "$simulator" com.broeking.ttp.yardprototype
