# Turning on macOS signing

MeetMind's macOS builds are ad-hoc signed. Everything needed to sign them with an Apple Developer ID and notarize them is in the repository, switched off. With it on:

- macOS opens MeetMind without the **Open Anyway** step.
- macOS should keep the microphone and system audio permissions after an update.
- The Mac app downloads and installs updates itself, with the same switches as on Windows.

Signing, notarization and self-updating have not been tested with a real certificate yet. Apple and GitHub may have renamed some of the buttons below.

## What you need

- A paid membership of the [Apple Developer Program](https://developer.apple.com/programs/). Check the current price there. An individual account shows your own name as the developer.
- A Mac for step 1.

## Steps

1. **Create the certificate.** In Xcode, open Settings, Accounts, Manage Certificates and add a **Developer ID Application** certificate. Only the account holder can. In Keychain Access, export it with its private key as a `.p12` file with a strong password.
2. **Create the notarization key.** In [App Store Connect](https://appstoreconnect.apple.com/), under Users and Access, Integrations, create a **team** API key with the Developer role. Download the `.p8` file (possible only once) and note the Key ID and the Issuer ID.
3. **Create the environment.** On GitHub, in the repository's Settings, Environments, create `mac-signing`. Under deployment branches, allow only `main`. Do not store these secrets as repository secrets: every workflow could read them there.
4. **Add its secrets:**

   | Secret | Value |
   | --- | --- |
   | `MAC_CERTIFICATE` | The `.p12` file in base64: `base64 -i certificate.p12 \| pbcopy` |
   | `MAC_CERTIFICATE_PASSWORD` | The password of the `.p12` file |
   | `APPLE_API_KEY_P8` | The text of the `.p8` file |
   | `APPLE_API_KEY_ID` | The Key ID |
   | `APPLE_API_ISSUER` | The Issuer ID |

5. **Turn it on.** In Settings, Secrets and variables, Actions, Variables, add the repository variable `MAC_SIGNING` with the value `true`.
6. **Update what users read** in the same pull request as the next version: search for `Open Anyway` and `signed` in `README.md`, `SECURITY.md`, `llms.txt`, `site/`, `docs/KNOWN_ISSUES.md` and `.github/release_template.md`.

The next release is then signed. If a secret is missing, or Apple rejects the app, the macOS build fails and nothing is released. To go back to ad-hoc signed builds, delete the variable. Only do that before a signed version is out: installed signed apps refuse an update that isn't signed by the same developer.

## After the first signed release

- People on an older version install it by hand once. Later versions install themselves.
- macOS sees a new app, so it asks for the permissions once more. If one shows as allowed but doesn't work, remove MeetMind from that list in System Settings and allow it again.
- Test an update from the first signed version to the second on a real Mac.
- Keep the certificate and its password somewhere safe. If the `.p12` file leaks, revoke the certificate in your Apple account at once.

## How it fits together

- `electron-builder.mac-signed.yml` extends `electron-builder.yml` with the certificate, the hardened runtime (entitlements in `assets/entitlements.mac.plist`), notarization and a `macSigned` marker in the packaged `package.json`.
- `canSelfUpdate()` in `electron/services/update-policy.ts` lets the Mac app update itself only with that marker.
- The `build-mac` job in `.github/workflows/release.yml` uses that config when `MAC_SIGNING` is `true`. Only its packaging step sees the secrets. It then checks both apps with `codesign`, `stapler` and `spctl`.
- The `mac-build` job in `ci.yml` starts the app under the hardened runtime on every pull request, which needs no certificate.
- `pnpm run build:mac:signed` does the same build on your own Mac, with the variables listed at the top of the config.
