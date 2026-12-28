# Career Application Assistant · CareerDesk

English | [简体中文](README.zh-CN.md)

CareerDesk prepares job applications on Windows. It manages two resume profiles, fills forms in Chrome and flags fields that need your attention. **Review each application and submit it yourself.**

## Use the desktop app

[Download CareerDesk v0.6.5 for Windows x64 (ZIP)](https://github.com/Hyacehila/career-application-assistant/releases/download/v0.6.5/CareerDesk-0.6.5-WebView2-win-x64.zip) · [Release notes](https://github.com/Hyacehila/career-application-assistant/releases/tag/v0.6.5)

1. Extract the complete Windows x64 package and open `CareerDesk.exe`. Install Chrome and the WebView2 Evergreen Runtime on your computer.
2. Configure your model service and check the profile and attachments. Importing a resume sends the selected document's text to that service and may incur charges.
3. Add an application URL and select a profile. Handle sign-in, verification and missing details when prompted.
4. Once you have submitted on the employer's site, you can archive the role and update its stage manually. Closing the app clears active sessions and keeps archived jobs on this computer.

See the [Windows guide in Chinese](app/browser-agent/windows/使用说明.md) or [build from source](docs/development.md).

## Use Codex for discovery and application drafts

Start Codex at the repository root. Follow [Getting started](docs/getting-started.md) to set up your profiles and preferences under `private/`. You manage these files separately from the desktop app's data.

- **Find jobs.** Provide company recruitment links and search criteria. Codex reads job descriptions on the specified sites and reports evidence, gaps and coverage.
- **Prepare a draft.** Open the application yourself and explicitly request help filling it. Codex uses one profile per application, follows the [repository rules](AGENTS.md) and gives you a redacted review summary.

## Documentation and privacy

[Documentation](docs/README.md) · [Application workflow](docs/application-workflow.md) · [Security and privacy](docs/security-and-privacy.md) · [Third-party components](THIRD_PARTY_NOTICES.md)

Git ignores `private/`. Protect it separately. Keep candidate materials, attachments, application data, model keys and recruitment screenshots out of the repository.

## Contributing

Start with [CONTRIBUTING.md](CONTRIBUTING.md) and review the [security policy](SECURITY.md). Final submission always requires human review and action.

## License

Released under the [MIT License](LICENSE). See the [changelog](CHANGELOG.md) for version history.
