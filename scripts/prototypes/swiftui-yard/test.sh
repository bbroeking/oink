#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p .build
xcrun swiftc Sources/YardProgress.swift Sources/YardSave.swift Tests/YardProgressTests.swift -o .build/YardProgressTests
.build/YardProgressTests
