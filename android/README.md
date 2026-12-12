# WashPass for Clover devices (Flex, Mini, Duo)

A thin Android app that opens the WashPass screens full screen and adds what
only the device can do. Everything else (queue, packages, members, loyalty) is
the same WashPass web app, so a web deploy updates the device app too.

| Page asks | Device does |
| --- | --- |
| Plate camera (existing scanner) | Grants the Flex camera to the page |
| `CloverBridge.pay(orderId)` | Opens Clover's own payment screen for that ticket |
| `CloverBridge.vaultCard()` | Customer taps/dips; returns a card token only |
| `CloverBridge.printLines([...])` | Prints on the device printer, no cloud queue |

Results come back to the page through `window.WashPassNative.on(event, data)`
(see `lib/native.js`). On a plain Android emulator there are no Clover
services: the screens work, and `isClover()` is false.

## Build

Needs JDK 17 and the Android SDK (Android Studio installs both).

```
cd android
gradle wrapper          # once, if gradlew is missing
./gradlew assembleDebug -PcloverRaid=<RAID from the Clover app page>
```

The app file lands in `app/build/outputs/apk/debug/app-debug.apk`.

## Emulator on a Mac (Apple chip)

1. Install Android Studio. Open **Device Manager**, then create a device:
   **New hardware profile**, 1080 x 1920 (Flex 4 is about 6 in.), or import
   Clover's device profiles from their developer docs.
2. Pick an **arm64-v8a** system image (Apple chips need arm64), API 30 or newer.
3. Start the emulator, then drag `app-debug.apk` onto it to install.
4. Open **WashPass**. Sign in with the staff PIN as on the iPad.

Clover's payment screen, card saving and printing only work on real Clover
hardware (a Dev Kit, or the merchant's devices once Clover approves the app).

## Open questions to check on real hardware

- Whether a card token saved on the device works with the Ecommerce API
  (`/api/counter` action `joinToken`). If not, the counter flow switches to
  Clover's Cloud Pay Display "tokenize" request with `tokenType: ECOMM_COMPAT`.
- Clover SDK versions are `latest.release` until the first build pins them.
