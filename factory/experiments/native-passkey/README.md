# Native passkey probe

Question: when a native Mac app creates a passkey for a domain, what `origin` does macOS write into `clientDataJSON`? The v1 verifier requires `https://studio.manifest.page`. If macOS writes `https://<domain>`, a native signer can use the same passkey as the site with no protocol change.

`main.swift` asks macOS for a new platform passkey for the domain given as its first argument and prints the `clientDataJSON` it receives.

## Result on 2026-11-22 (macOS 27.0.1, Command Line Tools only, no signing identity)

| Build | Result |
| --- | --- |
| Signed ad hoc, no entitlements | `AuthorizationError 1004`: "The calling process does not have an application identifier." |
| Signed ad hoc with made-up application identifier and associated-domains entitlements | macOS kills the process at launch (exit 137) |

So the question is still open. macOS will not run the passkey request for an app without a real application identifier, which only a development certificate and provisioning profile from an Apple developer team provide.

## What the owner needs to run it

1. Xcode, signed in to the Apple developer team.
2. An app identifier with the Associated Domains capability, and a development provisioning profile for this Mac.
3. A domain that serves `/.well-known/apple-app-site-association` over HTTPS containing `{"webcredentials":{"apps":["TEAMID.page.manifest.probe"]}}`. With `?mode=developer` in the entitlement and `sudo swcutil developer-mode -e true`, macOS fetches the file from the domain itself, so the tailnet preview host works before production is deployed.
4. Build the app with the entitlement `com.apple.developer.associated-domains = ["webcredentials:<domain>?mode=developer"]`, run `Probe.app/Contents/MacOS/Probe <domain>`, approve with Touch ID, and read the printed `origin`.

Build without Xcode: `swiftc -O main.swift -o Probe.app/Contents/MacOS/Probe`, with `Info.plist` in `Probe.app/Contents/`, then `codesign -s "<development identity>" --entitlements ent.plist Probe.app` with the provisioning profile copied to `Probe.app/Contents/embedded.provisionprofile`.

## Secure Enclave key from a plain command-line program (2026-11-22)

`secure-enclave.swift` creates a P-256 key inside the Mac's Secure Enclave through CryptoKit, reloads it from its opaque blob, signs, and verifies. Built with `swiftc` and signed ad hoc, with no Apple certificate, profile or entitlement, it works:

```
created key; opaque blob bytes: 324 public key bytes: 65
signed; DER bytes: 71 verifies: true
```

With `kSecAttrAccessibleWhenUnlockedThisDeviceOnly` key creation failed here with -25308; `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` works. `--touch` adds `.userPresence`, which asks for Touch ID on each signature (not run here, it needs a person).

So the command-line tool needs no Apple developer account for a hardware-held key. The private key never leaves the chip; the tool stores only the opaque blob. This is a different key from the iCloud passkey the website uses. The publisher's key history joins the two.
