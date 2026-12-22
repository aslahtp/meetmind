# Contributing to MeetMind

Thanks for helping improve MeetMind. Bug reports, feature ideas, documentation fixes and pull requests are all welcome.

## Reporting bugs and requesting features

- Search [existing issues](https://github.com/aslahtp/meetmind/issues) first.
- Use the **Bug report** or **Feature request** template when opening a new issue.
- For bugs, include your MeetMind version (Settings → System), your operating system and version, the speech-to-text engine you use, and relevant lines from the in-app **Logs** page. Remove API keys and meeting content before posting.
- Report security vulnerabilities privately; see [SECURITY.md](SECURITY.md).

## Development setup

MeetMind is an Electron app for Windows, macOS and Linux. You need Windows 10/11, macOS 14.2+ or an x64 Linux desktop, Node.js 22.12+ and [pnpm](https://pnpm.io/) (never npm or npx). Meeting detection and the FFmpeg recording fallback are Windows and Linux only. Run `pnpm run fetch-ffmpeg` once to get the pinned FFmpeg build (on a Mac, `pnpm run fetch-ffmpeg -- --arch arm64` or `x64` for just yours, or install it with Homebrew).

```bash
git clone https://github.com/aslahtp/meetmind.git
cd meetmind
pnpm install
pnpm run dev
```

[AGENTS.md](AGENTS.md) describes the architecture (main process, renderer, processing pipeline, persistence, extension bridge) and every available command.

## Making changes

- Run `pnpm run lint`, `pnpm run typecheck` and `pnpm run test` before opening a PR. The tests cover pure logic only, so also verify a change by running the app with `pnpm run dev` and exercising the affected flow. On Linux, `pnpm run test:e2e` also records and writes up a meeting in the built app (see [AGENTS.md](AGENTS.md#commands)).
- The codebase is strict TypeScript and `any` is a lint error: use real types, or `unknown` and narrow it.
- Before changing any UI, read [DESIGN.md](DESIGN.md); it defines MeetMind's visual language and component patterns.
- For any change beyond a typo or formatting fix, bump `version` in `package.json` using semantic versioning and add an entry to [CHANGELOG.md](CHANGELOG.md) in the same pull request. The rules are in [AGENTS.md](AGENTS.md#versioning-and-changelog).
- Do not commit FFmpeg binaries, `package-lock.json`, `.env` files or API keys.

## Pull requests

1. Fork the repository and create a branch from `main`.
2. Keep each pull request focused on one change.
3. Describe what changed, why, and how you tested it; include screenshots for UI changes.
4. Make sure `pnpm run build:dir` (Windows), `pnpm run build:mac:dir` (macOS) or `pnpm run build:linux:dir` (Linux) still succeeds if you touched packaging or the main process.
5. CI must pass: lint, type check, tests, build, the Windows, macOS and Linux builds with their smoke tests and the Linux end-to-end test (skipped for docs-only PRs), secret scan, dependency audit, CodeQL, and the version/changelog check. For comment- or formatting-only changes, a maintainer can add the `skip-version-check` label.
6. If this is your first PR, a maintainer approves the CI run before it starts. Changes to `.github/`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `electron-builder.yml` or `scripts/` need maintainer review (see `.github/CODEOWNERS`). Pin any new GitHub Action to a full commit SHA, and add dependencies with `pnpm add`, which refuses versions less than a day old; see [AGENTS.md](AGENTS.md#cicd).

By contributing, you agree that your contributions are licensed under the [GNU General Public License v3.0](LICENSE) and that you will follow the [Code of Conduct](CODE_OF_CONDUCT.md).
