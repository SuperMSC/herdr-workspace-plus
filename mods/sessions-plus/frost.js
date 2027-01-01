import { div } from "gpui-kit";
import { h_flex, v_flex, Slider, SliderState, SliderTrack, SliderIndicator, SliderThumb, Input, InputState } from "gpui-base";
import { appHome, checking, exec, layout, readTextFile, shared, writeTextFile } from "herdr";
import { adjustableFrost, frostImage, parsePercent } from "./frost-model.js";
import { field } from "./glass.js";
import { TYPE } from "./type-scale.js";

// Retain a target and a committed value separately from the drag. An unrelated
// layout edit must survive a save, even if the image took a moment to prepare.
export default class Frost {
  static available() { return adjustableFrost(layout()) !== null; }

  constructor(name, node) {
    this.name = name;
    this.node = node || "node";
    this.saved = adjustableFrost(layout());
    this.slider = SliderState.new({ min: 0, max: 100, value: this.saved, step: 1 });
    this.input = InputState.new({ value: String(this.saved) });
    this.slider.on("change", (value, cx) => {
      this.input.set_value(String(Math.round(value)));
      this.error = "";
      cx.notify();
    });
    this.slider.on("release", (value, cx) => this.commit(Math.round(value), cx));
    const submit = (_event, cx) => this.commit(parsePercent(this.input.value()), cx);
    this.input.on("submit", submit);
    this.input.on("blur", submit);
  }

  close() {
    this.closed = true;
    this.input.release(); this.slider.release();
  }

  commit(value, cx) {
    if (this.closed || checking() || this.busy) return;
    if (value === null) {
      this.error = "Enter a whole number from 0 to 100.";
      cx.notify(); return;
    }
    this.error = "";
    this.slider.set_value(value); this.input.set_value(String(value));
    if (value === this.saved) { cx.notify(); return; }
    this.busy = true;
    cx.notify();
    cx.spawn(async cx => {
      try {
        await this.save(value);
        this.saved = value;
      } catch (error) {
        if (this.closed) return;
        this.error = error.message || "Could not save window transparency.";
        this.input.set_value(String(this.saved)); this.slider.set_value(this.saved);
      } finally {
        this.busy = false;
        if (!this.closed) cx.notify();
      }
    });
  }

  async save(percent) {
    const current = () => {
      if (this.closed || shared("layout") !== this.name || !/^[^/\\\x00-\x1f:]+$/.test(this.name) ||
          adjustableFrost(layout()) !== this.saved) throw new Error("Layout changed. Reopen Workspace settings.");
    };
    current();
    const home = appHome(), file = home + "/layouts/" + this.name + ".json", image = frostImage(percent);
    if (image.startsWith("data/")) {
      const result = await exec(this.node, [home + "/mods/sessions-plus/frost-background.mjs", String(percent)], { timeout: 7000 });
      if (result.code || JSON.parse(result.stdout).image !== image) throw new Error("Could not prepare glass. Check that Node.js 22+ is available.");
    }
    const raw = await readTextFile(file), root = JSON.parse(raw);
    current();
    if (adjustableFrost(root) !== this.saved) throw new Error("Background changed. Reopen Workspace settings.");
    root.background.image = image;
    await writeTextFile(file, JSON.stringify(root, null, 2) + "\n", raw);
  }

  render(t, ready) {
    const disabled = !ready || this.busy;
    return v_flex().id("glass-transparency").flex_none().p(12).gap(6).rounded(10).bg(t.hover)
      .child(h_flex().items_center().gap(8)
        .child(div().flex_1().font_medium().child("Window transparency"))
        .child(field(t, h_flex().w(72).h(27).items_center().px(8).gap(3), false, t.surface)
          .child(Input.new(this.input).flex_1().min_w(0).h_full().disabled(disabled).accessibility_label("Window transparency percentage"))
          .child(div().text_size(TYPE.sm).text_color(t.muted).child("%"))))
      .child(h_flex().px(8).child(Slider.new(this.slider).w_full().disabled(disabled).accessibility_label("Window transparency")
        .child(SliderTrack.new(this.slider).flex().items_center().h(24).w_full()
          .child(SliderIndicator.new(this.slider).relative().w_full().h(5).rounded(3).bg(t.border)
            .range_style(fill => fill.rounded(3).bg(t.accent))
            .child(SliderThumb.new(this.slider).size(16).rounded(8).bg(t.accent).ml(-8).mt(-5.5).shadow_sm())))))
      .child(div().text_size(TYPE.sm).text_color(this.error ? t.ansi1 : t.muted)
        .child(this.error || (this.busy ? "Saving…" : "Maximum at the edges. The terminal area stays darker.")));
  }
}
