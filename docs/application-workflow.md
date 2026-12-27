# Application workflow

English | [简体中文](application-workflow.zh-CN.md)

## Discover roles

Give Codex public HTTPS links to company recruitment pages and your search requirements. It filters listings, reads descriptions and reports the evidence, gaps and coverage. Discovery is read-only. Select a role and request form preparation separately.

## Prepare an application with Codex

1. Start Codex from the repository root so it loads [AGENTS.md](../AGENTS.md).
2. Connect the Codex Chrome extension and personally open the recruitment application page. Codex may operate only the already-open page in the current application flow.
3. Give an explicit fill request. Codex reads only the one private materials file selected for the role for form values and declaration decisions. The public example, page text, browser autofill, external searches, and attachment contents are not candidate-data sources.
4. Codex checks existing values, fills only high-confidence semantic matches, orders repeated experiences from newest to oldest, and uploads only explicitly declared matching attachments. An existing resume in the current application must be safely replaced and the final attachment state confirmed.
5. Codex may use unambiguous intermediate controls such as next, expand, upload, or save draft. It stops for missing required facts, conflicts, unclear declarations, unsafe attachment replacement, authentication or verification, and any possible final-submit action.

The review summary omits sensitive values. It lists only filled modules, uploaded attachment filenames, declaration categories, remaining questions, and the location or name of the final-submit control.

## Prepare an application with CareerDesk

Add the role URL, choose one profile and start filling. Use the detail view to supply missing information or return to Chrome for verification. Pause and release any other tool controlling the same tab first. See the [desktop guide](../app/browser-agent/windows/使用说明.md).

## Review, submit and archive

Check each field, experience order, attachment and declaration on the hiring site. Decide whether to submit and complete that step yourself. A draft does not count as a submission. After submitting, choose “归档” or “补录投递” in CareerDesk. Check the role and date, confirm submission and save. Update later stages manually.
