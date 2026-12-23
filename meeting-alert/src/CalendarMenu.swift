import AppKit
import SwiftUI

private struct MenuState: Decodable {
  let title: String
  let start: Date?
  let until: Double
}

private struct Day: Decodable {
  struct Event: Decodable {
    let title, calendar, color: String
    let start, end: Date
    let all_day, declined: Bool
    let location, link: String?

    var call: URL? {
      guard let link, let url = URL(string: link), url.scheme == "https", url.host != nil else { return nil }
      return url
    }

    var tint: Color {
      let rgb = UInt64(color.dropFirst(), radix: 16) ?? 0x888888
      return Color(red: Double(rgb >> 16 & 255) / 255, green: Double(rgb >> 8 & 255) / 255, blue: Double(rgb & 255) / 255)
    }
  }

  let events: [Event]

  var timed: [Event] {
    var rows: [Event] = []
    for event in events where !event.all_day {
      if let i = rows.firstIndex(where: { $0.title == event.title && $0.start == event.start && $0.end == event.end }) {
        if rows[i].call == nil && event.call != nil { rows[i] = event }
      } else {
        rows.append(event)
      }
    }
    return rows
  }
}

private func duration(_ minutes: Int) -> String {
  if minutes < 60 { return "\(minutes)m" }
  return "\(minutes / 60)h" + (minutes % 60 == 0 ? "" : " \(minutes % 60)m")
}

private struct Agenda: View {
  let events: [Day.Event]
  let now: Date
  let join: (URL) -> Void
  @State private var showEarlier = false
  private let accent = Color(red: 0.92, green: 0.26, blue: 0.34)

  private func time(_ date: Date) -> String {
    date.formatted(.dateTime.hour(.twoDigits(amPM: .omitted)).minute(.twoDigits).locale(Locale(identifier: "en_GB")))
  }

  private func row(_ event: Day.Event) -> some View {
    let current = event.start <= now && now < event.end
    let past = event.end <= now
    return HStack(spacing: 9) {
      VStack(alignment: .trailing, spacing: 4) {
        Text(time(event.start))
        Text(duration(Int(event.end.timeIntervalSince(event.start) / 60))).foregroundStyle(.secondary)
      }
      .font(.system(size: 11.5)).monospacedDigit().frame(width: 42, alignment: .trailing)
      Capsule().fill(event.tint).frame(width: 3, height: 36)
      VStack(alignment: .leading, spacing: 4) {
        Text(event.title).font(.system(size: 13, weight: .medium)).strikethrough(event.declined).help(event.title)
        Text(current ? "now · ends \(time(event.end))" : event.location ?? event.calendar)
          .font(.system(size: 11)).foregroundStyle(.secondary)
      }
      .lineLimit(1)
      Spacer(minLength: 0)
      if !past, let url = event.call {
        Button { join(url) } label: {
          Text("Join").font(.system(size: 11.5, weight: .medium)).padding(.horizontal, 9).frame(height: 22)
            .background(current ? accent : .white.opacity(0.08), in: RoundedRectangle(cornerRadius: 6))
        }.buttonStyle(.plain)
      }
    }
    .padding(.horizontal, 8).frame(height: 50)
    .background(current ? accent.opacity(0.12) : .clear, in: RoundedRectangle(cornerRadius: 7))
    .opacity(past || event.declined ? 0.5 : 1)
  }

  var body: some View {
    let earlier = events.filter { $0.end <= now }
    let remaining = events.filter { $0.end > now }
    let rows = max(1, remaining.count) + (showEarlier ? earlier.count : 0)
    ScrollView {
      VStack(alignment: .leading, spacing: 0) {
        if !earlier.isEmpty {
          Button { showEarlier.toggle() } label: {
            HStack(spacing: 6) {
              Image(systemName: showEarlier ? "chevron.down" : "chevron.right").font(.system(size: 9))
              Text("Earlier · \(earlier.count)").font(.system(size: 11))
            }.foregroundStyle(.secondary).padding(.horizontal, 10).frame(height: 24)
          }.buttonStyle(.plain)
          if showEarlier {
            ForEach(earlier.indices, id: \.self) { row(earlier[$0]) }
          }
        }
        ForEach(remaining.indices, id: \.self) { i in
          if remaining[i].start <= now { row(remaining[i]) }
        }
        HStack(spacing: 6) {
          Text(time(now)).font(.system(size: 10.5)).monospacedDigit().frame(width: 42, alignment: .trailing)
          Circle().frame(width: 6, height: 6)
          Rectangle().frame(height: 1)
        }.foregroundStyle(accent).padding(.horizontal, 8).frame(height: 16)
        if remaining.isEmpty {
          Text(earlier.isEmpty ? "No meetings today" : "No more meetings today")
            .font(.system(size: 13)).foregroundStyle(.secondary).frame(maxWidth: .infinity).frame(height: 50)
        }
        ForEach(remaining.indices, id: \.self) { i in
          if remaining[i].start > now { row(remaining[i]) }
        }
      }
      .padding(8)
    }
    .frame(width: 440, height: min(460, CGFloat(rows * 50 + (earlier.isEmpty ? 32 : 56))))
    .background(Color(red: 0.094, green: 0.102, blue: 0.09))
    .preferredColorScheme(.dark)
  }
}

private final class MenuLabel: NSTextField {
  override func hitTest(_ point: NSPoint) -> NSView? { nil }
}

