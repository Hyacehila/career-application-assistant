# Third-party software notices

The [desktop package manifest](app/browser-agent/package.json) lists runtime and build dependencies. Exact versions are recorded in the [pnpm lockfile](app/browser-agent/pnpm-lock.yaml). Python dependencies for repository checks are recorded in [uv.lock](uv.lock).

| Component | Purpose | Notices in the Windows package |
| --- | --- | --- |
| Node.js | Local runtime for the filling engine | `resources/agent/runtime/LICENSE.txt` |
| Microsoft Edge WebView2 SDK | Windows host bindings and loader | `WebView2-LICENSE.txt`, `WebView2-NOTICE.txt` |
| Browser Use Pi | Form exploration and constrained tool calls | `resources/agent/node_modules/@browser_use/pi/LICENSE` |
| unpdf, word-extractor and bundled dependencies | PDF and Word text extraction | `resources/agent/node_modules/@browser_use/pi/THIRD_PARTY.txt` |

The [bundling script](app/browser-agent/windows/stage-engines.mjs) collects notices for bundled components. Keep these files with the distributed application. Chrome and the WebView2 Evergreen Runtime are installed separately.
