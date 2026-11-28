import CryptoKit
import Foundation
import LocalAuthentication
import Security

// Can a plain, unsigned command-line program make a P-256 key inside the Secure Enclave and sign with it?
let gated = CommandLine.arguments.contains("--touch")
print("secure enclave available:", SecureEnclave.isAvailable)
do {
  var error: Unmanaged<CFError>?
  let flags: SecAccessControlCreateFlags = gated ? [.privateKeyUsage, .userPresence] : [.privateKeyUsage]
  let access = SecAccessControlCreateWithFlags(nil, kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly, flags, &error)!
  let key = try SecureEnclave.P256.Signing.PrivateKey(accessControl: access)
  print("created key; opaque blob bytes:", key.dataRepresentation.count, "public key bytes:", key.publicKey.x963Representation.count)
  let reloaded = try SecureEnclave.P256.Signing.PrivateKey(dataRepresentation: key.dataRepresentation)
  let message = Data("manifest commitment".utf8)
  let signature = try reloaded.signature(for: message)
  print("signed; DER bytes:", signature.derRepresentation.count, "verifies:", key.publicKey.isValidSignature(signature, for: message))
} catch { print("ERROR", error) }
