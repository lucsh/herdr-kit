// HerdrMeetingAlert: a meeting reminder card in the middle of every screen, above every app (full-screen
// ones included), with a ring. Herdr's `meeting-alert` mod launches it for each meeting; it needs no
// permissions of its own (the mod reads ~/.cache/herdr-calendar/today.json, written by HerdrCalendar).
//
//   HerdrMeetingAlert --id <id> --title <t> --start <iso> --end <iso> [--link <https url>] [--calendar <name>]
//                     [--sound <system sound>] [--silent] [--test] [--autoclose <seconds>]
//
// Enter joins (with the app config.json's openWith names for that service), Esc dismisses, Snooze brings it back in a minute. One alert per meeting: a marker file per
// id+start, created atomically, stops other Herdr windows or reloads from ringing twice (--test skips it).
import AppKit
import CryptoKit

/// The value after a flag, if any.
func arg(_ name: String) -> String? {
  let a = CommandLine.arguments
  guard let i = a.firstIndex(of: name), i + 1 < a.count else { return nil }
  return a[i + 1]
}
let has = { (name: String) in CommandLine.arguments.contains(name) }

let iso = ISO8601DateFormatter()
let title = arg("--title") ?? "Meeting"
let start = arg("--start").flatMap { iso.date(from: $0) } ?? Date().addingTimeInterval(60)
let end = arg("--end").flatMap { iso.date(from: $0) } ?? start.addingTimeInterval(1800)
let calendarName = arg("--calendar") ?? ""
// Only https links are opened: anyone can send an invite with any URL in it.
let link = arg("--link").flatMap { URL(string: $0) }.flatMap { $0.scheme == "https" ? $0 : nil }
let testMode = has("--test"), silent = has("--silent")

/// openWith from config.json beside the app: host suffix → app name, or "default" for the default browser.
let openWith: [String: String] = {
  let url = Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent("config.json")
  guard let data = try? Data(contentsOf: url), let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return [:] }
  return json["openWith"] as? [String: String] ?? [:]
}()

/// The app configured for a link's host (the longest matching suffix wins), or nil for the default browser.
func appFor(_ url: URL) -> String? {
  guard let host = url.host?.lowercased() else { return nil }
  guard let key = openWith.keys.filter({ host == $0.lowercased() || host.hasSuffix("." + $0.lowercased()) }).max(by: { $0.count < $1.count }),
        let app = openWith[key], app.lowercased() != "default" else { return nil }
  return app
}

/// A zoom.us/j/<id>?pwd=… link as the zoommtg:// link the Zoom app joins without a browser hop.
func zoomAppURL(_ url: URL) -> URL? {
  let parts = url.pathComponents
  guard let i = parts.firstIndex(of: "j"), i + 1 < parts.count, parts[i + 1].allSatisfy(\.isNumber) else { return nil }
  var c = URLComponents(); c.scheme = "zoommtg"; c.host = "zoom.us"; c.path = "/join"
  c.queryItems = [URLQueryItem(name: "action", value: "join"), URLQueryItem(name: "confno", value: parts[i + 1])]
  if let pwd = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "pwd" })?.value {
    c.queryItems?.append(URLQueryItem(name: "pwd", value: pwd))
  }
  return c.url
}

/// What Join opens: (app or nil for the default browser, URL).
func joinTarget(_ url: URL) -> (String?, URL) {
  guard let app = appFor(url) else { return (nil, url) }
  if app.lowercased().hasPrefix("zoom"), let z = zoomAppURL(url) { return (nil, z) }
  return (app, url)
}

/// Opens the call with its configured app, falling back to the default browser.
func openCall(_ url: URL) {
  let (app, target) = joinTarget(url)
  if let app {
    let p = Process()
    p.executableURL = URL(fileURLWithPath: "/usr/bin/open")
    p.arguments = ["-a", app, target.absoluteString]
    if (try? p.run()) != nil { p.waitUntilExit(); if p.terminationStatus == 0 { return } }
    NSWorkspace.shared.open(url)
  } else if !NSWorkspace.shared.open(target) {
    NSWorkspace.shared.open(url)
  }
}

