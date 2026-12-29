<p align="center">
  <img src="https://raw.githubusercontent.com/m00nreport/chatty/main/public/icon.png" width="112" alt="Chatty">
</p>

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=m00nreport.claude-code-companion-vscode"><img src="https://vsmarketplacebadges.dev/version/m00nreport.claude-code-companion-vscode.svg?style=flat-square&color=ff9a8b&label=marketplace" alt="Marketplace version"></a>
  <a href="https://github.com/m00nreport/chatty/actions/workflows/check.yml"><img src="https://github.com/m00nreport/chatty/actions/workflows/check.yml/badge.svg?branch=main" alt="Checks on Linux, Windows and macOS"></a>
  <a href="https://github.com/m00nreport/chatty/actions/workflows/package.yml"><img src="https://github.com/m00nreport/chatty/actions/workflows/package.yml/badge.svg" alt="Store package matches source"></a>
  <img src="https://img.shields.io/badge/license-MIT-brightgreen?style=flat-square" alt="MIT licence">
  <img src="https://img.shields.io/badge/VS%20Code-1.93%2B-blue?style=flat-square" alt="Requires VS Code 1.93 or newer">
</p>

# Chatty: more than the official extension for Claude Code in VS Code

<p align="center">
  <a href="https://marketplace.visualstudio.com/items?itemName=m00nreport.claude-code-companion-vscode"><img src="https://raw.githubusercontent.com/m00nreport/chatty/main/public/install-vscode.png" height="68" alt="Install in VS Code, free on the Marketplace"></a>
  &nbsp;
  <a href="https://open-vsx.org/extension/m00nreport/claude-code-companion-vscode"><img src="https://raw.githubusercontent.com/m00nreport/chatty/main/public/install-open-vsx.png" height="68" alt="Get it on Open VSX for Cursor, Windsurf and VSCodium"></a>
</p>

**Chatty Powered by Claude** is a free, open-source chat panel for people who
want to see more of Claude's work:

- its thinking, word by word, as it happens
- every file it edits, while it is being written
- what it is doing now, and the time and tokens each plan step took
- every subagent in a live tree, with a stop button for each
- a separate worktree for a session, in one click
- pictures, video and Markdown previewed right in the chat

