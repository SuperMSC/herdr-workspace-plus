# Agent Workspace

[中文使用说明](使用说明.md)

Native Herdr mods for files, Git changes, saved agent sessions, project navigation and account quota. The personal layout is named **Agent-Workspace**; runtime mod IDs remain `files-plus`, `sessions-plus`, `project-spaces` and `agents-plus`.

![Agent Workspace with a Markdown preview and the Changes panel, using sample data](preview.png)

## Workspace popups

The glass layout uses the same rounded cards for task, project and session details, workspace close confirmations and rename prompts. When a menu is open, the originating sidebar hides its details. Hide names suppresses live terminal previews.

In the glass layout the details of an agent show its icon and state, its last terminal lines and, below them, its model, context and prompt cache.

Details of a sidebar or Sessions row are never wider than the row. They open after the pointer has rested on the row for a second, follow the panel as you drag it, wrap when it gets narrow, and stop growing at 364px. Hints on the left sidebar's right-hand buttons open into the sidebar. The collapsed rail only has icons, so its details still open past its edge.

In the glass layout with **Sidebar button** set to **Fold to rail**, **Fold sidebar** goes straight to the narrowest rail, 44px, which you could already reach by dragging. Expanding returns to the width you folded from.

Run `node update.mjs`, `node configure-toolbar.mjs` and `node configure-launcher.mjs` in order. Supported Herdr releases also get private worktree, machine setup, picker, keybind help and notification views. The launcher only remaps stock shortcuts in this layout. Custom shortcuts and custom notification views stay in place. Short hints on buttons, tabs, file paths and charts use compact cards. Multi-line hints keep the heading and details separate. Other themes use the built-in tooltip. System dialogs, Settings and prompts opened directly by Herdr retain their original appearance.

## Unreleased

**Window transparency** is now a percentage. Open **Workspace settings** with the sliders beside the gear, then drag or type a value from 0% to 100%. Run `node update.mjs` followed by `node configure-toolbar.mjs` to move an existing glass layout to the new control and keep its current appearance.

**Workspace switches** follow the current theme across Agent Inbox, Workspace tools, CLI statistics, the standalone quota picker and the project sidebar. Click the switch or its label. The thumb moves right when enabled and left when disabled. Switching themes keeps your choices.

**Start an agent** in the tab bar’s **+** menu puts Claude Code third when at least three agents are installed and Claude Code is one of them. The other agents keep their relative order. Number keys follow the list. **Workspace settings** shows the CLI cards in the order Codex, Antigravity, Claude Code.

**Live agent details** in the unified sidebar show the Codex task name or Antigravity title and fall back to the short Antigravity summary when untitled. Manually named tabs keep their names. Detailed rows show recent activity, model, reasoning effort and elapsed time. While a task runs, **Working** covers gaps between recognized operations. Task names are searchable and do not rename the terminal. Hover for context, cache reads, output and thinking tokens from the latest reply where available. Thinking tokens are part of output. Codex reads turn settings or a matching thread in a temporary copy of its local state database. Antigravity reads the model variant or step metadata. Claude Code labels configured defaults. All three can use explicit launch flags. Unknown levels stay hidden. Only recorded cache lifetimes get a countdown. Both sidebars accept child tasks reported by all three CLIs.

**New Codex and Antigravity sessions** can show their model and context in the sidebar without a resume command. The footer checks the local foreground process for a unique main Codex rollout or an Antigravity conversation lock or database. When Antigravity holds both the parent lock and a child database, the sidebar uses the parent only if the local summary index confirms the relationship. Multiple independent sessions leave the badge blank. For long Codex turns, the latest request can supply the model when the turn header has scrolled out of the log tail. These matches can join a saved row in Sessions but never authorize automatic titles, recovery or queued prompts.

**Antigravity usage** now appears in Stats for the last 7 or 30 days. Local CLI records supply requests, tokens, models and sessions. Missing context limits show a token count. Unknown prices show **Unpriced**.

**Floating surfaces** pick up the colors of the bundled background where they open. Right-click menus and Agent cards reflect the theme accent from the nearer side. Brighter areas get a weaker highlight. Menus use a darker fill and softer reflections so they stay close to the glass beneath them. The inset terminal preview uses the theme background.

**Glass details** give Inbox and Recap a clearer selected card and reply field. Empty lists show a centered hint. Notifications follow the corners of Herdr's frame. On frosted glass, they use a darker shade of the lower-right background that stays steady when you move the pointer over them.