if CommandLine.arguments.dropFirst().first == "--menu-bar" {
  let app = NSApplication.shared
  app.setActivationPolicy(.accessory)
  let menu = CalendarMenu()
  withExtendedLifetime(menu) { app.run() }
  exit(0)
}

// --resolve <url>: prints what Join would open, without opening anything.
if let r = arg("--resolve"), let u = URL(string: r) {
  let (app, target) = joinTarget(u)
  print("\(app ?? "default handler") <- \(target.absoluteString)")
  exit(0)
}
let soundName = arg("--sound") ?? "Submarine"

/// True the first time this meeting asks to alert; false when another launch already did.
func claim() -> Bool {
  if testMode { return true }
  let dir = URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent(".cache/herdr-calendar/alerted")
  try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
  let key = "\(arg("--id") ?? title)|\(iso.string(from: start))"
  let name = SHA256.hash(data: Data(key.utf8)).map { String(format: "%02x", $0) }.joined()
  return open(dir.appendingPathComponent(name).path, O_CREAT | O_EXCL | O_WRONLY, 0o600) >= 0
}
guard claim() else { exit(0) }

/// A borderless panel that can still take the keyboard (Enter / Esc).
final class AlertPanel: NSPanel {
  override var canBecomeKey: Bool { true }
  override var canBecomeMain: Bool { true }
}

/// Builds the panels, rings, and handles Join / Snooze / Dismiss.
final class Alert: NSObject {
  var panels: [AlertPanel] = []
  var countdowns: [NSTextField] = []
  var ringTimer: Timer?
  var rings = 0

  /// "Starts in 2 min", "Starting now", "Started 3 min ago".
  func countdownText() -> String {
    let s = Int(start.timeIntervalSinceNow.rounded())
    if s > 59 { return "Starts in \(Int((Double(s) / 60).rounded())) min" }
    if s > 5 { return "Starts in \(s) s" }
    if s >= -30 { return "Starting now" }
    return "Started \(max(1, -s / 60)) min ago"
  }

  /// "15:15 – 16:00 · calendar".
  func timeText() -> String {
    let f = DateFormatter(); f.dateFormat = "HH:mm"
    return "\(f.string(from: start)) – \(f.string(from: end))" + (calendarName.isEmpty ? "" : "  ·  \(calendarName)")
  }

  /// A plain label.
  func label(_ text: String, size: CGFloat, weight: NSFont.Weight, color: NSColor) -> NSTextField {
    let l = NSTextField(labelWithString: text)
    l.font = .systemFont(ofSize: size, weight: weight)
    l.textColor = color
    l.alignment = .center
    l.lineBreakMode = .byTruncatingTail
    l.maximumNumberOfLines = 2
    return l
  }

  /// A rounded push button wired to an action.
  func button(_ text: String, _ action: Selector, key: String = "", primary: Bool = false) -> NSButton {
    let b = NSButton(title: text, target: self, action: action)
    b.bezelStyle = .rounded
    b.controlSize = .large
    b.keyEquivalent = key
    if primary { b.bezelColor = .systemGreen }
    return b
  }

