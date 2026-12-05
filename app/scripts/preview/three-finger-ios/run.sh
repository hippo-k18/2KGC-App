#!/usr/bin/env bash
# Three real fingers on the iOS Simulator, for the in-app feedback gesture
# (T481, T509). Maestro and simctl only ever use one finger; this drives
# XCTest's own event synthesiser (the private XCSynthesizedEventRecord that
# WebDriverAgent uses for multi-touch) from a small UI-test bundle.
#
#   run.sh <udid> tap   <out-dir>   # three fingers down and up, 0.1 s: opens feedback
#   run.sh <udid> hold0 <out-dir>   # three fingers held 1 s: opens feedback
#   run.sh <udid> scroll <out-dir>  # three-finger drag: must not open it
#
# Open the screen to test first (xcrun simctl openurl <udid> kgc://agenda) with
# the preview build installed and signed in. It saves <mode>-before.png and
# <mode>-after.png; the editor shows "Feedback" with Cancel and Send.
#
# Caveat, checked against a plain UIKit view (Host/App.swift logs every
# touch): the synthesiser mangles fingers that start at different offsets
# (only two ever arrive), so staggered landing cannot be tested this way. The
# `stagger-tap` and `hold` modes are kept to show that, not as evidence.
# Staggered fingers are covered by app/src/lib/feedback/gesture-core.test.ts.
# Needs xcodegen (brew install xcodegen).
set -euo pipefail
UDID=$1; MODE=$2; OUT=$(cd "$3" && pwd)
cd "$(dirname "$0")"
DD=${DD:-/tmp/kgc-three-finger-dd}
[[ -d ThreeFingerRunner.xcodeproj ]] || xcodegen generate > /dev/null
ls "$DD"/Build/Products/*.xctestrun > /dev/null 2>&1 || xcodebuild build-for-testing -project ThreeFingerRunner.xcodeproj \
  -scheme UITests -destination "id=$UDID" -derivedDataPath "$DD" CODE_SIGNING_ALLOWED=NO > "$OUT/build.log" 2>&1
LOG="$OUT/$MODE.log"
TEST_RUNNER_MODE=$MODE TEST_RUNNER_TAG=$MODE TEST_RUNNER_OUT=$OUT \
  xcodebuild test-without-building -xctestrun "$(ls "$DD"/Build/Products/*.xctestrun | head -1)" \
  -destination "id=$UDID" > "$LOG" 2>&1 &
XP=$!
# xcodebuild can sit on after the test has finished; stop it once it has.
for _ in $(seq 1 120); do grep -qE "Test Suite 'All tests' (passed|failed)" "$LOG" 2>/dev/null && break; sleep 1; done
kill $XP 2>/dev/null || true
grep -oE "Test Case .* (passed|failed)" "$LOG" | head -1
