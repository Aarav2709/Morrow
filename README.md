<div align="center">

<img src="build/icon.png" alt="" width="96">

# Morrow

**A calm, local first workspace for notes, databases and ideas.**

Free and open source. Every page is a Markdown file in a folder you choose.<br>
No account, no cloud, no telemetry.

[**Download**](https://github.com/Aarav2709/Morrow/releases/latest) · [Features](#features) · [Plugins](PLUGINS.md) · [Contributing](CONTRIBUTING.md)

</div>

https://github.com/user-attachments/assets/6e0859f6-08d0-4084-bb30-48cd82ebc703

## Why Morrow

- **Yours.** Your notes are plain files. Open them in any app, sync them how you like, keep them forever.
- **Works with what you have.** Opens an Obsidian vault as it is, and imports Notion in one step.
- **Everything built in.** Databases, canvases, graph, sync, encryption and flashcards, with nothing to set up.
- **Safe.** Saved as you type, with a history of every page.
- **AI free unless you want it.** The assistant is off until you turn it on and add your own key.

## Features

|                   |                                                                                          |
| ----------------- | ---------------------------------------------------------------------------------------- |
| **Write**         | Headings, toggles, callouts, columns, tables, maths, code, diagrams, media and comments  |
| **Organise**      | Folders, tags, templates, daily notes, tasks, tabs and split panes                       |
| **Connect**       | `[[links]]`, backlinks, embedded pages and a graph                                       |
| **Databases**     | Table, board, calendar, timeline, list, gallery, charts, formulas, relations and rollups |
| **Draw**          | Canvases, mind maps and handwriting                                                      |
| **Remember**      | Flashcards with spaced repetition, and reminders                                         |
| **Sync**          | Straight between your computers, encrypted, or through any cloud folder                  |
| **Protect**       | Lock any page with a password, AES-256 on disk                                           |
| **Share**         | Export to PDF, Word, HTML and Markdown, or publish a website                             |
| **Make it yours** | Themes, custom CSS, plugins, and English, Spanish, Portuguese and Russian                |

<details>
<summary><b>More of what it does</b></summary>

- **Quick capture** from any app with Ctrl/Cmd + Alt + M, straight into today's note
- **Date mentions**: type `@today`, `@friday` or any day
- **Block links** with `[[Page#^id]]` and embeds with `![[Page]]`, the way Obsidian writes them
- **Obsidian Bases**: `.base` files and `base` code blocks are live tables, cards, lists and boards, with filters,
  formulas and values you change right there
- **Search** with `"exact phrases"`, `-word` and `#tag`
- **PDFs** with highlights, sticky notes and drawing
- **Open any `.md` file** with Morrow from its folder, without making a vault
- **An optional assistant** with Claude, ChatGPT, Gemini, OpenRouter, Groq, Ollama or LM Studio. Every
  change is shown for approval, and locked pages are never sent
- **An MCP server**, so other AI apps can work with your pages when you turn it on
- **Keyboard first**: press Ctrl/Cmd + / to see every shortcut

</details>

## Download

Version **2.6.0**, on the [release page](https://github.com/Aarav2709/Morrow/releases/latest):

| Your computer or phone                | File ending in      |
| ------------------------------------- | ------------------- |
| Mac with Apple silicon (M1 and later) | `_aarch64.dmg`      |
| Mac with an Intel processor           | `_x64.dmg`          |
| Windows                               | `_x64-setup.exe`    |
| Windows on ARM                        | `_arm64-setup.exe`  |
| Linux                                 | `.AppImage`, `.deb` |
| Android                               | `_android.apk`      |

The Android app is newer than the others and is not on Google Play, so Android asks once before installing it.

For updates on Android, add Morrow to [Obtainium](https://github.com/ImranR98/Obtainium), which installs apps
straight from their releases and tells you about new ones. Tap the badge on your phone, or paste
`https://github.com/Aarav2709/Morrow` into its **Add App** page.

[<img src="https://raw.githubusercontent.com/ImranR98/Obtainium/main/assets/graphics/badge_obtainium.png" alt="Get it on Obtainium" height="48">](https://apps.obtainium.imranr.dev/redirect?r=obtainium://add/https://github.com/Aarav2709/Morrow)

## Moving in

- **From Obsidian**: choose **Open a folder** and pick your vault. Nothing in `.obsidian` is touched, and files
  you don't edit are never rewritten.
- **From Notion**: export as **Markdown & CSV** with subpages, then choose **Import** and pick the zip. Pages
  keep their nesting, and databases stay databases.

<details>
<summary><b>Where your data lives</b></summary>

One Markdown file per page, with subpages in a folder named after it, canvases as `.canvas` files, bases as
`.base` files, and pictures and files in `attachments/`. Database values are readable frontmatter. A small
`.morrow` folder in the vault keeps the page order, favourites and history; deleting it never touches a page.

Settings and automatic backups are kept in `%APPDATA%\Morrow` on Windows, `~/Library/Application Support/Morrow`
on macOS and `~/.config/Morrow` on Linux. API keys are encrypted by your system's keychain.

</details>

## Contributing

Bug reports, ideas and code are all welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md), and
[ARCHITECTURE.md](ARCHITECTURE.md) is a map of the code. Morrow is built with [Tauri](https://tauri.app), React
and Rust.

## How Morrow was made

Morrow is built with the **help** of AI coding tools. I laid the foundation, and most of the frontend is usually written by me. However, AI helped research features, wrote most of the backend, built larger features and handled most debugging. I
decide what goes into Morrow and test every change myself.

Big thanks to all the contributors, and reporters, your insights made this app how it is today.

> Also, a SUPER DUPER big thanks to Gleyce Cruz, for testing my app, the insane amount of bugs reported single handedly by her, and also for the fabulous suggestions and insights.

## Licence

Morrow is licensed under the [Apache License 2.0](LICENSE). The licences of the
open source packages it bundles are written to `THIRD_PARTY_LICENSES.txt` in
every build. The Linux AppImage includes software based in part on the work of
the FreeType Team; its notice is bundled at
`/usr/share/doc/libfreetype6/copyright`.
