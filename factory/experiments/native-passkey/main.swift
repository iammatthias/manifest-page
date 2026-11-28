import AppKit
import AuthenticationServices

// Asks macOS for a new platform passkey for the given relying party and prints the clientDataJSON
// the system built, so we can read the origin it wrote.
final class Probe: NSObject, NSApplicationDelegate, ASAuthorizationControllerDelegate, ASAuthorizationControllerPresentationContextProviding {
  let rp = CommandLine.arguments.count > 1 ? CommandLine.arguments[1] : "studio.manifest.page"
  var window: NSWindow!
  func applicationDidFinishLaunching(_ n: Notification) {
    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 360, height: 120), styleMask: [.titled], backing: .buffered, defer: false)
    window.title = "Passkey probe"; window.center(); window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    let provider = ASAuthorizationPlatformPublicKeyCredentialProvider(relyingPartyIdentifier: rp)
    let request = provider.createCredentialRegistrationRequest(challenge: Data("manifest-probe-challenge".utf8), name: "probe", userID: Data("probe-user".utf8))
    let controller = ASAuthorizationController(authorizationRequests: [request])
    controller.delegate = self; controller.presentationContextProvider = self
    controller.performRequests()
    DispatchQueue.main.asyncAfter(deadline: .now() + 60) { print("RESULT timeout"); exit(3) }
  }
  func presentationAnchor(for c: ASAuthorizationController) -> ASPresentationAnchor { window }
  func authorizationController(controller: ASAuthorizationController, didCompleteWithAuthorization a: ASAuthorization) {
    if let r = a.credential as? ASAuthorizationPlatformPublicKeyCredentialRegistration {
      print("RESULT ok clientDataJSON=\(String(data: r.rawClientDataJSON, encoding: .utf8) ?? "?")")
    } else { print("RESULT ok other") }
    exit(0)
  }
  func authorizationController(controller: ASAuthorizationController, didCompleteWithError e: Error) {
    let n = e as NSError
    print("RESULT error domain=\(n.domain) code=\(n.code) \(n.localizedDescription) \(n.userInfo)")
    exit(2)
  }
}
let app = NSApplication.shared
let probe = Probe()
app.delegate = probe
app.setActivationPolicy(.regular)
app.run()
