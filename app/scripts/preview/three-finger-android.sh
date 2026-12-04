#!/usr/bin/env bash
# Put three real fingers on the Android emulator's touchscreen, to exercise the
# in-app feedback gesture (T481) headless. Maestro and `adb input` only ever
# use one finger. Needs `adb -s <serial> root` first (emulator images only).
#
#   three-finger-android.sh emulator-5612 1.2          # hold 1.2 s: opens feedback
#   three-finger-android.sh emulator-5612 0.3 -1500 5  # drag up fast: must not open it
#
# Raw multitouch (protocol B) on /dev/input/event1, the emulator's first
# virtio touchscreen; positions are 0..32767 across the screen. Tool type 0 is
# a finger: without it Android reads the device as a stylus.
S=$1; HOLD=${2:-1.2}; DY=${3:-0}; STEPS=${4:-0}
DEV=/dev/input/event1
# 0..32767 maps to the screen. Three fingers across the middle.
XS=(9000 16000 23000); Y=16000
cmd=""
e() { cmd+="sendevent $DEV $1 $2 $3;"; }
for i in 0 1 2; do e 3 47 $i; e 3 57 $((200+i)); e 3 55 0; e 3 53 ${XS[$i]}; e 3 54 $Y; e 3 58 60; done
e 0 0 0
if [[ $STEPS -gt 0 ]]; then
  for s in $(seq 1 $STEPS); do
    for i in 0 1 2; do e 3 47 $i; e 3 54 $((Y + s*DY)); done
    e 0 0 0
    cmd+="sleep 0.05;"
  done
fi
cmd+="sleep $HOLD;"
for i in 0 1 2; do e 3 47 $i; e 3 57 -1; done
e 0 0 0
~/Library/Android/sdk/platform-tools/adb -s "$S" shell "$cmd"