  /// One centered card on one screen.
  func makePanel(on screen: NSScreen) -> AlertPanel {
    let size = NSSize(width: 560, height: 260)
    let f = screen.visibleFrame
    let rect = NSRect(x: f.midX - size.width / 2, y: f.midY - size.height / 2, width: size.width, height: size.height)
    let p = AlertPanel(contentRect: rect, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    p.level = .screenSaver
    p.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary, .ignoresCycle]
    p.isOpaque = false
    p.backgroundColor = .clear
    p.hasShadow = true
    p.hidesOnDeactivate = false
    p.isMovableByWindowBackground = true

    let card = NSVisualEffectView(frame: NSRect(origin: .zero, size: size))
    card.material = .hudWindow
    card.blendingMode = .behindWindow
    card.state = .active
    card.appearance = NSAppearance(named: .vibrantDark)
    card.wantsLayer = true
    card.layer?.cornerRadius = 20
    card.layer?.masksToBounds = true
    card.layer?.borderWidth = 1
    card.layer?.borderColor = NSColor.white.withAlphaComponent(0.12).cgColor

    let countdown = label(countdownText(), size: 15, weight: .semibold, color: .systemOrange)
    countdowns.append(countdown)
    let heading = label(title, size: 26, weight: .bold, color: .white)
    let when = label(timeText(), size: 14, weight: .regular, color: NSColor.white.withAlphaComponent(0.65))

    var buttons: [NSButton] = []
    if link != nil { buttons.append(button("Join", #selector(join), key: "\r", primary: true)) }
    buttons.append(button("Snooze 1 min", #selector(snooze)))
    buttons.append(button("Dismiss", #selector(dismiss), key: "\u{1b}"))
    let row = NSStackView(views: buttons)
    row.orientation = .horizontal
    row.spacing = 12

    let stack = NSStackView(views: [countdown, heading, when, row])
    stack.orientation = .vertical
    stack.alignment = .centerX
    stack.spacing = 10
    stack.setCustomSpacing(22, after: when)
    stack.translatesAutoresizingMaskIntoConstraints = false
    card.addSubview(stack)
    NSLayoutConstraint.activate([
      stack.centerXAnchor.constraint(equalTo: card.centerXAnchor),
      stack.centerYAnchor.constraint(equalTo: card.centerYAnchor),
      stack.leadingAnchor.constraint(greaterThanOrEqualTo: card.leadingAnchor, constant: 28),
      stack.trailingAnchor.constraint(lessThanOrEqualTo: card.trailingAnchor, constant: -28),
      heading.widthAnchor.constraint(lessThanOrEqualToConstant: size.width - 56),
    ])
    p.contentView = card
    return p
  }

  /// Shows a card on every screen, takes the keyboard on the one with the pointer, and starts ringing.
  func show() {
    if panels.isEmpty { panels = NSScreen.screens.map(makePanel) }
    let mouse = NSEvent.mouseLocation
    let main = panels.first { $0.screen.map { NSMouseInRect(mouse, $0.frame, false) } ?? false } ?? panels.first
    for p in panels { p.orderFrontRegardless() }
    NSApp.activate(ignoringOtherApps: true)
    main?.makeKeyAndOrderFront(nil)
    ring()
  }

  /// Plays the ring twice every 2.5 s, eight times at most, so it can't go on forever.
  func ring() {
    ringTimer?.invalidate()
    rings = 0
    guard !silent else { return }
    let play = { [weak self] in
      guard let self else { return }
      self.rings += 1
      if self.rings > 8 { self.ringTimer?.invalidate(); return }
      NSSound(named: NSSound.Name(soundName))?.play()
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { NSSound(named: NSSound.Name(soundName))?.play() }
    }
    play()
    ringTimer = Timer.scheduledTimer(withTimeInterval: 2.5, repeats: true) { _ in play() }
  }

  /// Refreshes the countdown once a second.
  func tick() {
    for c in countdowns { c.stringValue = countdownText() }
  }

  /// Opens the call link and quits.
  @objc func join() {
    if let link { openCall(link) }
    NSApp.terminate(nil)
  }

  /// Hides the card and brings it back, ringing, in a minute.
  @objc func snooze() {
    ringTimer?.invalidate()
    for p in panels { p.orderOut(nil) }
    DispatchQueue.main.asyncAfter(deadline: .now() + 60) { [weak self] in self?.show() }
  }

  /// Quits.
  @objc func dismiss() {
    NSApp.terminate(nil)
  }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let alert = Alert()
alert.show()
Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in alert.tick() }
// Never stays up for good: gone 10 minutes after the start, 20 minutes after it opened, or --autoclose.
let limit = arg("--autoclose").flatMap(Double.init) ?? max(60, min(start.addingTimeInterval(600).timeIntervalSinceNow, 1200))
DispatchQueue.main.asyncAfter(deadline: .now() + limit) { NSApp.terminate(nil) }
app.run()
