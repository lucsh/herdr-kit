// GitHub banners on Windows: Windows PowerShell shows a toast notification, and clicking it opens the PR.
// The text travels base64-encoded inside an -EncodedCommand, so no quoting can break it.

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Base64 of a byte array. */
function base64(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b = 0, c = 0] = [bytes[i], bytes[i + 1], bytes[i + 2]];
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63] + (i + 1 < bytes.length ? B64[(n >> 6) & 63] : "=") + (i + 2 < bytes.length ? B64[n & 63] : "=");
  }
  return out;
}

/** UTF-8 bytes of a string. */
function utf8(text) {
  const bytes = [];
  for (const ch of String(text ?? "")) {
    const c = ch.codePointAt(0);
    if (c < 0x80) bytes.push(c);
    else if (c < 0x800) bytes.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) bytes.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else bytes.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return bytes;
}

/** UTF-16LE bytes of a string, which is what -EncodedCommand expects. */
function utf16le(text) {
  const bytes = [];
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); bytes.push(c & 255, c >> 8); }
  return bytes;
}

// Windows PowerShell's own app id: toasts need a registered app to come from.
const APP_ID = "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe";

/** The PowerShell script that shows one toast; `url` is opened when it's clicked. */
export function toastScript({ title, body, url }) {
  const lit = (s) => `(D '${base64(utf8(s))}')`;
  return [
    "$ErrorActionPreference='Stop';$ProgressPreference='SilentlyContinue'",
    "function D($x){[Security.SecurityElement]::Escape([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($x)))}",
    `$t=${lit(title)};$b=${lit(body)};$u=${lit(url)}`,
    "[void][Windows.UI.Notifications.ToastNotificationManager,Windows.UI.Notifications,ContentType=WindowsRuntime]",
    "[void][Windows.Data.Xml.Dom.XmlDocument,Windows.Data.Xml.Dom,ContentType=WindowsRuntime]",
    "$x=New-Object Windows.Data.Xml.Dom.XmlDocument",
    "$l=if($u){\" activationType='protocol' launch='$u'\"}else{''}",
    "$x.LoadXml(\"<toast$l><visual><binding template='ToastGeneric'><text>$t</text><text>$b</text></binding></visual></toast>\")",
    `[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('${APP_ID}').Show([Windows.UI.Notifications.ToastNotification]::new($x))`,
  ].join("\n");
}

/** The powershell.exe arguments that show the toast for banner `b` ({ title, body, url }). */
export function toastArgs(b) {
  return ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", base64(utf16le(toastScript(b)))];
}
