// How notifications look. Anything can post one with notify({ title, body,
// level, icon, action }); replace this mod to restyle them all. Click to
// run its action (e.g. go to the agent) and dismiss it.
// herdr-kit: a copy of Herdr's `toast` that sends agent notifications to macOS as banners
// (HerdrNotify.app, ~/.local/share/herdr-notify) instead of drawing them; see route.js.

import { View, div, image } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { props, closeOverlay, run, theme, exec, home, readTextFile, window, layoutOptions } from "herdr";
import { route } from "./route.js";

const DOT = { error: "blocked", warning: "working", success: "done", info: "accent" };

export default class Toast extends View {
  /** An agent notification waits (drawn as nothing) while it's handed to HerdrNotify; if that can't
   *  happen (banners not allowed, helper missing) it's drawn in-app as usual. */
  init(_props, cx) {
    const p = props() ?? {};
    // Banners come from HerdrNotify.app, so only on macOS; elsewhere agent alerts stay in-app.
    // Agent banners switched off in Settings (feature_agent_banners): the alert stays in-app.
    this.pending = p.action?.name === "agent.focus" && window()?.platform === "macos" && layoutOptions()?.feature_agent_banners !== false;
    if (!this.pending) return;
    cx.spawn(async (cx) => {
      const notifyRaw = await readTextFile(`${home()}/.cache/herdr-github/notify.json`).catch(() => null);
      const banner = route(p, notifyRaw);
      if (banner) {
        const app = `${home()}/.local/share/herdr-notify/HerdrNotify.app`;
        const sent = await exec("open", ["-n", "-g", "-a", app, "--args", "--title", banner.title, "--body", banner.body,
          "--do", banner.do, "--do-args", banner.doArgs]).catch(() => null);
        if (sent?.code === 0) { closeOverlay(p.overlay); return; }
      }
      this.pending = false;
      cx.notify();
    });
  }

  render(cx) {
    if (this.pending) return div();
    const t = theme();
    const p = props() ?? {};
    const login = /^([a-z0-9][a-z0-9_.-]{0,31}) needs login; run hc machine login \1$/.exec(p.body ?? "");
    const command = login ? `hc machine login ${login[1]}` : null;
    return h_flex()
      .id("toast")
      .size_full()
      .px(18)
      .gap(12)
      .items_center()
      .bg(t.popover)
      .cursor_pointer()
      .hover((s) => s.bg(t.hover))
      .on_click(() => {
        if (p.action?.name) run(p.action.name, p.action.args ?? {});
        closeOverlay(p.overlay);
      })
      .child(p.icon ? image(p.icon).w(18).h(18).flex_none() : div().size(8).rounded(4).flex_none().bg(t[DOT[p.level] ?? "accent"]))
      .child(
        v_flex()
          .flex_1()
          .overflow_hidden()
          .child(div().truncate().font_semibold().text_size(13).text_color(t.foreground).child(login ? `${login[1]} needs a login: run` : p.title ?? ""))
          .when(!login && Boolean(p.body), (el) => el.child(div().truncate().text_size(12).text_color(t.muted).child(p.body ?? "")))
          .when(Boolean(login), (el) => el.child(h_flex().gap(8).items_center()
            .child(div().flex_1().min_w(0).truncate().tooltip(command).text_size(12).text_color(t.muted).child(command))
            .child(div().id("toast-login-copy").flex_none().px(6).py(3).rounded(4).bg(t.raised)
              .text_size(12).text_color(t.foreground).cursor_pointer().hover(s => s.bg(t.hover))
              .on_click((_e, cx) => { cx.stop_propagation(); cx.write_to_clipboard(command); this.copied = true; cx.notify(); })
              .child(this.copied ? "Copied" : "Copy")))),
      );
  }
}
