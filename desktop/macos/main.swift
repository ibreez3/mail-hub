import Cocoa
import Foundation
import WebKit

struct ReadyInfo: Decodable {
  let url: String
  let port: Int
  let token: String
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
  private var window: NSWindow!
  private var webView: WKWebView!
  private var serverProcess: Process?
  private var stderrPipe: Pipe?
  private var sigtermSource: DispatchSourceSignal?
  private var loaded = false

  private func resolveRunServerPath() -> String? {
    let fm = FileManager.default
    var candidates: [String] = []

    if let envPath = ProcessInfo.processInfo.environment["MAIL_HUB_RUN_SERVER"],
       !envPath.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      candidates.append(envPath)
    }
    if let bundled = Bundle.main.resourceURL?.appendingPathComponent("app/scripts/run-server.sh").path {
      candidates.append(bundled)
    }
    let devFallback = Bundle.main.bundleURL
      .deletingLastPathComponent()
      .deletingLastPathComponent()
      .appendingPathComponent("scripts/run-server.sh")
      .path
    candidates.append(devFallback)

    return candidates.first(where: { fm.isExecutableFile(atPath: $0) })
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    setupSignalHandlers()
    setupMenus()
    setupWindow()
    startBackendServer()
  }

  private func setupSignalHandlers() {
    signal(SIGTERM, SIG_IGN)
    let src = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
    src.setEventHandler {
      NSApp.terminate(nil)
    }
    src.resume()
    self.sigtermSource = src
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
    return true
  }

  func applicationWillTerminate(_ notification: Notification) {
    stopBackendServer()
  }

  private func setupMenus() {
    let mainMenu = NSMenu()
    NSApp.mainMenu = mainMenu

    let appMenuItem = NSMenuItem()
    mainMenu.addItem(appMenuItem)
    let appMenu = NSMenu()
    appMenu.addItem(withTitle: "关于 Mail Hub", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
    appMenu.addItem(withTitle: "检查更新…", action: #selector(checkForUpdatesFromMenu), keyEquivalent: "")
    appMenu.addItem(NSMenuItem.separator())
    appMenu.addItem(withTitle: "隐藏 Mail Hub", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    appMenu.addItem(NSMenuItem.separator())
    appMenu.addItem(withTitle: "退出 Mail Hub", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
    appMenuItem.submenu = appMenu

    let editMenuItem = NSMenuItem()
    mainMenu.addItem(editMenuItem)
    let editMenu = NSMenu(title: "编辑")
    editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
    editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
    editMenu.addItem(NSMenuItem.separator())
    editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
    editMenu.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
    editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    editMenuItem.submenu = editMenu

    let viewMenuItem = NSMenuItem()
    mainMenu.addItem(viewMenuItem)
    let viewMenu = NSMenu(title: "视图")
    viewMenu.addItem(withTitle: "重新加载", action: #selector(reloadWebView), keyEquivalent: "r")
    viewMenuItem.submenu = viewMenu

    let windowMenuItem = NSMenuItem()
    mainMenu.addItem(windowMenuItem)
    let windowMenu = NSMenu(title: "窗口")
    windowMenu.addItem(withTitle: "最小化", action: #selector(NSWindow.miniaturize(_:)), keyEquivalent: "m")
    windowMenu.addItem(withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    windowMenuItem.submenu = windowMenu
  }

  @objc private func reloadWebView() {
    webView.reload()
  }

  @objc private func checkForUpdatesFromMenu() {
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    webView.evaluateJavaScript(
      "window.dispatchEvent(new CustomEvent('mail-hub:open-updates', { detail: { triggerCheck: true } }));",
      completionHandler: nil
    )
  }

  private func setupWindow() {
    let config = WKWebViewConfiguration()
    config.preferences.setValue(true, forKey: "developerExtrasEnabled")

    webView = WKWebView(frame: .zero, configuration: config)
    webView.navigationDelegate = self
    webView.uiDelegate = self
    webView.loadHTMLString(
      "<html><body style='font-family:-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;color:#64748b;'>正在启动 Mail Hub 本地服务...</body></html>",
      baseURL: nil
    )

    window = NSWindow(
      contentRect: NSRect(x: 0, y: 0, width: 1320, height: 840),
      styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered,
      defer: false
    )
    window.title = "Mail Hub"
    window.minSize = NSSize(width: 920, height: 600)
    window.center()
    window.contentView = webView
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
  }

  private func startBackendServer() {
    guard let runServerPath = resolveRunServerPath() else {
      showErrorPage("未找到内置或本地后端启动脚本 (scripts/run-server.sh)。请重新安装 Mail Hub.dmg 或在仓库目录执行 npm run build:desktop。")
      return
    }

    let process = Process()
    process.executableURL = URL(fileURLWithPath: "/bin/bash")
    process.arguments = [runServerPath, "--port", "0", "--json-ready"]

    var env = ProcessInfo.processInfo.environment
    env["MAIL_HUB_APP_PID"] = String(ProcessInfo.processInfo.processIdentifier)
    if Bundle.main.bundlePath.hasSuffix(".app") {
      env["MAIL_HUB_APP_BUNDLE_PATH"] = Bundle.main.bundlePath
    }
    if let appVersion = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String {
      env["MAIL_HUB_APP_VERSION"] = appVersion
    }
    process.environment = env

    let stdoutPipe = Pipe()
    let errPipe = Pipe()
    process.standardOutput = stdoutPipe
    process.standardError = errPipe
    self.serverProcess = process
    self.stderrPipe = errPipe

    var buffer = Data()
    stdoutPipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
      let chunk = handle.availableData
      if chunk.isEmpty {
        handle.readabilityHandler = nil
        return
      }
      buffer.append(chunk)
      if let newlineRange = buffer.firstRange(of: Data([0x0A])) {
        let lineData = buffer.subdata(in: 0..<newlineRange.lowerBound)
        handle.readabilityHandler = nil
        if let info = try? JSONDecoder().decode(ReadyInfo.self, from: lineData),
           let targetUrl = URL(string: info.url) {
          DispatchQueue.main.async {
            guard let self = self, !self.loaded else { return }
            self.loaded = true
            self.webView.load(URLRequest(url: targetUrl))
          }
        }
      }
    }

    process.terminationHandler = { [weak self] proc in
      DispatchQueue.main.async {
        guard let self = self, !self.loaded else { return }
        let errData = errPipe.fileHandleForReading.readDataToEndOfFile()
        let errStr = String(data: errData, encoding: .utf8) ?? "未知错误"
        self.showErrorPage("本地邮件服务退出 (code \(proc.terminationStatus)):\n\(errStr)")
      }
    }

    do {
      try process.run()
    } catch {
      showErrorPage("启动本地服务失败: \(error.localizedDescription)")
    }
  }

  private func showErrorPage(_ message: String) {
    let escaped = message
      .replacingOccurrences(of: "&", with: "&amp;")
      .replacingOccurrences(of: "<", with: "&lt;")
      .replacingOccurrences(of: ">", with: "&gt;")
    let html = """
      <html><body style="font-family:-apple-system,sans-serif;padding:32px;color:#dc2626;background:#f8fafc;">
      <h3>Mail Hub 启动失败</h3>
      <pre style="white-space:pre-wrap;color:#0f172a;background:#fff;padding:14px;border-radius:8px;border:1px solid #e2e8f0;">\(escaped)</pre>
      </body></html>
      """
    webView.loadHTMLString(html, baseURL: nil)
  }

  private func stopBackendServer() {
    if let proc = serverProcess, proc.isRunning {
      proc.terminate()
    }
    serverProcess = nil
  }

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    if let url = navigationAction.request.url,
       let scheme = url.scheme?.lowercased(),
       (scheme == "http" || scheme == "https"),
       url.host != "127.0.0.1" && url.host != "localhost" {
      NSWorkspace.shared.open(url)
      decisionHandler(.cancel)
      return
    }
    decisionHandler(.allow)
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptAlertPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping () -> Void
  ) {
    let alert = NSAlert()
    alert.messageText = "Mail Hub"
    alert.informativeText = message
    alert.addButton(withTitle: "确定")
    alert.runModal()
    completionHandler()
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptConfirmPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping (Bool) -> Void
  ) {
    let alert = NSAlert()
    alert.messageText = "Mail Hub"
    alert.informativeText = message
    alert.addButton(withTitle: "确定")
    alert.addButton(withTitle: "取消")
    let res = alert.runModal()
    completionHandler(res == .alertFirstButtonReturn)
  }

  func webView(
    _ webView: WKWebView,
    runOpenPanelWith parameters: WKOpenPanelParameters,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping ([URL]?) -> Void
  ) {
    let panel = NSOpenPanel()
    panel.canChooseFiles = true
    panel.canChooseDirectories = false
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.begin { response in
      if response == .OK {
        completionHandler(panel.urls)
      } else {
        completionHandler(nil)
      }
    }
  }

  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    if let url = navigationAction.request.url,
       let scheme = url.scheme?.lowercased(),
       (scheme == "http" || scheme == "https" || scheme == "mailto") {
      NSWorkspace.shared.open(url)
    }
    return nil
  }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.setActivationPolicy(.regular)
app.delegate = delegate
app.run()
