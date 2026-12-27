import { hoverHint } from "./glass.js";
import { TYPE } from "./type-scale.js";
import { closeButton } from "./icons.js";
// Replace for content search: previews every replacement against file text read once, then
// writes each file only if it still holds that text. Remote folders are never written.
import { div } from 'gpui-kit';
import { v_flex, h_flex, Input, InputState } from 'gpui-base';
import { readTextFile, writeTextFile, exec } from 'herdr';
import { groupedMatches } from './search-model.js';
import { hn } from './names.js';
import { buildPreview, withReplacement, captureFiles, replacePlan, planCounts, replaceLabel, applyPlan, undoReplace, matchKey, REPLACE_LIMIT } from './replace-model.js';
import { clip as clipText, wellFormed } from "./text-safe.js";

const clip = (text, size) => text.length > size ? clipText(text, size) + '…' : wellFormed(text);
const files = count => `${count} file${count === 1 ? '' : 's'}`;
// A workspace folder's name, or its path when it has none; drawn as an alias under Hide names.
const rootLabel = name => typeof name === 'string' && /^[~/]/.test(name) ? hn.path(name) : hn.name(name);
const fileLabel = item => item.rootName ? `${rootLabel(item.rootName)} · ${item.path}` : item.path;
// A folder's real path, so a file under a folder and a symbolic link to it is previewed once.
async function realRoot(root) {
  const output = await exec('/bin/pwd', ['-P'], { cwd: root, timeout: 5000 });
  const path = output.code === 0 ? String(output.stdout || '').trim() : '';
  return path.startsWith('/') ? path : root;
}