**Agent inbox** adds Unread, Snoozed and Read. When updates are unread, click **Inbox N** in the footer. [Agent Inbox in the Herdr Gallery](https://github.com/natkyn/herdr-agent-inbox) inspired these controls.

**Changes** can stage and unstage individual lines in both diff views. Click a change to see exactly which lines the action will include.

## 0.31.0

For an existing installation, run `node update.mjs` and then `node configure-toolbar.mjs`.

- **Menus, details and hints take on the glass under them.** They all had one nearly black color. Now each has the color of the glass where it opens: bluer towards the corners, grayer in the middle. Menus and details also change from one side to the other as the glass does, and the terminal lines in the details of an agent lie on a darker piece of it. This includes the menus of the terminals and the tab bar. Herdr cannot blur what lies behind a card, so nothing shows through them. Dialogs, notifications and layouts with a picture of your own stay as they were.
- **Menus may reach over the terminals again.** Those of the sidebar and the right panel open right at the pointer and in their full width. They no longer move back or get narrower to stay on their panel. Hints of controls open below them.
- The menu of a terminal has no dark notches in its upper corners any more.

## 0.30.0

For an existing installation, run `node update.mjs`, then `node configure-toolbar.mjs`. The second command keeps your previous layout in `layouts/.agent-workspace-backups/`.

- **The window is one sheet of frosted glass.** A deep blue tint lies over a blurred trace of what is behind Herdr. The sidebar, the terminals and the right panel all lie directly on it, without cards or lines between them. In a split tab a thin outline marks the pane you are in. **Workspace settings → Window transparency** sets how much shows through. **Pane gaps** is gone from this layout, because there are no cards left to space. With a picture of your own, the picture, the colors, the cards and **Pane gaps** stay as they were, and only the tabs and the rows take their new shape.
- **What is selected is raised from the glass.** Tabs lie in a groove, level with the window buttons, and the selected one stands out from it. So do the button of the open panel and the agent you are in.
- **Program icons are one set.** Every agent and shell has a small lit tile in the color of its brand, wherever it is named: sidebar, tabs, pane headers, menus, Sessions and **Recently closed**. In the sidebar and the tabs a dot on its corner shows the state, and a split tab shows the program of its next pane behind the first. A tile or icon of your own from `programs.json` stays as it is.
- **Details, menus, hints and text fields match.** They have the hue of the glass, a shade darker than it looks on the screen, with the same lit edge. The details of an agent show its icon, its state and its last terminal lines, with the model, the context and the prompt cache below. The lines end above the box for your next message, so its rules, hints and status line are left out. A hint that only repeats a label appears where the label may be cut.
- **A menu marks one row.** Nothing is marked when it opens. Then the mark follows the pointer or the arrow keys, whichever moved last.
- **Menus and hints stay on their side.** Those of the sidebar and of the right panel open away from the terminal and end where their panel does, instead of lying on top of it. A menu wider than its panel gets narrower.
- **Changes is calmer and easier to read.** Changes and History, and Inline and Side by side, are switches with both choices in sight. Lines that changed together form one rounded block. An empty list says why in its middle.
- **Long lists keep up.** Files, Changes and History draw only the rows in sight, and a session draws its details only while the pointer is on it. Herdr stops a panel that takes longer than 50 ms and shows **interrupted**, which happened with a few hundred changed files or on a busy Mac. A panel that was stopped now draws itself again within a second.
- **↗** in History works again after a file was selected in Changes. It did nothing before.
- **Recently closed** drops a session once its file has been cleaned up or deleted. It used to stay in the list, and clicking it only gave an error.
- Menus with more rows than fit keep their whole outline: the hidden tabs of a crowded tab bar, the **⋯** menu of Sessions in a low window and the recent panes list. The first two lost their lower edge.
- Panes you are not in fade more, unless you chose how much.

## 0.29.0

For an existing installation, run `node update.mjs`, then `node configure-toolbar.mjs` (the darker look) and `node configure-launcher.mjs` (**Cmd+Option+F**). The second command keeps your previous layout in `layouts/.agent-workspace-backups/`.

- **The glass look is darker, with more glass to it.** Terminals are nearly black cards over a new dark blue picture. The sidebar and the right panel let more of the picture through, and light falls on their edges from the top left. Menus and dialogs are solid, with a thin ring of the same light. The focused pane has a pale blue edge. To keep the gray look, see [Glass look](#glass-look).
- **Search terminals** finds text in the output of every local terminal. Open it with **Cmd+Option+F** on macOS (**Ctrl+Alt+F** elsewhere, when free), from **Launch**, **Tools** or the command palette. Matches are grouped by terminal, newest first; **Enter** shows the terminal and selects the text. Shells, and ordinary programs shown in a tab, are searched 2,000 lines back. Full-screen programs such as Claude Code and Codex keep no history, so only their current screen is searched, plus their saved session: a match there opens the terminal without a jump. Nothing is stored, and the search is off while Hide names is on.
- **Other live terminals** in the unified sidebar lists local and remote terminals that run without a tab, for example ones started with `hc run --bg` outside Herdr, or ones whose parent terminal is gone. The latter could not be clicked before. A click peeks at one. The new button on its row opens it in a tab of the shown space, when both are on the same machine. A terminal started from a terminal in Herdr is listed below that one while it runs; click it, then keep it as a tab from the window that opens.
- An interrupted Claude Code session is reported again while a terminal shows a background session. Before, one such terminal held back every new entry in **Interrupted**. Now it only holds back sessions that are still running according to Claude's own records.
- Claude Code sessions that run in the background and are shown in a terminal have their context percentage, model and cache reminder again. They are matched by session name and folder, so sessions running under the same name show no reading, whatever their folder. In **Sessions** such a session is now one row under Running instead of a running row and a history row. Its actions use the ID saved in history; only the terminal it switches to rests on the match, and nothing is restored because of it.
- Claude's context percentage now counts towards the size at which Claude Code compacts by itself, instead of the model's full window, so its colors warn before a compaction. The size is learned from the automatic compactions on this machine, per model, and shown in the tooltip as **compacts near 369K**. Until the first one the window is used. Claude's own status line may differ by a few points.
- Titles in the unified sidebar get more room. **Working** and **Idle** are an icon only, and hovering the row shows the pin in the same place. **Needs you**, **Done** and **Unknown** keep their word. The small text on the selected row is brighter.
- In a narrow **Changes** panel the viewed count shortens and **Review** moves to a second line instead of being cut off.

## 0.28.0

To update an existing installation, run `node update.mjs`, `node configure-toolbar.mjs` and `node configure-launcher.mjs` in order. The second command removes the old statistics group from Look and backs up a changed layout in `layouts/.agent-workspace-backups/`.

- Right-click a tab to **Pin tab** or **Unpin tab**. Pins stay first in their space. Unpin before closing the tab, its last pane or its space from Workspace controls. **Copy reference** copies the clicked terminal’s hc address, space, tab, program and folder. On a tab it includes all live terminals in that tab. It copies actual names and paths, even with Hide names on.
- **Space finder** opens with **Cmd+Option+T** on macOS (**Ctrl+Alt+T** elsewhere, when free), **Find tab…** on a tab or the command palette. It starts on Needs you if any tab is blocked. Press **/** for fuzzy search, **Esc** to leave the field, **A/B/W/D/I** for All, Needs you, Working, Done or Idle, and **↑/↓** then **Enter** to jump.
- Open **Changes → ⋯ → Git Workbench** or use the command palette. Start with the workspace folders, then choose up to eight repositories on that machine per space. **Browse…** is local only. Expand each branch’s staged and unstaged trees, click a file for its diff or right-click it for file actions. The minus removes a listing. Removing the last saved entry restores the workspace defaults.
- **Changes** starts with folders collapsed in both Staged and Unstaged. Refreshing keeps your choices for existing folders. The header button expands or collapses all folders.
- Workspace menus and dialogs now use a single rounded surface with a soft shadow. Shortcuts line up as plain text on the right.
- Project and directory context menus can now use up to 680 logical pixels and the unified display menu up to 720, within 85% of the viewport. Long menus hide the scrollbar and scroll with the wheel or arrow keys.
- On compatible Herdr versions, the tab, **+**, hidden tabs and default terminal menus use private copies. Herdr's bundled files and custom terminal menu choices stay intact. Herdr still draws the terminal menu's outer edge and its own system dialogs.
- Terminal pane headers now use a 14 pt program icon in a 20 pt rounded tile.
- Click the sliders beside the Settings gear for [CLI statistics](#footer-quota-and-resources). Both statistics switches and all three CLIs default to off. Each layout has its own refresh interval, from 1 to 1,440 minutes. The default is 15 minutes.

## 0.27.0

For an existing installation, run `node update.mjs`, then `node configure-toolbar.mjs` (file icons in the tab bar) and `node configure-launcher.mjs` (**Ctrl+Tab**).

- **Terminal paths open here.** Cmd-click (Ctrl-click elsewhere) a file path in a local terminal to open it in a preview tab of that space. A path such as `src/a.py:12:3` shows line 12 with eight lines on each side; **Whole file** opens the rest with the cursor on that line. Folders, PDFs, binary files, files the preview cannot show in full and paths on other machines still go to Herdr's usual opener. Turn it off with **Sessions → Tools → Terminal paths open here**. Herdr adds `files-plus` to the layout's `link_handlers` the first time.
- **Agent switcher.** Hold **Ctrl**, tap **Tab** to step through agents by most recent use, and let go to switch. **Ctrl+Shift+Tab** goes back; arrows, Enter, Esc and a click also work. It takes these keys over from Herdr's next/previous tab in this layout only, and only while they still have Herdr's own binding. Herdr's other tab keys stay: **Cmd+Shift+[ / ]** and **Cmd+1–9** on macOS, see `keys.json` elsewhere. If Ctrl is already up before the list appears, it stays open until you choose. It needs the footer, so it does nothing in Zen mode.
- **Dock badge** (macOS) shows how many agents need you or report an error. On by default; the switch is in **Tools**.
- **Keep Mac awake** (macOS) stops idle sleep while an agent on this Mac works, also on battery. **Off by default**; turn it on in **Tools**. The display still turns off and closing the lid still sleeps. The Mac may sleep again at most 90 seconds after the last agent stops.
- **Model and cache.** Detailed rows of the unified sidebar show each agent's model. When an agent waits with at least 50K tokens of context and its prompt cache is about to end, the row says **cache 8m left** in amber. The lifetime (5 minutes or 1 hour) and the last reply come from the local Claude Code log. Tooltips show the remaining time for every Claude agent; Codex records no lifetime.
- **Command palette** lists the launcher, inbox, recap, running agents, notes, pending prompts, project commands, presets, usage stats, Git overview, Docker, Open with and Hide names. The footer answers them, so they do nothing in Zen mode or in a layout without it.
- **File icons** now come from [Symbols](https://github.com/miguelsolorio/vscode-symbols), over 200 of them; folders keep this pack's icons. Preview tabs show the icon of their file in the tab bar and in the sidebar.
- **Project icons by hand.** Right-click a project, choose **Project icon…**, then pick one of 36 [Lucide](https://lucide.dev) icons and a color. It comes before the icon found in the folder and stays when automatic **Project icons** are off. **Automatic icon** goes back.
- **Status shapes.** In the sidebar, an exclamation mark means an agent needs you and a check mark means it is done, so the two no longer differ by color alone.

## 0.26.0

For an existing installation, run `node update.mjs` and then `node configure-toolbar.mjs`.

- **The glass look is now the only one.** New installations start with it. `node configure-toolbar.mjs` gives it to an installed layout under its own name and keeps the previous file in `layouts/.agent-workspace-backups/`.
- If you added **Agent-Workspace-Glass** with 0.25.0, also run `node configure-launcher.mjs`, which gives **Agent-Workspace** the same shortcuts. Then switch to it and delete `layouts/Agent-Workspace-Glass.json`. If you edited that file, copy it over `layouts/Agent-Workspace.json` before you update.
- Sessions, its footer and the glass look need Herdr's sheet layout, from Herdr **0.1.19** or later. Rebuild an older layout with `node update.mjs --rebuild-layout`. `--files-only` still works with any layout.
- Removed: `configure-glass.mjs`, `--integrate-layout`, the square and the plain rounded look, the **workspace-frosted** theme, and the pictures of earlier versions.
- Fixed: a new space got no color, and from then on the project sidebar stopped passing its order on to Herdr.
- Fixed: switching the sidebar of an installed layout, for example with `--unified-sidebar`, left **Space marks** and **Helpers** under **Settings → Look**. Only Herdr's own lists read them, so they did nothing. They now go with those lists and come back with them. To clean up a layout you switched earlier, run the same command again.

## 0.25.0

For an existing installation, run `node update.mjs`. The glass layout was optional and added with `configure-glass.mjs`, which 0.26.0 removed.

- **Glass layout** added **Agent-Workspace-Glass** beside the existing layout: the same blocks as translucent cards over a bundled picture. See [Glass look](#glass-look).
- **Motion** in the glass layout slides the highlight to the tab you switch to and lets the status dot of an agent that needs you breathe for a minute. Turn it off under **Settings → Look**.
- `node configure-toolbar.mjs` rebuilds the private tab bar after its folder is moved out of `mods`. It used to report the folder as missing and stop.

## 0.24.0

For an existing installation, run `node update.mjs` and then `node configure-launcher.mjs` from this directory to bind **Cmd+Shift+O** (Open with) and **Cmd+Shift+H** (Hide names) where free.

### Fixes
- The project sidebar could stop updating with "This view could not be re-rendered … invalid utf-8 sequence" when a title, name or terminal preview was cut in the middle of an emoji. All four mods now truncate on whole characters and replace stray half characters before display.

### Quota
- **Claude per-model weekly windows** such as **Fable · 7d** come from the account's `limits` list. They appear only in the Quota popover with their own bar, pace and reset; the footer strip, its tooltip and the lowest-window emphasis ignore them. Plans without such a window (Pro) show none.

### Interrupted agents and the Agent inbox
- **Resume here** in Sessions → **Interrupted** types an interrupted agent's resume command into the shell that replaced it in its own pane after a reboot or herdr-core restart. It requires the same terminal with a new root process, no agent, an idle shell (sh, bash, zsh, dash, ksh or fish) in the foreground and the recorded folder; otherwise it opens a new tab as before and says why. **All here** does the same for every entry. Resumes keep the original launch flags, read from the running agent's argv: model, permission, sandbox, approval and directory options for Claude Code, Codex and Antigravity. Prompts, positional arguments, print mode (`-p`) runs, subcommands and session selection (`--resume`, `--session-id`, `resume <id>`) are dropped, and prompts are never stored. Inline `--settings` / `--mcp-config` JSON and Codex `-c` values that may hold secrets (key, token, secret, auth, header, password, cookie, credential, env or inline tables) are neither stored nor replayed. New-tab resumes keep the same flags.
- Agent Workspace lists interrupted sessions and waits for you to choose **Here**, **All here**, **Resume** or **Resume all**. Herdr Core handles its own terminal recovery independently.
- **Agent inbox threads** keep each reply sent from the inbox with the agent's card: the question on screen, your reply and its time, and the agent's next question when it waits again. Threads hold 20 entries per agent for up to 40 agents and 14 days, in `<Herdr home>/data/agent-inbox/threads.json` (512 KiB cap). Screenshot mode hides them.
- **Saved drafts**: an unsent inline reply is kept per agent across closing the inbox and restarts (`data/agent-inbox/drafts.json`), and cleared after a successful send.
- **Settle** on a completed or errored card moves it to a folded **Settled** group at the bottom until the agent starts new work or reports a new status. **Unsettle** returns it at once. Settled cards are left out of the Inbox and footer counts.

### Files, search and review
- In content search, **Replace** opens a replace field. Each match shows its old text struck through and its new text inline under its file, with included/total counts. Untick a match or a whole file to leave it out. With **.\*** on, the pattern is read as a JavaScript regular expression and `$1`, `$<name>`, `$&` and `$$` follow JavaScript replace rules; plain text inserts `$` literally. Punctuation escapes that ripgrep accepts (such as `\-`) still work, while ripgrep-only syntax (`[[:alpha:]]`, `(?i)`, `\x{..}`, `\<`) is reported for rewriting instead of being replaced. Nested or symlinked roots list each file once. **Replace N in M files** or Enter asks first; **Replace** in the confirmation writes. Each file is rewritten only if it still has the text read for the preview; changed, deleted, binary, non-UTF-8 and over-1 MB files are skipped with a reason. Remote folders stay read only. Limits: 500 replacements per preview, and only whole files are replaced. Line endings are kept. **Undo last replace** (click twice) restores files that have not changed since that replace; the undo record lasts until the search panel closes.
- **… → Compare…** picks a base and a target among HEAD, branches, remotes, tags, stashes, the 50 latest commits and the working tree (tracked files), in **Merge base (A...B)** or **Two-dot (A..B)** mode, then opens the changed files in the larger diff with the same limits. Choices are captured as commit IDs; **Change…** returns to the picker. The **Stashes** tab (newest 100) shows a stash's changes and its untracked files read only; nothing is applied or dropped.
- Right-click a file in Files, Changes or the preview's file actions for **File history**: commits that changed it, following renames, 50/page up to 1,000; select one for that file's diff there.
- Marking a file **Viewed** moves to the next unviewed file; **Next unviewed** and the "N of M viewed" count work in Changes, Compare, commit diffs and File history. In the larger diff, **N** jumps to the next unviewed file and **V** toggles Viewed.

### Panes and sharing
- **Pane actions**: hover a pane header and click **⋯**, or right-click the header. **Paste clipboard image** (listed only while the clipboard holds a picture), **Capture region…** (macOS `screencapture -i`; Esc cancels; Herdr needs Screen Recording permission) and **Attach files…** paste quoted local paths into that terminal without Enter. Claude Code turns a pasted image path into an image. Images are saved as private PNGs in `data/pasted-images/` (up to 100 files and 7 days, cleaned on use). Pasting borrows the clipboard for about half a second and then restores its text, or the pasted image; other non-text clipboard content is not restored. File names with line breaks are refused. Remote terminals disable these actions because local paths do not exist there; Herdr's Ctrl+V already sends a clipboard image to that machine.
- **Open with** opens a folder in an installed editor: Cursor, VS Code (and Insiders), Zed, Windsurf, Antigravity, Kiro, Sublime Text, JetBrains IDEs, Android Studio, Xcode or Finder. Neovim and Helix start in a new tab in that folder. The last used editor comes first. Reach it from a project or space's context menu, the Files folder menu, the pane menu, or **Cmd+Shift+O** (macOS, bound by `node configure-launcher.mjs` when free). Bundle folders (`.app`, `.xcodeproj`) are revealed in Finder rather than opened. Remote folders list only terminal editors on that machine.
- **Equalize panes** in a split tab's pane menu gives every pane an equal area; each side of a split gets a share proportional to its panes. It reads the tab's split tree from Herdr Core and refuses to act if the panes changed meanwhile.
- **Sessions → Tools → Hide names** (or **Cmd+Shift+H** on macOS / **Ctrl+Shift+H** elsewhere, bound by `node configure-launcher.mjs` when the layout has a Sessions Plus footer and the key is free) swaps project, space, folder, repository, branch, machine and session names in all four mods for consistent made-up aliases while you share your screen. The same real name always shows the same alias (such as `plain-pond-14` or `Debug email templates 88`), so you can still navigate; text that is already an alias, such as an aliased tab title, is never aliased again; paths keep their shape with `~` for home, and files inside a project stay readable unless they are named after a project. Long-lived branches (`main`, `develop`) and prefixes such as `feat/` stay. Automatically managed tab titles switch to aliases and return when you turn it off. File previews, diffs, notes, prompt text, terminal output and hover previews are not aliased; use Screenshot mode for those. Tabs you named yourself, Herdr's own notifications and the window title keep real names.

These features adapt ideas from the [Herdr Gallery](https://herdr.dev/gallery/): [Usage limits](https://github.com/nozikov/herdr-usage-limits), [Revive](https://github.com/dmazlum/herdr-revive), [Agent Resume](https://github.com/dougcunha/herdr-mods/tree/main/agent-resume-app), [Inbox](https://github.com/petekp/inbox/tree/main/herdr), [Super Agent](https://github.com/ergunozyurt/herdr-super-agent), [T3 Inbox](https://github.com/JinJieBeWater/herdr-t3-inbox), Power Tools' [Project Search](https://github.com/stefanoginella/herdr-powertools/tree/main/packages/project-search), [Git Diff](https://github.com/stefanoginella/herdr-powertools/tree/main/packages/git-diff), [Equalize Panes](https://github.com/stefanoginella/herdr-powertools/tree/main/packages/pane-menu) and [Hide Names](https://github.com/stefanoginella/herdr-powertools/tree/main/packages/hide-names), kirinchen's [Attach and Lens](https://github.com/kirinchen/herdr-essentials) and Kanso's [Open with](https://github.com/jlopezlira/herdr-kanso/tree/main/open-with). The code is written for this project; no gallery code was copied.

## 0.23.0

- Open **N agents → Agent inbox** in the footer or search for `inbox` in **Launch**. **Inbox N** is a shortcut when there are unread updates. **All agents** opens Recap with all live statuses. **This space** limits the list and **Read all** to the active space, including folded groups. **N elsewhere** returns to all spaces.
- **Unread** includes agents waiting for input, errors and finished tasks. Click a card or press Enter to focus the agent and mark the update read. **Read** marks it without switching. **15m** and **1h** move it to **Snoozed** until the next refresh after the deadline. **Unread** brings it back immediately. **×** dismisses only this update. A new question starts unread. Closed or offline cards cannot read screens, focus a terminal or send input.
- **Auto-read when seen** starts off. Enable it to mark a completed task read when Herdr changes it from done to idle. The active footer reuses its 20-second check. The open dialog reuses Recap's 5-second refresh. There are no additional timers, helpers or network calls. Herdr saves up to 100 updates with names, location, terminal identity, status and reminder times in shared state. It drops absent entries older than 14 days. Arrow keys move between expanded cards. Only waiting agents offer a reply box.
- **Project search / Workspace search → Files** accepts word initials and one-based locations. Type `ccc:12:3` to find `chat-composer.component.ts` and press Enter to preview the top result at line 12, column 3. Exact names rank ahead of prefixes, substrings, path fragments and initials. Columns count Unicode code points. **Add reference** keeps the location in a prompt draft. **Word** and regular expression mode keep their original search syntax.

These features adapt ideas from the [Herdr Gallery](https://herdr.dev/gallery/), including [Agent Radar](https://github.com/enchang1017/herdr-mod/tree/main/agent-radar), [Agents Scope](https://github.com/DoHyuk-Centric/herdr-tools/tree/main/agents-scope), [Agent triage](https://github.com/jd-solanki/herdr-app-config/tree/main/apps/agent-triage), [Go to File](https://github.com/stefanoginella/herdr-powertools/tree/main/packages/go-to-file) and [Summit Go to File](https://github.com/frederikanrys/herdr-summit/tree/main/summit-go-to-file). The existing mods implement both features without additional packages, shortcuts or layout changes.

## 0.22.0

For an existing installation, run `node update.mjs` and then `node configure-launcher.mjs` from this directory. Pass the same `--home PATH` to both commands for a custom home. The updater replaces installed mod files without a backup.

- **Navigation** adds footer back and forward arrows across spaces, tabs and split panes. Right-click either arrow to jump to a recent pane. Each window remembers 50 visits.
- **Mark unread** on an idle agent’s context menu puts it back in Done until you return, the agent resumes work, or you choose Mark read.
- **Close protection** asks for confirmation if a working, blocked or errored agent would be affected. The configurator shadows stock **Cmd+W**, **Cmd+Shift+W** and **Cmd+Q** only in the workspace layout and respects custom shortcuts. Keep the Sessions Plus footer visible for command delivery. The custom pane header also checks its close button. Native tab close buttons and system menu actions remain under Herdr’s control.
- **Quota** tooltips and details estimate whether the current window will run out before reset using its average consumption. Estimates require fresh data and at least five elapsed minutes.
- **Sessions → ⋯ → Last Answer / Preview** and live agent context menus open local Claude Code and Codex answers. Browse Markdown, copy or save a new file, extract code, commands, paths and links, or bookmark a reply. Each page reads up to 16 MiB of records and shows up to 40 turns and 4 MiB of answer data. Each extract category is capped at 500 items or 512 KiB. The 200 bookmarks depend on the original records.
- **Annotate selection** collects up to 20 quotes with individual notes. Review the combined message, then use **Pending prompts…** to prepare a draft up to 12,000 characters. Sending requires a separate action.
- **Changes → By agent** filters local files by verified live Claude Code or Codex writes, the last prompt or unknown authorship. Shell edits can remain unattributed. Warnings flag files touched by multiple agents within 15 minutes.
- **Mark worktree reviewed…** saves a branch-specific checkpoint for all agents after confirmation. **Since last review** compares disk content to that checkpoint. Private files in `data/review-checkpoints/` can include untracked text and local configuration. Limits are 1 MiB per file, 8 MiB total and 1,000 paths. The index is untouched.
- **Launch → Docker** inspects up to 150 local containers through a Unix socket. Filter by project, inspect health, resources, ports and mounts, select log lines for a prompt draft, or confirm a start or restart.
- **Git overview → Worktrees** lists disk usage, estimated last changes and associated terminals and agents. **Unused linked** lists linked worktrees without a matching local terminal for manual review.
- **Remote Files** offers **Upload file** and **Download file** via local `hc` and a connected POSIX host with `dd` and either `sha256sum` or `shasum`. Transfers accept one regular file up to 256 MiB. SHA-256 verification precedes publication by hard link. Existing destinations are preserved.

## 0.18.1

- **Panel header lines** now sit at the same height in the sidebar, the pane header, Files and Changes, and the sidebar and right panel lines run edge to edge.
- **Changes header** matches Files: one row with the folder name, branch, fold, refresh and **⋯**, then the divider. Changes / History and the file count move below the divider; the full path shows on hover over the folder name.

## 0.18.0

- **Live ports** adds a compact local port indicator beside Resources in the footer, showing a plug icon and the listening TCP port count attributed to local Herdr spaces/checkouts (dim icon only when zero workspace ports are listening). Clicking opens a popover grouped by matched local space/checkout (via batched process `cwd` longest-prefix matching), with unmatched ports collapsed by default under **Other · N** and internal agent CLI processes (`claude`, `codex`, `agy`, `gemini`, semver binaries) excluded. Each row lists the port, process name and PID, with **Open** (`http://localhost:<port>`) and an inline 3-second two-step **Stop / Confirm** (`SIGTERM`, restricted to current-user processes). Samples every 5 s in the bar and every 2 s while open on macOS (`lsof`) and Linux (`ss`), skips Windows and `herdr-app check` timers, and hides process names and paths in Screenshot mode.
- **Code Tour (Tourist)** adds **Tour these changes** to the Changes **⋯** menu and Pull Request detail view for on-demand AI-guided code walkthroughs. Choose a scope (branch vs default branch, last commit, PR, or PR commits since your last tour) and depth (**Overview** / **Normal** / **Deep**), then generate on click via local `claude -p --model sonnet --no-session-persistence` (falling back to `codex exec --ephemeral -m gpt-6.2-sol -c model_reasoning_effort=medium`), with a 200 KB diff truncation notice, strict JSON/line-bound validation, 180 s timeout, and Cancel support. The dialog lists stops with persistent viewed markers on the left, shows each stop's rationale, note, diff excerpt, **Open** file jump, and optional per-stop follow-up questions on the right, caches up to 50 plans (LRU, plans and viewed state only, never raw diffs) in `<Herdr home>/data/tourist/` (`0700` dir / `0600` files), and masks paths and explanations in Screenshot mode.
- **Recap** adds a global cross-space agent overview dialog accessible from the footer **N agents** menu and **Launch → Recap** (no AI summary or external binaries). Agents are grouped by **Needs you** (`blocked`), **Working**, **Done**, and **Idle**, showing the agent name, space/tab, status duration, and the last 4 visible lines of its current terminal screen (`hc read --lines 0`). Blocked agents include an inline reply input and **Send** (`hc send --json --if blocked`), alongside **Focus** and **↑ / ↓**, **Enter**, **Esc** navigation. Screenshot mode hides all terminal output.
- **PR actions & worktree review** extends the **Pull requests / CI** dialog with inline PR comments (`gh pr comment`), review-thread replies (`gh api` review comment replies using `#discussion_r` comment IDs from thread URLs), **Approve** / **Request changes** reviews bound to the displayed `headRefOid` (`gh api …/reviews`, re-verifying `headRefOid` before posting, disabled while loading/stale, requiring a note for Request changes, no Merge action), and **Review in worktree** (fetches `pull/<n>/head` from the matching remote/alias or repo HTTPS URL with a 120 s budget, validates existing sibling `<main-repo>-pr-<n>` worktrees resolved via `git worktree list` against common dir and PR head, adds detached worktrees with `core.hooksPath=/dev/null` and cleans up failed new worktrees, and opens a new Herdr tab with a terminal on the left and **Changes** split onto that pane matched by `cwd` when the active space matches the captured machine, without launching an agent). Every write action uses an inline 3-second two-step **Confirm …** button with a 400 ms double-click guard, disables write controls while running, preserves drafts if switching PRs mid-flight, refreshes PR state on success, displays raw `gh`/`git` errors (with local timeout wording for Git and an unknown-outcome warning for GitHub write timeouts/empty output), and preserves remote (`on`) transport and read-only bounds.

## 0.17.0

- **Codex usage** in Stats and Usage stats now counts every token on your Codex account, not only the logs still on this Mac. Sessions deleted with `codex delete`, `codex exec --ephemeral` runs and other devices are included. Days missing from the account response use local logs. Cost is shown as `≈`: account tokens times the average API list price per token of the local Codex logs. Requests, sessions, the token split, models, projects and the largest sessions still come from local logs. If the account cannot be read, Codex stays local-only with a warning.

## 0.16.2

- **Plan price** shows a lower bound (`≥`) instead of nothing when a provider has unpriced models such as `codex-auto-review` or the read was incomplete. Below one plan's worth it reads as a share, such as `≥ 1.5% of plan`, and the tooltip gives the dollar amounts.

## 0.16.1

- Fixed empty frames in the Sessions row **⋯** menu and the header **Workspace tools** popover. Both menus now size to their contents and scroll in smaller windows. The **Interrupted** session list also displays its rows and scrolls when needed.

## 0.16.0

- **Live context** appears beside exact local Claude Code and Codex sessions in Sessions, Agents Plus and the unified sidebar. The footer checks every 20 seconds while the window is active, and at once when it becomes active again, up to 40 agents and 8 MiB per check. Percentages warn at 80% and 90%. Unknown or exceeded windows show tokens. A successful check republishes an unchanged reading at most once per minute. Readings expire after two minutes without a new publication and are hidden in screenshot mode.
- **Plan price** in Stats and Usage stats accepts an optional monthly USD price for each provider. The multiplier compares estimated API cost with that price, prorated for the seven-day view. With partial data or unpriced models (such as `codex-auto-review`) it shows a lower bound, `≥ N× plan`.
- **Claude subagents** can expand beneath their parent in Agents Plus and the unified sidebar, up to 20 records per agent. Known states have labels. Clicking a record focuses the parent terminal.
- **Fork** in the Sessions row menu uses the original directory and store of an exact local Claude Code or Codex session. It opens a new tab in the local space for that directory, or creates a space if there is no match. Sessions also matches transcript text once a three-character query settles for 600 ms. It searches up to 300 recent sessions within the current filters, with a 50-hit and 10-second limit. Partial searches are marked. No index or transcript text is cached.
- **Interrupted sessions** in Sessions and Launch offer manual resume for retained local terminals whose root process changed and whose exact session is no longer running. Resume opens a new tab in the recorded local space if available, then falls back to a local space for the session directory or creates a new space. The recovered shell stays open. The footer retains up to 40 records for seven days. **Resume all** keeps the current focus.
- **Zen mode** hides the footer, top toolbar, right panel and sidebar. Launch shows Zen mode and its shortcut when the current layout has a Zen binding. Leaving Zen restores the surfaces that were visible on entry. Run `node configure-launcher.mjs` to bind **Cmd+Option+Z** on macOS or **Ctrl+Shift+Z** elsewhere in the installed layout with a Sessions Plus footer. Conflicting keys are preserved. You can also exit with `herdr-app do layout.show --id status`.
- **Project icons** in the sidebar preferences are on by default. The sidebar checks a project's local folder for a supported icon at startup, when the set of roots changes, or on **Refresh**. Remote and multi-root projects keep their usual icon. The private cache under `data/project-icons/` holds up to 200 files.
- **Auto tab titles** in Sessions → Tools is on by default. The footer names an eligible unnamed local tab with one agent from its session alias or verified title, with up to 40 characters. Renaming a tab yourself takes over its title. Screenshot mode temporarily clears automatically managed titles in Herdr’s native tab bar. **Reveal** restores those titles while Auto tab titles is on. Turning the setting off clears titles still owned by the feature.
- **Checks**: periodic timers no longer start while `herdr-app check` loads a mod, so the check reports no stranded tasks. A live window keeps the same refresh timers.

Gallery inspirations include [Context Monitor](https://github.com/EMRahman/herdr-context-monitor), [worthit](https://github.com/namastex888/worthit), [agents-plus](https://github.com/jbped/herdr-mods), [hopback](https://github.com/avgvi/herdr-hopback), [Revive](https://github.com/jchen0824/herdr-mods), [Zen](https://github.com/CodeyPacker/herdr-mods), [Space icons](https://github.com/sockiplastsmurfen/herdr-space-icons) and [Auto Title](https://github.com/kryptamine/herdr-auto-title).

## 0.15.0

- The footer quota popover has a **Stats** page beside **Quota**: Claude Code and Codex tokens (also excluding cache reads), requests, sessions and estimated cost for **Last 7 days** or **Last 30 days**, with a daily sparkline per agent. **Details** (also **Launch → Usage stats** and **Sessions → Tools**) adds a 30-day chart by cost or tokens, a per-model table (requests, input, output, cache read/write, total tokens and cost), projects grouped by Git checkout, and the largest sessions; a session opens its work timeline.
- Data comes from local Claude Code (`~/.claude/projects`, subagents included) and Codex (`~/.codex/sessions`) logs, plus Codex's account-wide daily token totals (`account/usage/read` from its app-server). This release initially covered Claude Code and Codex. Current versions also read local Antigravity CLI usage. Repeated message records and resumed sessions are counted once. Cost is an estimate at API list prices (cache reads and 5-minute/1-hour writes, fast mode or priority tier, long-context rates), not a subscription bill; models without a listed price are marked **Unpriced**.
- Appended logs are read from where the previous run stopped. The cache under `<Herdr home>/data/usage-stats/` (folder 0700, file 0600) holds only counts, model names, times, session IDs and folders, never message text. A first read of about 1.3 GB of logs takes a few seconds; later reads take a fraction of a second.
- Session titles skip slash-command and harness turns, so a session started with `/clear` is named after its first real prompt, in Sessions too.
- The agy quota strip lists the 5h window before 7d. Dialogs share one 14px frame, so their scrollbars line up.

## 0.14.3

- Sidebar rows omit a folder path that ends in the row's own name; the tooltip keeps the full path. Idle agents keep their status dot without the word, and working time reads **for 7m**, apart from **12m ago** activity.
- Open projects drop their space count, which stays for folded or filtered projects; counts have tooltips. A **Projects** heading marks where the ordinary list resumes after Pinned or Needs attention.
- Files: plain folders use a neutral color while typed folders keep theirs. Git state stays in the trailing dot or letter; only deleted and conflicted names take its color.
- Footer quota shows reset countdowns in the dim color, and the window with the lowest remaining quota is brighter. **Launch** and **Commands** share one form with their bound shortcuts. A lone terminal pane under a tab of the same name shows only its folder.

## 0.14.2

- Replace numbered items in the collapsed unified sidebar with centered folder, tab and program icons. Highlight the focused item with a subtle background and side marker.
- Move agent status dots to icon corners, separate the expand/new-space controls, and keep empty states and pagination compact at narrow widths.

## 0.14.1

- Connect sidebar tree guides across row spacing while preserving project, section and page boundaries in Detailed and Compact views.

## 0.14.0

- The footer spans the whole window, beneath both the sidebar and work area. New installs use it; existing supported layouts migrated with `--integrate-layout`, which 0.26.0 removed.
- Dialog lists reserve space for native scrollbars so row controls and text remain accessible.
- Ordinary terminals such as Bash and zsh have no agent-status badge; real agents show their status, including Idle.
- Sidebars use the terminal pane's corner radius and body spacing. The collapsed project rail has an expand button that restores its previous width. Plugin dialogs use Herdr's native frame, matching Settings.
- **N agents** opens a dialog with search, status filters, pinning and terminal navigation. It keeps sidebar visibility, width and filter unchanged, including without the optional Agents Plus sidebar.
- **Launch** opens a searchable launcher for live agents, spaces, saved commands, project presets and tools. Saved commands and presets open for review before execution. **Start an agent…** chooses a space, then an installed agent on that machine. Run `node configure-launcher.mjs` to add **Cmd+Option+P** on macOS (**Ctrl+Shift+Space** elsewhere), scoped to this layout; existing conflicting bindings are retained.
- Quota details compare used quota with elapsed time; amber indicates use more than ten percentage points ahead of time. This is a time benchmark, not a forecast; expired, stale and unknown windows have no pace reading. Progress bars have no added vertical lines.
- **Launch → Git overview** (also **Sessions → Tools**) scans local space/preset folders, with **Add folder** for other roots. It shows branch, worktree/index changes, conflicts, stash, ahead/behind and interrupted operations. It uses local refs without fetching. Limits: 12 roots, depth 4, 4,000 folders, 150 repositories and 20 seconds; partial scans are labeled.
- Markdown previews offer **Edit blocks** for paragraphs, lists and table cells. Changes share the source editor's draft, Save and conflict handling; **Close block** only exits the current block. Unsupported or large tables use a block source editor. Limits: 300 visible blocks and table grids up to 40 content rows, 20 columns and 300 cells. Use **Edit source** for the whole file.

These adaptations were informed by [Orca](https://github.com/VladTemp27/herdr-orca), [Usage Limits](https://github.com/nozikov/herdr-usage-limits), [ATD Launcher](https://github.com/doanhthong/herdr-atd-launcher), [Kanso Markdown Panel](https://github.com/jlopezlira/herdr-kanso/tree/main/markdown-panel) and [Git Dash](https://github.com/dougcunha/herdr-mods/tree/main/git-dash-app).

## 0.13.0

- Sidebar: single-line task titles with full tooltips, useful activity times, relative folder paths, quieter project colors, consistent indentation and pin counts. Idle badges are hidden and unused status columns release their space; pin slots remain stable.
- Typography: four shared TYPE sizes across all four mods, with native tab parity for the 12px Sessions button.
- Files and window chrome: root names share the Files title, filtering opens on demand, LICENSE/NOTICE/COPYING use document icons, Sessions matches the adjacent native tabs, and footer controls share a vertical center. The status-bar Privacy button is removed; Screenshot mode remains under Sessions → Tools. Quota retains its full Remaining/Used labels and reset countdowns.
- Consolidation: removed Inbox, Lineage and Services. The footer agent count opens the unified sidebar's Needs attention filter. References now become editable drafts directly in Pending prompts, where you choose an agent and send explicitly.

Dialogs close with **Esc** or a click outside; menus support **↑ / ↓**, **Enter** and **Esc**.

## Install, update and remove

Open Herdr once, keep it running, then run these commands from this repository or the archive's `workspace-plus/` directory. Requirements: Herdr **0.1.19+**, **Node.js 22+** (22.13+ for the SQLite WAL tests), Git, and the existing `hc` for project commands. Search uses an existing `rg`; PR / CI uses an authenticated `gh` on the selected machine. Local filesystem actions, session history and quota require macOS; folder listing also supports POSIX sh and Windows PowerShell.

```sh
node install.mjs
# Optional shared project/agent sidebar:
node install.mjs --unified-sidebar
# An existing installation:
node update.mjs
```

The home is `HERDR_APP_HOME`, defaulting to `~/.config/herdr-app`. Installation copies the mods and creates `layouts/Agent-Workspace.json` from `main` in the [glass look](#glass-look); existing destinations require the updater. To choose another home or source layout, use `--home /path/to/herdr-home --layout my-layout`. `--layout` affects creation of a missing plugin layout and `--rebuild-layout`, and names the layout that `--native-spaces` and `--native-agents` take the options of Herdr's lists from. Select the layout after checking:

```sh
app_home="${HERDR_APP_HOME:-$HOME/.config/herdr-app}"
HERDR_APP_HOME="$app_home" herdr-app check "$app_home/mods/files-plus"
HERDR_APP_HOME="$app_home" herdr-app check "$app_home/mods/sessions-plus"
HERDR_APP_HOME="$app_home" herdr-app do layout.switch '{"name":"Agent-Workspace"}'
```

Use the same `app_home` when installing with `--home`. If the right panel is hidden, click Files, Changes or Sessions; Herdr remembers visibility per space. Enable disabled native panels in workspace settings first.

The updater installs the current local source, replaces edits inside installed mod directories and removes obsolete files; **it creates no backups**. To obtain upstream source first, run `git pull --ff-only`. Existing layouts, shared state, notes and recovery data are retained. Options:

| Option | Use |
| --- | --- |
| `--files-only` | Install/update Files and Changes; leave existing Sessions untouched. A new layout keeps Herdr's own look. |
| `--rebuild-layout` | Updater only. Rebuild the installed layout from Herdr's `main`, keeping the sidebar choices, the theme and your own picture. The old file goes to `layouts/.agent-workspace-backups/`. |
| `--project-spaces` / `--native-spaces` | Enable project grouping or return to native Spaces. |
| `--agents-plus` / `--native-agents` | Enable configurable agent pin groups or return to native Agents. |
| `--unified-sidebar` / `--separate-sidebar` | Merge the two supported sidebar blocks or restore their recorded original structure. Herdr drops that record when it saves the layout itself, for example when it adds the terminal link handler of 0.27.0; then use `--rebuild-layout --separate-sidebar`. |

The layout uses `agent-workspace-tabs`, a private copy of Herdr's tab bar. It leaves the outer margin to Sessions, so the three panel buttons have equal spacing and one shape, and starts with your current per-space panel choices. Herdr's own mod stays as it is, and later Herdr updates do not change the copy. To rebuild it from the installed Herdr, move `mods/agent-workspace-tabs` out of the `mods` folder and run `node configure-toolbar.mjs`. The panel choices and the layout stay. If the script reports that it cannot adapt that Herdr version, move the old folder back.

Ordinary updates preserve the selected layout structure and installed custom theme. Resolve an interrupted replacement error, then rerun the updater. A conflicting custom layout needs manual review before `--rebuild-layout`. An existing Files-only layout is not automatically extended with Sessions.

For manual Files/Changes installation, copy `mods/files-plus/` into the Herdr home and duplicate a layout. Change the Files block to `"mod":"files-plus"` with no `role`; change Changes to that mod with `"role":"changes"`. Check before selecting the copy. To remove the pack, switch to the original layout and remove the installed owned mod directories and personal layouts after preserving local edits, notes, drafts and any `session-trash/` recovery records. Herdr upgrades normally retain personal mods and layouts; use check to diagnose API compatibility.

## Files and previews

The **root-name ▾** title selects **Explorer / Recent / Pinned**; multiple roots use **Workspace**. Click the filter icon or **Cmd+F** while Files has focus to reveal **Filter files…**. It filters loaded entries; Esc clears and closes it, empty blur closes it, and a nonempty query stays open. The separate search icon searches filenames/content across the workspace. Use case/word/regex switches and include/exclude globs, then select a result for its source context or **Add reference**. Local search finds `rg` through PATH, common installation directories or the Codex standalone bundle; Search `props.rg` accepts an explicit executable. Limits: 500 matches, 30 per file, files up to 2 MiB, 2 MiB output and an 8-second local query.

Click a file in Explorer, Recent or Pinned to open a center preview tab. Reopening the same machine/root/path in one space focuses its existing preview. Breadcrumb directories navigate within the root; the pin beside a preview path toggles Pinned. Recent retains 20 entries per project, pins 40, and the last 40 projects, separately by machine. Choose flat or grouped-by-folder lists; folder × forgets that folder's recent entries, and **Clear** requires a second click within three seconds. The expand/collapse control opens four levels, at most 80 folders, or folds existing groups.

Right-click a file/folder, the blank tree area for the current directory, or the header **⋯** for the current selection. Copy absolute/relative paths or names, refresh, open with the default app, reveal in Finder, create, rename or move to Trash. New items go inside a selected folder or beside a selected file. In **⋯**, click anywhere on **Show Hidden Files** to see dot files and folders such as `.git`. Choose **Hide Hidden Files** in the same spot to hide them again. Mutations, system opening and Finder actions are local macOS features; remote views retain browsing and path copying. New destinations must be unused; Trash asks for confirmation. The root itself cannot be renamed or trashed. The tree shows up to 500 entries per folder and 5,000 total, with filesystem watching and a 10-second refresh.

Previews provide Markdown/source, expandable JSON, CSV/TSV tables and local image zoom. Text is limited to 400 KB; images to 16 MiB, with a 64 MiB/24-hour cache. **A− / A+** sets the remembered preview font from 10–24px; click its size to reset to 12px. Inside a preview, **Find / Cmd+F** (Ctrl+F elsewhere), **Enter / ↓**, **Shift+Enter / ↑**, **Aa**, and **Esc / ×** search source text, move through matches, toggle case and return to the prior view. Source Find supports up to 1,000 matches. Search and remote previews stay read only.

For a local text preview, **Edit**, then **Save / Cmd+S** writes against its captured disk version. A conflict offers **Copy my edits**, **Reload from disk**, or **Overwrite** with a second confirmation. A filename dot marks unsaved text; reopening offers **Restore / Discard** for drafts in `data/files-plus-drafts/`. CRLF line endings are retained. The preview pane header includes file name, folder, pin and actions; layouts made from Herdr's sheet layout have it. Files, Changes and Sessions follow the preview's captured project context.

**Workspace folders** adds, removes and reorders up to eight roots on the same machine; click **Save folders**. Root headers fold independently. Header search covers all roots; a root's search is scoped to it. Results retain their root identity. **Remove / Reset to current folder** changes the mapping.

Markdown **Contents** lists up to 200 top-level headings; heading links, **Back** and **Whole document** navigate sections while preserving source drafts. Mermaid flowchart, sequence, state, class and ER fences render natively; errors retain source. Limits include 24 diagrams/document, 24,000 characters and 300 lines/diagram, and 15 seconds/batch. The bundled renderer uses Node. See [renderer notices](mods/files-plus/MERMAID-NOTICES.md); maintainers rebuild with `npm run build:mermaid` using the pinned build dependencies in `tools/mermaid`.

## Changes, History and review

Switch between **Changes** and **History** above the list, and use the **…** actions for **Tree / Flat**, **Graph**, **PR / CI**, **Review notes** and larger diffs. Changes separates **Staged / Unstaged** and supports **Inline / Side by side**, with the two buttons above the diff. Drag the horizontal divider to resize the file list and diff; Changes, History and expanded previews remember their heights. History loads 50 commits/page; select one for the whole commit diff, or **↗** for the larger view and its **Files** list. Ahead/behind reflects the last fetched refs. Preview limits are 1,000 changed files and 2,500 tracked diff lines (1,500 untracked).

Right-click a changed file for paths, system opening, Finder reveal, **Stage / Unstage** and references. Partially staged files can offer both actions. Stage/Unstage starts immediately with progress, closes on success and offers Retry on failure. **Commit Staged** uses all staged changes plus the entered message, with the repository's usual Git hooks. In a local macOS regular tracked **M** text file, select a `@@` header or hunk arrows, then **Stage hunk / Unstage hunk**. Hunk actions update the index while retaining working files; conflicts, changed source versions, index locks and incomplete/binary diffs require refresh or whole-file actions.

**Stage or unstage lines** in the same local UTF-8 text files. Click a red or green line in either diff view. **Shift-click** on the same side to select a range within one hunk. A replacement selects the old and new lines together, paired by position in the split view. **Option-click** to select just one side. Check the highlights and the green and red counts, then click **Stage line(s)** in Unstaged or **Unstage line(s)** in Staged. The button updates only the index. Selecting lines adds no polling or background jobs. Click **×** beside Comment, a `@@` header or a hunk arrow to return to whole hunks.

Select a diff line, **Shift-click** a range, then **Comment selection / Comment file**. Open **Review** to edit the combined feedback and choose a live agent before sending. Comments retain their original code context and can become outdated; **Viewed** follows the content version. Review drafts are stored per machine/checkout, and uncertain delivery remains available for manual checking.

**PR / CI** uses the selected machine's authenticated `gh`: up to 40 PRs, 150 checks/PR, 50 initial review threads and 64,000 displayed log characters. Refresh, read failed logs, copy summaries or add them to Pending prompts. **Graph** draws up to 200 topological commits; filter by HEAD/branch, copy a SHA or open the commit diff. The ref picker supports 500 refs and 32 graph lanes. Both tools are read only; fetching remains a separate Git action.

## Sessions

In **This folder**, the folder name and path share one line. Long paths shorten in the middle. When space is tight or Compact mode is on, only the name and any remote host remain. Hover over the name to see the full path. The **Agent** and **Source** filters open in a narrow popover, with each list aligned to its field.

Click **Sessions** after Changes to use the full right panel; click again to close it. **This folder / All folders**, the Agent/Source filter menu and search by title, path, provider or ID narrow the list. Source options include Main, Auto review, Subagent and Unknown. The **…** menu holds Notes, Project commands, Pending prompts, Session Trash, Projects and Tools; row **⋯** actions apply to that captured session.

Use **Switch** for a running Herdr session or **Resume** for local history in its original directory. Resume invokes `claude --resume <id>`, `codex resume <id>` or `agy --conversation <id>` with normal CLI configuration. **Rename** sets a local display name; empty restores the original. **Last Answer / Preview** reads local Claude/Codex answers on demand and offers bookmarks, extracts and annotations. History refreshes every 30 seconds, scanning up to 6,000 entries and 500 recent records/provider; large JSONL metadata is read from the ends. Codex archived records and nested Claude subagent files are excluded. Exact visible session IDs merge live/history entries; other live terminals remain separate.

History and agy summary metadata require local macOS; remote live sessions remain reachable in All folders. Set Sessions `content.props.node` if Node is outside Herdr's PATH, and `stores.claude` / `stores.codex` for custom stores; defaults follow `CLAUDE_CONFIG_DIR` / `CODEX_HOME`. agy resume uses its default store.

For stopped local history, **⋯ → Move to Trash…** shows the captured session and file list before confirmation. Use **Sessions … → Session Trash → Restore…** to unpack recognized transcripts/attachments to their original locations. The data directory must share the home volume; running, occupied, ambiguous or symbolic-link targets are rejected. Resolve existing destination conflicts before Restore. Keep Herdr's `session-trash/` records until recovery is complete; Finder Put Back restores only the bundle, and emptying macOS Trash removes its contents permanently. Failed moves retain recoverable records when rollback needs attention. Project files and shared provider indexes are retained.

## Pending prompts and notes

**Sessions … → Pending prompts**, a live row's prompt action, or **Add reference to pending prompts** in Files/Changes opens the queue. Search **Add reference**, Notes, PR summaries, Timeline, Images and Screen picker open a new, prefilled **draft inside that queue**. Edit it and choose a live agent on its captured machine to append a pending item. Unassigned drafts persist and can be reopened, kept or removed; existing recipient items and composer text are retained. Select **Edit / Remove**, **Preview send…**, or **Preview send all…**, inspect the message, then **Send**. Sent items remain records; editing one makes it pending again. For uncertain delivery use **Check delivery…** and mark arrived or allow retry. Limits: 40 queues, 40 items/queue, 40 unassigned drafts, 12,000 characters/instruction and 48,000/send; larger captured drafts can be shortened before assignment. Closing the panel keeps drafts.

Open **Notes** from Sessions **…**, a session row, or a Project Spaces **Project notes** menu. **Project / Session / Global**, **All notes** and search cover saved and closed contexts. Typing pauses save automatically; **Save / Cmd+S** saves explicitly. **Restore draft** recovers unsaved text; conflicts retain the current text for copy or reload. **Versions** keeps three prior versions. Archive/unarchive, confirmed old-version clearing, and archived-note removal manage storage; a removed note's latest text remains in recovery. Notes live in `data/workspace-notes/notes.json` under the Herdr home. **Add to pending prompts…** uses the queue draft flow above.

## Project commands, presets and workspace tools

**Sessions … → Project commands**, or the matching Project Spaces context action, saves templates per captured machine/project. Enter title, absolute cwd and literal JSON argv, for example `["/bin/echo","hello world"]`; shell syntax requires an explicit shell executable. Save, favorite, reorder, edit and recover unfinished forms. **Run** starts a detached task; **Console** opens live or retained output; **Cancel run** confirms and rechecks its identity. Closing the panel leaves tasks running.

**Sessions … → Projects**, also under **Tools**, manages workspace presets: save, duplicate, edit, favorite or remove. Specify an existing checkout, machine, up to eight file roots, agent argv and one to three terminal entries. Review the launch plan, then **Launch** creates a new space/tabs. Inspect partial or uncertain results before another attempt; incomplete forms remain drafts.

**Session ⋯ → Work timeline / Session images** opens captured local Claude/Codex evidence. Use newer/older pages, Details, Copy evidence or Add to pending prompts; Timeline shows recorded times/durations, while images support zoom and Copy path. Pagination stops at 20 pages; images show 12/page and use a 24-hour/32 MiB/96-item cache. agy and remote history remain summary/live-session features.

**Sessions → Tools → Deliverables** stores project/machine file and HTTP(S) link records. Add or drop files, mark read/unread, search/filter, archive/restore, then open the selected file/link. Records live in `data/workspace-deliverables/store.json`. Explicit CLI registration:

```sh
node ~/.config/herdr-app/mods/sessions-plus/deliverables-helper.mjs add \
  --root /path/to/project --file reports/result.md --title 'Analysis result'
```

**Sessions → Tools → Screen picker**, also on live-session **⋯**, reads the captured terminal's screen and up to 200 history lines. **a–t** selects the current page; **Enter** copies. Preview paths, open HTTP(S) links, copy or add evidence to queue drafts. A replaced terminal or changed folder requires reopening.

**Sessions → Tools → Screenshot mode** hides all four owned mods and their dialogs. **Reveal** restores them. Terminal output, Herdr's native tabs and notifications, and unrelated mods remain visible. Automatically managed tab titles are temporarily cleared.

## Project and agent sidebar

In the unified sidebar, open **… → Display → Recently closed** to choose 1–50 entries (default 10) or 0 to hide the list. The setting persists locally. The folded list shows confirmed local sessions observed closing by the footer. Clicking an entry revalidates the session before reopening it. An entry whose session file is gone leaves the list within five minutes while Herdr is in front. A terminal that only shows a Claude background session is not listed when it closes, because the session keeps running. Changing the limit leaves history intact.

**Preview on hover** shows recent terminal lines, which may contain sensitive output. Screenshot mode disables previews. **Follow active agent** reveals the selected terminal outside search and filters. Detailed rows add recognized activity hints. **Next** cycles through blocked then completed agents. Run `node configure-launcher.mjs` to bind ⌘⌥J on macOS or Ctrl+Shift+J elsewhere if free. Git badges show conflicts, changes and upstream differences. CI failures come from explicit PR reads for the same branch and commit and expire after 15 minutes.

Enable **`--unified-sidebar`** for one project/space/tab/task tree, or use `--project-spaces` and `--agents-plus` independently. **Projects / Status ▾**, search, **All / Active / Needs attention**, and **Expand all / Collapse all** navigate the shared tree. Active includes working/blocked/done; Needs attention includes blocked/done. The footer **N agents · N needs you** switches to Needs attention and expands a collapsed unified sidebar. Without that sidebar it explains how to enable it. Click a task to focus/peek its freshly verified agent; explicit child links fold within the tree. Projects have colored initials, and folded helpers show a count.

Projects group a Git checkout and its worktrees, or a non-Git working folder. Drag spaces onto a project or use **Move to project**, **New project…**, **Back to…** and **Release moved spaces**; rename/color/reorder headers and use **+** for a new space. **Group by Project / Status / None**, **Sort Manual / Recent** and group folding remain available. Project + Manual keeps native space navigation in displayed order. State is kept in `project-spaces.v1`; the filter uses `project-spaces.filter.v1`.

Use **Display → Detailed / Compact** for row density, shared with Files/Changes/Sessions. Titles stay on one line with full tooltips; Detailed adds available activity context. Folders show relative paths, omit main/master branch decoration and retain full paths in tooltips. Working and Idle show an icon only; other reported states add a word in Detailed. Right-click **Pin directory / Pin project**, or pin a task; hover the row and click the pin to unpin. Pinned/attention entries appear once, with their containing directories when appropriate. Search temporarily expands matches and clearing it restores folds. An open project menu hides the hover tooltip of its row.

Separate **Agents Plus** offers native Priority / Grouped by space sorting and pin placement **Together at top / Split by space / Inside groups**. Pins use Herdr `terminal.pin`, and next/previous-agent navigation follows the display. `--separate-sidebar` restores the recorded two-block structure; ordinary updates retain your selection.

## Footer quota and resources

Click the sliders beside the Settings gear at the bottom left to open **Workspace settings**. If the sliders are hidden or absent, use the single entry in the full **Usage stats** dialog. The icon panel saves its own preferences for each layout. Changes take effect immediately. **Reset stats** turns off the five switches and restores the 15-minute interval. Window transparency stays as you set it.

- **Refresh interval** defaults to 15 minutes. Type a whole number from 1 to 1,440 and press Enter or click away, or use − and +. Herdr recalculates the next quota check from each CLI’s last attempt. Opening Stats or Details and clicking Refresh can reread local logs. Codex account totals are queried on demand at most once per interval, separately from quota.
- **Status bar stats** starts off. Enable it and select at least one CLI to show the strip, refresh button and popover. Turning it off stops quota polling and leaves the other footer controls in place.
- **Usage stats** starts off. Turn it on to see **Stats** and **Details** and use the standalone **Usage stats** dialog in Launch or Tools. While off, the dialog explains how to enable statistics. No new usage log scans or Codex account usage requests start.
- **Codex**, **Antigravity (agy)** and **Claude Code** all start unselected. Click their cards to include them in quota checks. Usage totals, charts and tables include all selected CLIs. Antigravity alone enables Stats. The workspace reads [quota and reset times](https://antigravity.google/docs/cli/commands/usage/) separately from usage in local `~/.gemini/antigravity-cli` conversation databases and transcripts. Database reads use private snapshots with Node.js 22.13+ and include committed WAL records. A step in both sources counts once. Removed or unsaved history cannot be recovered from quota percentages. Costs use [Gemini text API prices](https://ai.google.dev/gemini-api/docs/pricing) or known Claude rates. Antigravity sessions have no work timeline or Last Answer preview. Turning off all three also hides the strip. Sessions filters are independent.

**Stats** estimates Codex usage for the selected 7 or 30 days. For each reported day, the account total wins even if it is zero or lower than the local count. Today's figure can lag. Only dates missing from the account response use local logs. The tooltip lists how many days each source supplied. The sum is multiplied by one blended API rate. Only local tokens with listed prices contribute to that rate. The 7-day view keeps its own rate only when its priced local tokens reach both 1M and 20% of the week's total; otherwise it uses the 30-day rate. The cost tooltip shows the rate's range and sample size. With no priced sample it shows **Unpriced**. Model details cover local logs only. The amount is an estimate of API value, separate from your subscription bill.

The quota strip follows the branch and agent count. **Remaining / Used** switches the same readings; each provider shows up to two labeled percentage/reset windows such as `5h 71% 4h 1m · 7d 94% 6d 10h`. The lowest remaining window is highlighted. Each current percentage turns orange when usage exceeds elapsed time by more than 10 percentage points. At 10% remaining or less, red takes priority in both modes. Click for all windows with their individual progress bars, reset times and update times. Per-model Claude windows such as Fable appear only there. Missing five-hour resets use the documented 5h default; other unknown resets use —. Narrow layouts progressively hide percentages and labels while retaining access through Quota. **Refresh** spins during reads and follows the same interval as automatic requests. Hover for the remaining wait, update time or error. The strip and popup share the same readings. Failed readings show warnings and may retain a **Stale** snapshot. After installing/signing into a CLI, Refresh checks it again.

Claude quota uses existing OAuth credentials and the Anthropic usage endpoint; reopen Claude Code to renew expired login. Codex uses `account/rateLimits/read` from its app-server. agy uses unified sign-in and `agy usage --json` (CLI 1.5.30+). Quota selects the Gemini group by ID or name, even when another provider appears first. A missing group leaves quota unavailable. Stats includes all models used through agy. The next scheduled poll detects installation or sign-in. An unexpected model turn pauses queries for that version. These are local account quotas, including while viewing a remote workspace. Herdr keeps the latest processed readings in a private folder under `data/cli-stats/` to avoid duplicate requests across windows and restarts. It stores no credentials or raw API responses.

The memory/terminal badge before **commands** shows Herdr resident memory and terminal count. Hover for totals; click **Resources** for CPU history and Herdr/terminal process groups, fold groups or Refresh. Sampling uses local `ps` every five seconds, every two while open; 100% CPU is one core. Amber marks Herdr above 1.5 GB or 80% CPU. Windows hides the badge. Click **commands** for the command palette; its displayed shortcut follows the current binding.

## Glass look

The window is one sheet of dark blue glass, with the sidebar, the terminals and the right panel directly on it. Click the sliders beside the gear in the lower left to open **Workspace settings → Window transparency**. Release the slider, press Enter or leave the number field to save a whole percentage for this layout. The value sets the maximum at the edges. The center behind the terminals lets through about 40% as much light. At 0% the picture is opaque. New layouts start at 8% on macOS and Windows and 0% on Linux. The control appears only for the bundled glass background with window blur enabled.

Each new custom value uses a local image of about 3.6 MiB in `data/agent-workspace-glass/`. The helper runs only when applying a custom value. The pack adjusts its menus and hover cards using the colors of the bundled picture at their position and the chosen percentage. Dialogs use the center and notifications use the lower right. All stay opaque for legibility. Herdr Mods never samples the desktop.

In a split tab a thin outline marks the pane you are in, and the others fade. Tabs and panel buttons are 31 pt high, and each macOS tab keeps its close button on the left, before the icon. Terminals have a 28 pt header and 2 pt of vertical padding.

`node update.mjs` does not change an installed layout. To give it this look, run:

```sh
node update.mjs
node configure-toolbar.mjs
```

The layout keeps its name, blocks and shortcuts. Whenever the script changes the layout, the previous file goes to `layouts/.agent-workspace-backups/`; move it back to `layouts/Agent-Workspace.json` to return to it. On a layout that already has the look, the script brings the tab bar up to date and keeps your own changes. If the layout still has an earlier look, with cards under the lists, the script also changes its picture and the colors you have not edited to the frosted window, and removes **Pane gaps**. It does so each time it runs. To keep the earlier look, or go back to it, copy its picture from `mods/files-plus/glass/` to another folder in the Herdr home: `obsidian-blue.jpg` for the dark blue look of 0.29.0, `graphite.jpg` for the gray one before it. Then set `background.image` to that copy in the layout that still has the earlier colors: your layout before you run the script, or the backup you moved back afterwards. In both cases run `node configure-toolbar.mjs` after that, so that the buttons beside the tabs line up with them. When it cannot apply the look, it changes nothing and prints why.

For your own picture, put it in the Herdr home, set `background.image` in `layouts/Agent-Workspace.json` and run `node update.mjs --rebuild-layout`. The lists and the terminals then lie on translucent cards, so that they stay readable on any picture, **Pane gaps** sets the distance between them, 8 pt by default, and nothing shows through the window.

**Motion**, on by default under **Settings → Look**, slides the highlight to the tab you switch to and lets the status dot of an agent that needs you breathe, in the tab bar and the sidebar. The dot breathes for a minute when the agent starts to need you, and again when you come back to Herdr after more than ten seconds. It does not go on forever because a running animation keeps Herdr redrawing. What is in front of you stays still: the selected tab, and the focused agent in the sidebar. If Herdr's tab bar has changed in a way the script can still style but not animate, it says so and the tabs stay still. If it cannot be styled either, a new layout keeps Herdr's own look, and a glass layout you already have stays as it is.

The glass stays dark in the light appearance. Menus and dialogs are solid because Herdr cannot blur what is behind them. A terminal program that paints its own background shows as a solid block.

The cards and their lit edge are inspired by [Herdr Glass](https://github.com/noah4520/herdr-glass) and [Echo](https://github.com/cdownsimon/herdr-echo), the motion by [Merdr](https://github.com/melik-droid/Merdr) and [Huntaway](https://github.com/Hon-Lu/herdr-threads).

## Validation and license

Run `npm test` and `herdr-app check mods/<mod>` for all four mods. macOS filesystem tests use isolated temporary files and session fixtures. For visual inspection in a running development instance, use `herdr-app status` and `herdr-app shot /path/to/preview.png`. The packaged preview uses sample data; interactive coverage is described in each delivery report. Publish this directory with its preview and recipe under the **herdr-mod** topic if sharing a separate repository.

Apache-2.0; see [LICENSE](LICENSE) and [NOTICE](NOTICE). Base components derive from [Herdr's shipped mods](https://github.com/herdrdev/herdr-app/tree/816d2057d83f0cbd3705926c0231fb12963ae0fb/defaults/mods). File type icons are from [Symbols](https://github.com/miguelsolorio/vscode-symbols) ([MIT](mods/files-plus/licenses/vscode-symbols-MIT.txt)) and project icons from [Lucide](https://lucide.dev) ([ISC and MIT](mods/project-spaces/icons/project/LICENSE)); maintainers rebuild both with `tools/icons/build.mjs`. Provider icons are loaded from Herdr at runtime; those in the preview picture keep their [MIT notice](mods/sessions-plus/icons/LICENSE).