final class CalendarMenu: NSObject {
  private static let countdownWidth: CGFloat = 88
  private let dir = URL(fileURLWithPath: NSHomeDirectory()).appendingPathComponent(".cache/herdr-calendar")
  private let item: NSStatusItem
  private let name = MenuLabel(labelWithString: ""), countdown = MenuLabel(labelWithString: "")
  private let popover = NSPopover()
  private let hover = NSPanel(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: true)
  private let decoder = JSONDecoder()

  override init() {
    // Multiple Herdr windows can launch the helper. Only one owns the menu item.
    let lock = open(dir.appendingPathComponent("menu-bar.lock").path, O_CREAT | O_RDWR, 0o600)
    guard lock >= 0, flock(lock, LOCK_EX | LOCK_NB) == 0 else { exit(0) }
    item = NSStatusBar.system.statusItem(withLength: Self.countdownWidth)
    super.init()
    decoder.dateDecodingStrategy = .iso8601
    item.autosaveName = "HerdrNextMeeting"
    guard let button = item.button else { exit(1) }
    button.target = self
    button.action = #selector(toggle)
    button.addTrackingArea(NSTrackingArea(rect: .zero, options: [.inVisibleRect, .mouseEnteredAndExited, .activeAlways], owner: self))
    hover.level = .popUpMenu
    hover.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
    hover.hidesOnDeactivate = false
    hover.ignoresMouseEvents = true
    hover.isOpaque = false
    hover.backgroundColor = .clear
    hover.hasShadow = true
    for field in [name, countdown] {
      field.font = .systemFont(ofSize: 10, weight: .semibold)
      field.alignment = .center
      field.lineBreakMode = .byTruncatingTail
      field.maximumNumberOfLines = 1
      field.translatesAutoresizingMaskIntoConstraints = false
      button.addSubview(field)
      field.widthAnchor.constraint(equalTo: button.widthAnchor, constant: -12).isActive = true
      field.centerXAnchor.constraint(equalTo: button.centerXAnchor).isActive = true
    }
    name.bottomAnchor.constraint(equalTo: button.centerYAnchor, constant: 1).isActive = true
    countdown.topAnchor.constraint(equalTo: button.centerYAnchor, constant: -1).isActive = true
    popover.behavior = .transient
    refresh()
    Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in self?.refresh() }
  }

  private func refresh() {
    let now = Date()
    guard let data = try? Data(contentsOf: dir.appendingPathComponent("next.json")),
          let next = try? decoder.decode(MenuState.self, from: data),
          next.until > now.timeIntervalSince1970 * 1000 else { exit(0) }
    let minutes = next.start.map { Int(ceil($0.timeIntervalSince(now) / 60)) } ?? 0
    let idle = minutes <= 0
    let label = idle ? "Today’s schedule" : next.title.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
    if name.isHidden != idle {
      name.isHidden = idle
      countdown.isHidden = idle
      item.length = idle ? NSStatusItem.squareLength : Self.countdownWidth
      item.button?.image = idle ? NSImage(systemSymbolName: "calendar", accessibilityDescription: label) : nil
    }
    if name.stringValue != label {
      name.stringValue = label
      if hover.isVisible { showTitle() }
    }
    countdown.stringValue = idle ? "" : "in \(duration(minutes))"
    item.button?.setAccessibilityLabel(idle ? label : "\(label) \(countdown.stringValue)")
    if popover.isShown { updateAgenda() }
  }

  @objc private func mouseEntered(_ event: NSEvent) {
    if !popover.isShown { perform(#selector(showTitle), with: nil, afterDelay: 0.2) }
  }

  @objc private func mouseExited(_ event: NSEvent) {
    hideTitle()
  }

  @objc private func showTitle() {
    guard let window = item.button?.window, let screen = window.screen, !popover.isShown else { return }
    let host = NSHostingController(rootView: Text(verbatim: name.stringValue)
      .font(.system(size: 12, weight: .medium)).foregroundStyle(.white)
      .fixedSize(horizontal: false, vertical: true)
      .padding(.horizontal, 10).padding(.vertical, 6)
      .background(Color(white: 0.13), in: RoundedRectangle(cornerRadius: 7)))
    host.sizingOptions = []
    let size = host.sizeThatFits(in: NSSize(width: 360, height: screen.frame.height))
    let x = min(max(window.frame.midX - size.width / 2, screen.frame.minX + 6), screen.frame.maxX - size.width - 6)
    hover.contentViewController = host
    hover.setFrame(NSRect(x: x, y: window.frame.minY - size.height - 4, width: size.width, height: size.height), display: false)
    hover.orderFrontRegardless()
  }

  private func hideTitle() {
    NSObject.cancelPreviousPerformRequests(withTarget: self, selector: #selector(showTitle), object: nil)
    hover.orderOut(nil)
  }

  private func updateAgenda() {
    guard let data = try? Data(contentsOf: dir.appendingPathComponent("today.json")),
          let day = try? decoder.decode(Day.self, from: data) else {
      popover.close()
      popover.contentViewController = nil
      return
    }
    let agenda = Agenda(events: day.timed, now: Date()) { [weak self] url in
      self?.popover.close()
      openCall(url)
    }
    if let host = popover.contentViewController as? NSHostingController<Agenda> {
      host.rootView = agenda
    } else {
      let host = NSHostingController(rootView: agenda)
      host.sizingOptions = [.preferredContentSize]
      popover.contentViewController = host
    }
  }

  @objc private func toggle(_ button: NSStatusBarButton) {
    hideTitle()
    if popover.isShown { popover.close(); return }
    updateAgenda()
    guard popover.contentViewController != nil else { return }
    popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
  }
}