Open source. No telemetry, no server of ours: [what it connects to](#what-it-needs).
It runs Anthropic's own Claude Code, through the public
`@anthropic-ai/claude-agent-sdk`.

![Chatty in VS Code: subagents at work, then a turn's edits and commands folding into one line](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/live-session.gif)

## What Chatty adds

The official extension has its own form of a few of these, such as Remote Control
and reading your terminals.

- **Live Subagent Tree.** A big task can start smaller agents to do parts of
  the work. This panel shows them all in a tree. For each one you see its name,
  if it is still working, and how many tokens it used. You can stop any one of
  them, so you always know what is going on.

  ![Three subagents at work, one of them opened to show the subagent it started](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/subagents.gif)

- **Compact work.** A long turn can be forty steps. They run by in a window of
  five lines with a count above it, and fold into one line when the turn is
  done. Open the line to see every step, and a step to see its diff.

  ![Reads, edits and commands going by in a small window, then one line, then the diff](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/compact-work.gif)

- **Live Thinking.** You can watch the model think while it works. The words
  come in slowly, so a long thought is easy to read. You can show one line, a
  few lines, or all of it.

  ![The model's thinking appearing word by word above the message box](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/thinking.gif)

- **Task Planner.** The model makes a to-do list and keeps it above the message
  box. Each step gets a check when it is done. When it finishes, you can see
  how long each step took and how many tokens it used. If the work moves on and
  the plan is stale, there is an x to put it away - Claude is told, so it does
  not simply record the same plan again.

  ![Four steps being ticked off, then the finished plan with time and tokens for each](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/plan.gif)

- **Where the session is working, and a worktree for it.** A row above the
  message box says which folder this session is in and which branch it is on,
  and follows a checkout you make in Source Control while the tab is open.
  Before you have said anything, the worktree pill is an offer: press it and
  this session moves into a git worktree of its own - same tab, same window -
  so an agent can work on a branch while you carry on in yours. Later on, ask
  Claude for a worktree and it makes one itself. The pill turns orange once the
  session is in one, because the rest of VS Code still shows the main checkout.

  ![A branch switched in VS Code, a worktree made with the button, and one Claude made](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/worktrees.gif)

- **Several folders in one window.** With more than one folder open, Claude
  works in all of them: it reads and edits in the others the way it does in
  the first, and can use their skills. A session starts in the first folder,
  and that is the one whose `CLAUDE.md` it reads.

- **Stop All.** Some agents keep working in the background after a turn ends.
  One button stops all of them at once.

  ![The activity strip above the message box, and one Stop all button](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/stop-all.png)

- **Send Modes - Steer, Interrupt, Queue.** You can send a message while the
  model is still working. **Steer** adds it to the work now. **Interrupt** stops
  the work now. **Queue** waits until the work is done. You pick the one you want
  for each message. A message that is still waiting says `in queue`, and stops
  saying it the moment Claude picks it up - so you never have to guess whether
  it landed. Until then, × takes it back and Edit puts it back in the box.

  ![The Sending mid-turn menu, with Steer, Interrupt and Queue](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/send-modes.png)

  ![A sent message marked in queue](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/queued-message.png)

- **Slash commands show their work.** A command like `/code-review` does its
  thinking in a session of its own. Instead of a long silence, you get a box
  named after the command that fills in as it goes: what it reads, what it
  runs, what it concludes. It is drawn differently from the agents Claude
  starts for itself, because this one is something you asked for by name.

  ![A slash command in a box of its own, with the tools it ran](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/forked-skill.png)

- **Remote Control.** Turn on one switch to open the session in the Claude app
  on your phone. From the phone you can type, allow a tool, change the model, or
  stop the work. It is full control, not just reading.

  ![The message box with Remote switched on](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/remote.png)

- **Claude sees your VS Code terminals.** Ask what is running and it looks: the
  command, how long it has been going, what it printed, and how it ended. So it
  can read a failing build or a dev server log itself instead of asking you to
  paste it, and it will not start a second server on a port you already have
  one on. Only the terminals inside VS Code - a separate console window is
  invisible to it - and one that was already open before the window started is
  reported as unreadable rather than as idle. It can also run a command in a
  terminal of its own where you can watch it, and asks first the way it does for
  any other command. There is a switch in Settings if you would rather it did
  neither.

  ![Claude reading why a dev server is down, asking to start it on another port, and starting it](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/terminals.gif)

- **Files Claude wants you to see, right in the chat.** A screenshot it took, a
  screen recording, a report it wrote: instead of opening a folder for you to
  dig through, it puts the file in the conversation. Pictures and videos appear
  as a preview you can enlarge, copy or save, and Markdown appears rendered.
  Any other file gets a card that opens it in VS Code or shows it in its
  folder. Ask it to show you a file and it does the same.

  ![Two pictures and a rendered Markdown file in the chat](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/file-previews.gif)

- **Messages between sessions.** Claude can send a message to another Claude
  session on your machine - a tab beside this one, or one working in a different
  folder. It arrives in the chat as a card that says who it came from, sitting
  where it landed rather than at the bottom. Each card is one line until you
  click it, so a long exchange between two of them does not take over the
  screen, and what Claude sends is shown the same way.

  ![One session asking another a question and getting the answer](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/sessions.gif)

- **Workflows as a table.** When a run fans out to many agents at once, each one
  gets a row: what ran, which model, the tokens, the time, with a tick when it
  is done. Hover a row to see the prompt that agent was sent and what it
  answered.

  ![Four reviewing agents finishing one by one, then two that fix what they found](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/workflow.gif)

- **Radio.** Music in a strip above the message box while Claude works. Point at
  the strip and press + to pick from popular stations by genre or search the
  open Radio Browser directory, and listen to a station before you add it. Play, pause, skip or
  remove from any Chatty tab - one of them plays. It goes quiet while you
  dictate. Off until you turn it on in Settings.

## The basics are here too

- Chat in an editor tab, with live Markdown replies and code blocks you can copy
- Mermaid diagrams drawn in the reply, with their source one press away
- Auto mode, or a card that asks you before a command runs

  ![A permission card asking before a command runs](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/permission.png)

- Shows a file while it is being written, and the change as a diff you can undo

  ![A test file appearing line by line in the chat](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/code.gif)

  ![A file change as a diff, with Discard and Open](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/file-edits.png)

- Plan mode: you see and agree the plan before the work starts
- Slash commands - agents, skills, and more
- Add files with `@`, paste or drop images, and send the file you have open

  ![Files attached to the message box as chips](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/attachments.png)

- Answer the model's questions right in the panel

  ![A question card with four options, one of them Other](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/questions.png)

- Shows the cost, the tokens, and how full the context is

  ![The cost, token, context and plan-limit meters on the message box](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/usage-meters.png)

- Past sessions: open, rename, archive, sort into groups of your own, and go back to them

  ![The opening screen, listing recent sessions](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/session-history.png)

- Voice input (dictation), on your own Deepgram key. Hold a key while you talk
  and let it go to send - [how to set it up](#for-the-microphone-a-deepgram-key)
- Follows your VS Code theme, light or dark

## Small things you feel every day

- **Web search with its sources.** When the model searches the web, you see how
  many sources it found and which sites they came from. Click one to open it.

  ![A web search showing how many sources it found and which sites](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/web-search.png)

- **File names you can click.** When the model writes a file name in its answer,
  the panel checks that the file is really there and makes it a link. Click it
  to open the file, at the right line.

  ![An answer with a code block and file names drawn as links](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/clickable-paths.png)

- **A line where the chat was compacted.** When old messages are summarised to
  free up room, you see where it happened and how much was saved.

  ![A line across the chat saying where it was compacted and how much was saved](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/compaction.png)

- **You know it is waiting, not stuck.** If the model has to wait or try again,
  the panel says that instead of looking frozen.

  ![Lines saying it is retrying, and when each limit resets](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/waiting.png)

- **Your own answer to a question.** Every question card has an "Other" row, so
  you are never stuck with only the options the model thought of.
- **An MCP server can ask you too.** When a server needs a form filled in or a
  sign-in page opened, it shows as a card in the chat instead of failing
  quietly.
- **Copy a reply with its formatting.** Tables, lists and bold paste as they
  look into Google Docs, Word, Notion or Slack, and as Markdown into an editor.
- **A dot on the tab that wants you.** A blue dot on a session's tab says
  Claude is waiting for your answer, or finished while you were looking
  elsewhere.
- **What it recalled from memory.** When Claude reads something out of its
  memory, the panel shows which files it came from and what it took from each.

  ![A fold showing what was recalled from memory, and from which files](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/memory.png)

- **An arrow back to the newest message.** Scroll up a long way and it appears
  over the chat. Click it to come back; it goes away by itself once you are
  there.
- **Every tab keeps its own settings.** Choose one model in one tab and another
  in the next; reload the window and each comes back the way you left it. A new
  tab opens with whatever you chose last.
- **Click any image to see it big.**
- **Bookmarks.** Save a reply you will need again. The list of them stands above
  the message box, and a click takes you back to the reply.
- **Reply to part of an answer.** Select text in a reply and press Reply: the
  part you picked goes above the message box and is sent as a quote, so Claude
  knows what you are answering. Copy sits beside it.

## The settings menu

Open the settings menu in the message box to set:

- **Model** - all the models Claude Code offers, plus other Anthropic models you
  add yourself (see `claudeCodeCompanion.olderModels` below).
- **Reasoning effort** - how hard the model thinks, from low to max, picked on
  a track right in the menu.
- **Answer style** - Default, Concise, Explanatory, Learning or Proactive, plus
  any style you have written yourself in `.claude/output-styles/`. Concise trims
  the talking rather than the work, Explanatory says why as it goes, Learning
  teaches while it works and asks you to write some of the code yourself, and
  Proactive gets on with it instead of asking about routine decisions. It is
  chosen as a session starts, so a change applies from the next one. Under
  Default the row also names what that turns out to be, since a style set in
  your own `~/.claude/settings.json` is one the panel would otherwise have no
  way to tell you about.
- **Sending mid-turn** - Steer, Interrupt or Queue (see above).
- **Auto-compact** - how long a conversation gets before it is summarized:
  Auto, or at 1M, 600K, 400K, 300K or 200K tokens. It applies from the next
  session.
- **Radio** - the radio strip above the message box (see above).

![The model menu, with the models Claude Code offers and older ones you add yourself](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/settings-models.png)

- **Appearance** - turn parts of the panel on or off:
  - **Activity strip** - the live strip and subagent list above the box
  - **Live plan pin** - keep the plan above the message box while the model works
  - **Cost counter** - what this session has cost
  - **Token counter** - how many tokens it has used
  - **Context meter** - how full the context is
  - **Plan limit meters** - your 5-hour and weekly limits
  - **Tool call chain** - open tool calls instead of folding them
  - **Compact work** - a turn's steps in a small window while Claude works,
    then one line that opens to all of them. Turning it on turns Tool call
    chain off, and the other way round
  - **File previews** - Claude can show you a file right in the chat
  - **Microphone** - speak into the message box instead of typing. Off until
    you turn it on; it needs [a key of your own](#for-the-microphone-a-deepgram-key). It switches
    itself off when you send, after 30 seconds without words, and after two
    minutes at most. Right-click it for its own options.
  - **Remote and Device** - the two controls that reach other devices. One
    that is connected stays on screen either way.
  - **Folder, branch, worktree** - the strip above the message box
  - **Prompt suggestions** - a likely next message, greyed into the empty box,
    taken with Tab or →
  - **Subagent progress line** - a few words on what a running subagent is
    doing. Off until you turn it on: Claude Code writes each line with an
    extra request for every running subagent

![The Appearance menu, with a switch for each part of the panel](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/settings-appearance.png)

Next to the menu you can also set the **permission mode**:

- **Auto** - the one you start with. A second model checks each action and stops
  the risky ones, so work goes on without a card for every command. Not every
  model and account has it; without it the session asks for commands
- **Ask for commands** - edits to files in your folders go ahead; commands and
  web access ask first
- **Plan mode** - Claude works out a plan and waits for you to agree
- **Read only** - no edits and no commands
- **Allow everything** - nothing asks

A new tab opens in the mode you chose last, in any folder.

## What it needs

Claude Code itself. If you use the official extension, you already have it. If
not, Chatty's first tab offers to install it. To do it yourself on macOS and
Linux:

```
curl -fsSL https://claude.ai/install.sh | bash
```

On Windows, in PowerShell:

```
irm https://claude.ai/install.ps1 | iex
```

If your copy is in a special place, set `claudeCodeCompanion.claudePath` in
Settings.

### For the microphone: a Deepgram key

Dictation is the one feature that does not go through Claude Code. It sends
what you say to [Deepgram](https://deepgram.com), on your own account, and it
is off until you turn it on:

1. Sign up at [console.deepgram.com](https://console.deepgram.com). A new
   account comes with free credit and asks for no card.
2. Create an API key there.
3. In the panel, turn on Settings > Appearance > **Microphone**, press the
   microphone, and paste the key when it asks.

The key is kept in VS Code's secret storage. **Chatty: Set Deepgram Key**
replaces it and **Chatty: Forget Deepgram Key** removes it. What it costs past
the free credit is Deepgram's to say: [deepgram.com/pricing](https://deepgram.com/pricing).

Right-click the microphone to choose:

- **Microphone** - which one to record from.
- **Language** - the language you speak.
- **Hold to talk** - hold a key while you talk and let it go to send. The key is
  the right Ctrl, or the right Option on a Mac, and **Key** changes it to
  another key or a combination. It works while the Chatty panel has the focus.
  Letting go sends only if you said something. Backspace, pressed while you
  hold (Delete on a Mac), throws away what you said.

![Words appearing in the message box while somebody talks, and going out as a message](https://raw.githubusercontent.com/m00nreport/chatty/main/public/features-images/hold-to-talk.gif)

## Getting started

Install Chatty from the
[Marketplace](https://marketplace.visualstudio.com/items?itemName=m00nreport.claude-code-companion-vscode),
or from [Open VSX](https://open-vsx.org/extension/m00nreport/claude-code-companion-vscode)
in Cursor, Windsurf and VSCodium. In the Extensions view of any of them, search
for `Chatty Powered by Claude`.

Click the Chatty icon on the left side bar and start a new
session. It opens in an editor tab. You can also press `Ctrl+Alt+C`
(`Cmd+Alt+C` on a Mac).

## Settings

- `claudeCodeCompanion.claudePath` - where the `claude` program is, if it is in
  a special place.
- `claudeCodeCompanion.olderModels` - extra model names to add under the ones
  Claude Code shows.
- `claudeCodeCompanion.dictationLanguage` - the language the microphone listens
  for.
- `claudeCodeCompanion.dictationKeyterms` - names and terms the microphone
  should expect, such as a product or a library you say often.
- `claudeCodeCompanion.dictationDevice`, `claudeCodeCompanion.dictationHold`,
  `claudeCodeCompanion.dictationHoldKey` - what the microphone's right-click
  menu sets.
- `claudeCodeCompanion.autosave` - save a file you have unsaved changes in just
  before Claude reads or edits it, so it works on what you see. On by default.
- `claudeCodeCompanion.remoteAtStartup` - open every new session on claude.ai
  right away, so you can read and answer it from your phone. **Off by default.
  Read this before you turn it on:** it lets your phone control this computer,
  and anyone signed in to that account can control it too.

## Your Claude account, and what this does with it

This panel is a window onto Claude Code, not a second way into Claude. Nearly
everything here works by running the `claude` program exactly as Anthropic
published it, and drawing what it reports.

- **It never asks you for a Claude password, token or API key**, and it reads
  none to run a session. Signing in happens in Claude Code's own flow, in your
  browser, on Anthropic's pages. Your usage is billed to you by Anthropic under
  the plan you already have.
- **There is no account here and no server here.** This extension has no
  backend, nothing to sign up for, and nowhere of its own to send anything.
- **No telemetry, no analytics, no crash reporting.** There is no such library
  in it, and the panel itself is loaded under a `default-src 'none'` Content
  Security Policy, with one opening: audio and video over HTTPS, which the
  radio needs. The panel uses it only for the stations you pick. Claude Code
  itself follows VS Code's telemetry setting: turn it off there, and the sessions this
  panel starts send no usage metrics or error reports.
- **Nothing of yours goes anywhere** beyond what Claude Code itself does with
  the folder you opened. Two things go into a session that Claude Code does not
  add by itself, and you can switch both off: your saved memories in full rather
  than as a list (`claudeCodeCompanion.loadMemoryBodies`), and what your VS Code
  terminals print, when Claude asks to read them (Settings > Terminals).
- **What it keeps, it keeps on this machine**, in VS Code's own storage. That
  is your settings, the last lists of models, skills and agents, the usage
  figures on the bar, which notices and plans you closed, your radio stations,
  copies of files you dropped that had no path of their own and of videos shown
  in the chat, and what each workflow said about its agents, with short previews
  of their prompts and answers. The copies and the workflow notes are deleted
  after a week.

Two features are the exception, and both are **off until you turn them on**:

- **Microphone** (Settings > Appearance) sends what you say to Deepgram, on
  **your own** Deepgram account. The first time, it asks for an API key - a new
  account at [console.deepgram.com](https://console.deepgram.com) comes with
  free credit and asks for no card. The key is kept in VS Code's secret
  storage, and "Chatty: Forget Deepgram Key" removes it.
- **Radio** (Settings) asks the open [Radio Browser](https://www.radio-browser.info)
  directory for stations when you open the station list or search it, and
  plays the stations you pick straight from their own servers, which see your
  IP address the way any radio player's would.

Deepgram, Radio Browser, the stations you play, and Claude Code itself, are
every outbound connection this extension is capable of making; your Claude
sign-in is never read by it.

Where there is no Claude Code yet, the first tab has a button that installs it.
It opens a terminal and runs Anthropic's own installer from claude.ai there, for
you to watch, and only when you press it.

**Remote** (the button by the message box) is not an exception: it asks Claude
Code to open the session on claude.ai itself, under its own sign-in, the same
way Anthropic's own extension does. It is a two-way channel all the same:
anyone signed in to that account can then drive this computer.

**Device** (the button beside it) goes further. It runs Claude Code's own
`claude rc`, so you can start new sessions in this folder from claude.ai or the
Claude app. It is off until you press it. After that it comes back when you
open the same folder again, until you switch it off.

## Source and licence

The source is on [GitHub](https://github.com/m00nreport/chatty),
so everything above can be checked. That is also the place for a bug or an idea.
What the stores give you is that source and nothing else: GitHub builds every
version from it again and compares the two, file by file.
[SECURITY.md](https://github.com/m00nreport/chatty/blob/main/SECURITY.md) says how
to do the same yourself, and how to report a problem.

Chatty's own code is under the MIT licence. It does not cover the Claude Agent
SDK, which comes under
[Anthropic's terms](https://code.claude.com/docs/en/legal-and-compliance), or
the other packages built in, which are listed with their licences in
`THIRD-PARTY-NOTICES.txt`.

Not affiliated with, endorsed by or sponsored by Anthropic. Claude and Claude
Code are Anthropic's.
