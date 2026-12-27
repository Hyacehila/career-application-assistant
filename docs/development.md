# Development

English | [简体中文](development.zh-CN.md)

## Build and test CareerDesk

Run commands from the repository root on Windows x64. The build uses PowerShell 7.2+, .NET Framework 4.8, the Windows 10 or 11 SDK with UnionMetadata, Node.js 24 x64 and pnpm 10. The first build retrieves the WebView2 SDK and third-party notices.

```powershell
pnpm --dir app/browser-agent install --frozen-lockfile
pnpm --dir app/browser-agent test:completion
pnpm --dir app/browser-agent build
```

The build checks the package contents and prints the ZIP path. Each build creates a directory under `.local/desktop-build/`. Keep the release and any rollback package you need before discarding intermediate builds.

The completion, profile and archive tests run without a browser or a model account. [Desktop development notes](../app/browser-agent/README.md) cover isolated Chrome tests, failure recovery and package checks. Commands named `test:live*` use a configured service and can incur charges.

## Verify the public repository

Python 3.12+ and uv are used for the documentation and PowerShell contract tests. The fixtures use synthetic profiles.

```powershell
uv sync --locked --extra dev
uv run --locked --extra dev python -m pytest app/tests -q
pwsh -NoProfile -File .\scripts\Test-PublicRelease.ps1 -PolicySelfTest
```

Windows CI checks the public tree, runs both test suites and builds the Windows package. Before publishing, inspect all changes and follow the [staged release procedure](security-and-privacy.md#public-release-checks). Stop on a failed check.