export default class Replace {
  constructor(search) {
    this.search = search; this.open = false; this.revision = 0;
    this.preview = null; this.loading = false; this.error = null;
    this.excluded = new Set(); this.excludedFiles = new Set();
    this.confirming = null; this.busy = null; this.summary = null; this.undo = null; this.armed = null;
    this.input = InputState.new({ placeholder: 'Replace with…' });
    this.input.on('change', (_e, cx) => this.retext(cx));
    this.input.on('submit', (_e, cx) => this.ask(cx));
  }
  regex() { return Boolean(this.options?.regex); }
  /** Opens or closes the Replace row; opening previews the current results. */
  toggle(cx) {
    this.open = !this.open; this.reset(); this.confirming = null;
    if (this.open) { this.input.focus?.(); const { matches, searchedOptions } = this.search; if (matches.length && searchedOptions && !this.search.loading) this.capture(cx, matches, searchedOptions); }
    cx.notify();
  }
  reset() { ++this.revision; this.preview = null; this.loading = false; this.error = null; this.confirming = null; this.excluded.clear(); this.excludedFiles.clear(); }
  /** Reads each result file once; Apply later writes against exactly this text. */
  capture(cx, matches, options) {
    this.reset();
    if (!this.open || !matches.length) return;
    const revision = this.revision, search = this.search;
    const targets = groupedMatches(matches).map(group => ({ key: group.key || group.path, path: group.path, rootName: group.rootName,
      root: group.root || search.root, on: group.root ? group.on ?? null : search.on ?? null }));
    this.loading = true; this.options = options;
    cx.spawn(async cx => {
      try {
        const captures = await captureFiles(targets, path => readTextFile(path), { stale: () => this.disposed || revision !== this.revision, resolveRoot: realRoot });
        if (this.disposed || revision !== this.revision) return;
        this.preview = buildPreview(captures, options, this.input.value());
        this.error = this.preview.error;
      } catch (error) { if (revision === this.revision) this.error = String(error.message || error); }
      finally { if (revision === this.revision) this.loading = false; if (!this.disposed) cx.notify(); }
    });
  }
  retext(cx) {
    if (!this.preview?.files.length) return;
    this.preview = withReplacement(this.preview, this.input.value(), this.regex()); this.confirming = null; cx.notify();
  }
  plan() { return replacePlan(this.preview, this.excluded, this.excludedFiles); }
  /** The confirmation step: Apply never writes on the first click or Enter. */
  ask(cx) {
    if (this.busy || this.loading) return;
    const counts = planCounts(this.plan());
    if (!counts.matches) return;
    this.confirming = counts; this.summary = null; cx.notify();
  }
  apply(cx) {
    if (this.busy || !this.confirming) return;
    const plan = this.plan(), counts = planCounts(plan);
    // The confirmed numbers must be the numbers written.
    if (counts.matches !== this.confirming.matches || counts.files !== this.confirming.files) { this.confirming = null; cx.notify(); return; }
    this.busy = 'replace'; this.confirming = null; cx.notify();
    cx.spawn(async cx => {
      try {
        const result = await applyPlan(plan, { write: writeTextFile, read: path => readTextFile(path) });
        if (result.undo) this.undo = result.undo;
        this.summary = { kind: 'replace', ...result };
      } catch (error) { this.summary = { kind: 'error', message: String(error.message || error) }; }
      finally { this.busy = null; if (!this.disposed) { this.search.run(cx); cx.notify(); } }
    });
  }
  undoLast(cx) {
    if (this.busy || !this.undo) return;
    if (this.armed !== 'undo') {
      this.armed = 'undo';
      cx.timer.after(3000, cx => { if (this.armed === 'undo') { this.armed = null; if (!this.disposed) cx.notify(); } });
      cx.notify(); return;
    }
    const undo = this.undo; this.armed = null; this.busy = 'undo'; this.confirming = null; cx.notify();
    cx.spawn(async cx => {
      try {
        const result = await undoReplace(undo, { write: writeTextFile, read: path => readTextFile(path) });
        if (this.undo === undo) this.undo = null;
        this.summary = { kind: 'undo', ...result };
      } catch (error) { this.summary = { kind: 'error', message: String(error.message || error) }; }
      finally { this.busy = null; if (!this.disposed) { this.search.run(cx); cx.notify(); } }
    });
  }
  toggleMatch(file, item, cx) {
    const key = matchKey(file, item);
    if (this.excludedFiles.has(file.key)) {
      // Every match of an excluded file shows unticked: ticking one includes that match alone.
      this.excludedFiles.delete(file.key);
      for (const other of file.replacements) this.excluded.add(matchKey(file, other));
      this.excluded.delete(key);
    } else this.excluded.has(key) ? this.excluded.delete(key) : this.excluded.add(key);
    this.confirming = null; cx.notify();
  }
  /** The file switch follows what it shows: unticked (file or every match off) includes all matches. */
  toggleFile(file, cx) {
    const keys = file.replacements.map(item => matchKey(file, item));
    const included = this.excludedFiles.has(file.key) ? 0 : keys.filter(key => !this.excluded.has(key)).length;
    if (included) this.excludedFiles.add(file.key);
    else { this.excludedFiles.delete(file.key); for (const key of keys) this.excluded.delete(key); }
    this.confirming = null; cx.notify();
  }
  close() { this.disposed = true; ++this.revision; this.input?.release(); }
  check(id, checked, label, action, t) {
    return hoverHint(t, id, div().id(id).w(16).h(16).flex_none().flex().items_center().justify_center().rounded(3).border_1().border_color(checked ? t.accent : t.border)
      .bg(checked ? t.selected : t.background).text_size(TYPE.xs).text_color(t.accent).cursor_pointer().accessibility_label(label)
      .on_click((e, cx) => { cx.stop_propagation(); action(e, cx); }).child(checked ? '✓' : ''), label);
  }
  /** The Replace field, Apply, Undo, confirmation and the last result. */
  controls(t) {
    const busy = Boolean(this.busy), counts = this.preview ? planCounts(this.plan()) : { matches: 0, files: 0 };
    const ready = counts.matches > 0 && !busy && !this.loading;
    const skipped = this.preview?.skipped.length || 0;
    const status = this.busy === 'replace' ? 'Replacing…' : this.busy === 'undo' ? 'Restoring…' : this.loading ? 'Preparing preview…'
      : this.error ? this.error : this.preview ? `${this.preview.total} replacements in ${files(this.preview.files.length)}${skipped ? ` · ${skipped} skipped` : ''}` : '';
    const summary = this.summary, lines = summary?.skipped?.slice(0, 6) || [];
    return v_flex().id('replace-controls').flex_none().gap(6)
      .child(h_flex().flex_none().gap(5).items_center()
        .child(Input.new(this.input).h(30).flex_1().min_w(80).px(8).rounded(5).bg(t.surface).border_1().border_color(t.input))
        .child(hoverHint(t, 'replace-apply', div().id('replace-apply').px(9).py(5).rounded(5).flex_none().font_medium().text_size(TYPE.sm)
          .bg(ready ? t.solid : t.surface).text_color(ready ? t.solid_foreground : t.dim).disabled(!ready)
          .when(ready, el => el.cursor_pointer()).when(!ready, el => el.cursor_default())
          .on_click((_e, cx) => { if (ready) this.ask(cx); }).child(replaceLabel(counts)), `Preview first, then confirm\nWrites only files unchanged since the preview · up to ${REPLACE_LIMIT} replacements · files up to 1 MB`))
        .when(Boolean(this.undo), el => el.child(this.search.chip('replace-undo', this.armed === 'undo' ? `Undo replace in ${files(this.undo.files.length)}?` : 'Undo last replace', this.armed === 'undo',
          (_e, cx) => this.undoLast(cx), t, 'Restore the files the last replace wrote, if they have not changed since'))))
      .when(Boolean(status), el => el.child(div().flex_none().text_size(TYPE.sm).text_color(this.error ? t.blocked : t.dim).child(status)))
      .when(Boolean(this.confirming), el => el.child(h_flex().id('replace-confirm').flex_none().gap(6).items_center().p(6).rounded(5).bg(t.surface).border_1().border_color(t.working)
        .child(div().flex_1().min_w(0).child(`${replaceLabel(this.confirming)}? Files changed since the preview are skipped.`))
        .child(div().id('replace-confirm-apply').px(9).py(4).rounded(5).flex_none().cursor_pointer().bg(t.solid).text_color(t.solid_foreground).on_click((_e, cx) => this.apply(cx)).child('Replace'))
        .child(this.search.chip('replace-confirm-cancel', 'Cancel', false, (_e, cx) => { this.confirming = null; cx.notify(); }, t))))
      .when(Boolean(summary), el => el.child(v_flex().id('replace-summary').flex_none().gap(2).p(6).rounded(5).bg(t.surface)
        .child(h_flex().gap(6).items_center()
          .child(div().flex_1().min_w(0).text_color(summary.kind === 'error' ? t.blocked : summary.skipped?.length ? t.working : t.done).child(
            summary.kind === 'error' ? summary.message
              : summary.kind === 'undo' ? `Restored ${files(summary.restored)}${summary.skipped.length ? ` · ${summary.skipped.length} skipped` : ''}`
              : `Replaced ${summary.matches} in ${files(summary.files)}${summary.skipped.length ? ` · ${summary.skipped.length} skipped` : ''}`))
          .child(closeButton('replace-summary-close', 'Dismiss', (_e, cx) => { this.summary = null; cx.notify(); }, t)))
        .children(lines.map((item, i) => hoverHint(t, `replace-skipped-${i}`, div().id(`replace-skipped-${i}`).truncate().text_size(TYPE.sm).text_color(t.dim).child(`${item.path} — ${item.reason}`), `${fileLabel(item)}\n${item.reason}`, div().min_w(0))))
        .when((summary.skipped?.length || 0) > lines.length, el => el.child(div().text_size(TYPE.sm).text_color(t.dim).child(`and ${summary.skipped.length - lines.length} more`)))));
  }
  /** Result rows: each match as before → after under its file, with include switches. */
  rows(cx, t) {
    const preview = this.preview, search = this.search;
    const groups = (preview?.files || []).map(file => {
      const fileOff = this.excludedFiles.has(file.key), collapsed = search.collapsed.has(file.key);
      const included = fileOff ? 0 : file.replacements.filter(item => !this.excluded.has(matchKey(file, item))).length;
      return v_flex().flex_none().min_w(0).mb(6)
        .child(h_flex().id(`replace-file-${file.key}`).min_h(30).px(6).gap(6).items_center().cursor_pointer().bg(t.surface)
          .on_click((_e, cx) => { collapsed ? search.collapsed.delete(file.key) : search.collapsed.add(file.key); cx.notify(); })
          .child(this.check(`replace-file-check-${file.key}`, !fileOff && included > 0, fileOff ? 'Include this file' : 'Exclude this file', (_e, cx) => this.toggleFile(file, cx), t))
          .child(div().text_color(t.dim).child(collapsed ? '▸' : '▾'))
          .child(hoverHint(t, "replace-path-" + file.key, div().flex_1().min_w(0).truncate().child(fileLabel(file)), hn.path(`${file.root}/${file.path}`, { root: file.root }), div().flex_1().min_w(0)))
          .child(div().flex_none().text_color(t.dim).child(`${included}/${file.replacements.length}`)))
        .when(!collapsed, el => el.children(file.replacements.map((item, i) => {
          const on = !fileOff && !this.excluded.has(matchKey(file, item)), target = { path: file.path, root: file.root, on: file.on ?? null, rootName: file.rootName, line: item.line, column: item.column, replaceKey: matchKey(file, item) };
          return hoverHint(t, `replace-match-${file.key}-${i}`, h_flex().id(`replace-match-${file.key}-${i}`).min_h(28).px(8).gap(6).items_center().cursor_pointer()
            .bg(search.selected?.replaceKey === target.replaceKey ? t.selected : t.background).hover(s => s.bg(t.hover))
            .on_click((_e, cx) => search.choose(target, cx))
            .child(this.check(`replace-match-check-${file.key}-${i}`, on, on ? 'Exclude this replacement' : 'Include this replacement', (_e, cx) => this.toggleMatch(file, item, cx), t))
            .child(div().w(40).flex_none().text_right().text_color(t.dim).child(String(item.line)))
            .child(h_flex().flex_1().min_w(0).overflow_hidden().when(!on, el => el.opacity(0.5))
              .child(div().flex_none().max_w(160).truncate().text_color(t.muted).child(item.prefix))
              .child(div().flex_none().max_w(220).truncate().text_color(t.blocked).when(on, el => el.line_through()).child(clip(item.before, 120)))
              .child(div().flex_none().max_w(220).truncate().text_color(on ? t.done : t.dim).child(clip(item.after, 120)))
              .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(item.suffix))), `Line ${item.line}: ${clip(item.before, 200)} → ${clip(item.after, 200)}`);
        })));
    });
    const skipped = preview?.skipped || [];
    return [...groups, ...(skipped.length ? [v_flex().id('replace-skipped').flex_none().min_w(0).mt(4)
      .child(div().px(6).py(4).text_color(t.dim).child(`Skipped · ${files(skipped.length)}`))
      .children(skipped.map((item, i) => h_flex().id(`replace-skip-${i}`).min_h(24).px(8).gap(6).items_center()
        .child(hoverHint(t, "replace-skip-" + i, div().flex_1().min_w(0).truncate().child(fileLabel(item)), item.reason, div().flex_1().min_w(0)))
        .child(div().flex_none().max_w(260).truncate().text_color(t.dim).child(item.reason))))] : [])];
  }
}
