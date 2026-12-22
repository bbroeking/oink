# Rosie’s Yard

**Can you tell what your Feather did while you were away, and what would you want to do next?** Try it first without the time jump.

This is a standalone SwiftUI iPhone app (iOS 17+, bundle ID `com.broeking.ttp.yardprototype`). Giggles and settings live on this device. The prototype never signs in, contacts Supabase, spends real tickles, or changes the Expo app. It references the game's art and sounds directly from this checkout. The four bundled fonts have their licenses in [Fonts](Fonts/).

## Run on a Mac

Open [YardPrototype.xcodeproj](YardPrototype.xcodeproj), select an iPhone simulator, and press Run. Or run these commands from the repository root with a simulator already booted.

```sh
cd scripts/prototypes/swiftui-yard
./test.sh
./run.sh
```

With several simulators running, use `xcrun simctl list devices booted` and pass the iPhone UUID to `./run.sh`. Use `YARD_BUILD_ONLY=1 ./run.sh` to compile without installing. No Metro, CocoaPods or project generator is needed. If you change the file list, edit [project.yml](project.yml) and run `xcodegen generate` here.

## Try two visits

1. Tap or hold Rosie. Ears and trotters earn one Giggle each, belly earns two. VoiceOver offers all three actions. A full ring starts an eight-second Giggle Fit with triple tickles and double active Feather deposits.
2. Hire **Feather on a String** for 15 Giggles. Watch a deposit every two seconds. Mute sound, partially fill the ring, then close the app.
3. Reopen after a short break. The Feather, bank, ring, and mute preference should survive. Under five minutes, the Feather’s earnings go directly to the bank. At five minutes or more, a welcome-back pile opens. Ten minutes earns 300 Giggles.
4. Close the sheet without claiming. Reopen it from the gold button or relaunch the app. Claim once, then relaunch again. The credit should still be in the bank and the claimed pile should be gone. Later trips can grow a pile you left unclaimed.
5. For a shortcut, **Test · Jump ahead 10 min** makes a sample pile. It never overwrites a waiting pile and leaves the real clock alone.

The Feather earns its base rate for the first eight hours away and a quarter rate for the next sixteen. One uninterrupted absence can earn up to 21,600 Giggles. Fit time elapses while away. If the device clock goes backward across a return, a running Fit ends and the Feather waits until the last paid instant. Taps still work. The clock is local, so this model is only suitable for a prototype.

[YardProgress](Sources/YardProgress.swift) calculates earnings from the last settled instant and carries partial deposits. [YardSave](Sources/YardSave.swift) writes the balance, pending pile, ring, Fit expiry, Feather, sound preference and clock together to `Library/Application Support/yard-v1.json` in the prototype sandbox. Removing the prototype app removes its save. The [tests](Tests/YardProgressTests.swift) use a temporary file and a controlled clock.

See the [player journey audit](../../../docs/audits/2026-12-22-player-journey.md) for the next playtest and the decisions still open.
