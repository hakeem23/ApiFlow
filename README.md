# ApiFlow

A desktop REST client for Windows, macOS and Linux, with a visual builder for chaining API calls.

- **Requests**: collections, folders, environments, variables, auth, and JSON, form, GraphQL and file bodies.
- **Postman import**: collections (v2.0 and v2.1) and environments. Scripts are not run; the import tells you how many were skipped.
- **Flows**: drag requests onto a canvas and connect their **Success** and **Failure** outputs. Save values such as a token from one response and use them in the next request.

## Install

Download the installer for your system from the [latest release](https://github.com/hakeem23/ApiFlow/releases/latest). The first launch shows a security warning; see [Windows, macOS and Linux](#windows-macos-and-linux).

## Run it from source

```sh
npm install
npm run dev
```

## Try the example

Start the demo API with `npm run demo-api`, then choose **Load the car API example** on the welcome screen and press **Run flow**. The first login fails, so the flow creates the user, logs in again, then lists and adds cars.

For a longer tour, choose **Add the full example flow** in the Flows list. It uses every block type: it signs up a new user, adds a car, changes its price, checks the change, deletes the car and confirms it is gone.

## Flow blocks

| Block | What it does |
| --- | --- |
| Request | Calls an API, then applies its success rules. A broken rule, a network error or a missing saved value takes the Failure output. |
| Condition | Compares two values and continues from True or False. |
| Set variables | Sets values for later blocks. |
| Delay | Waits. |
| Stop | Ends the flow as a success or a failure. |

If an output has nothing connected, the flow ends there. Blocks can loop back; each request block has a limit on how often it runs.

### Success rules

By default a request succeeds on any 2xx status. Each request block can change the accepted status (`any` ignores it) and add rules on:

- **Body value**: a JSON path such as `data.status`, `items[0].id` or `items.length`
- **Body text**, **Header**, **Status code** or **Response time**
- **Any value**: any text with `{{variables}}` in it

Rules can compare, search, match a regular expression, or test whether something exists or is empty. Require all of them or any of them. After a run you can click a value in the response to turn it into a rule.

Variables are written `{{name}}`. Flow values win over the environment, which wins over the collection. Built-in values: `{{$guid}}`, `{{$timestamp}}`, `{{$isoTimestamp}}`, `{{$randomInt}}`, `{{$randomEmail}}`, and in flows `{{$response.status}}`, `{{$response.body.path}}` and `{{$response.headers.name}}`.

## See and edit variables

Variables are highlighted wherever you can type them: blue when they have a value, amber when they do not. Hover over one, or select it, to see its value, where it is saved and what it resolves to, and to change it there. A missing variable can be added from the same box.

## Right-click menus

Right-click almost anything: items in the sidebar, tabs, blocks, connections, the empty canvas, run steps, response values and text fields. Common actions also have keys, which act on the focused sidebar item or the selected blocks: `F2` rename, `Ctrl/Cmd` + `C` `X` `V` `D` to copy, cut, paste and duplicate, `Alt` + `↑` `↓` to reorder the sidebar, and `Delete`.

## Build and test

| Command | Purpose |
| --- | --- |
| `npm test` | Core, flow engine and HTTP tests |
| `npm run build` then `npm run test:e2e` | Drives the real app |
| `npm run dist` | Installer for the system you are on, written to `dist/` |

To test the packaged app in `dist` instead of the build in `out`, set `APIFLOW_PACKAGED=1` before `npm run test:e2e`.

### Windows, macOS and Linux

Build each platform's installer on that platform. `.github/workflows/build.yml` does all three on GitHub, tests each packaged app, and attaches the installers to the run.

- **Windows**: not code-signed, so SmartScreen warns. Choose **More info**, then **Run anyway**.
- **macOS**: separate `arm64` (Apple Silicon) and `x64` (Intel) downloads. They are not notarized, so macOS blocks the first launch. Open **System Settings > Privacy & Security** and choose **Open Anyway**.
- **Linux**: use the `.deb` on Ubuntu and Debian. The AppImage needs FUSE 2, and Ubuntu 24.04 and later can block its sandbox. Building a `.deb` outside a clone from GitHub needs a `homepage` in `package.json`.

Your work is stored in `workspace.json` in the app's data folder. It is plain text, including any tokens and passwords you enter.

## Release a new version

Set the version with `npm version 0.2.0` (this also commits and tags it), then run `git push --follow-tags`. Once every platform passes, GitHub publishes the installers with the notes in `.github/release-notes.md`.

## License

[MIT](LICENSE)
