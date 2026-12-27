"""PowerShell entry-point contracts exercised only against synthetic fixtures."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

import pytest

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]
PWSH = shutil.which("pwsh")


def _run_script(
    script: Path,
    *arguments: str,
    cwd: Path | None = None,
) -> subprocess.CompletedProcess[str]:
    if PWSH is None:
        pytest.skip("pwsh is required")
    return subprocess.run(
        [PWSH, "-NoProfile", "-File", str(script), *arguments],
        cwd=cwd or script.parent.parent,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=20,
    )


def _initializer_fixture(tmp_path: Path) -> tuple[Path, Path]:
    root = tmp_path / "public-repository"
    scripts = root / "scripts"
    scripts.mkdir(parents=True)
    script = scripts / "Initialize-PrivateOverlay.ps1"
    shutil.copy2(REPOSITORY_ROOT / "scripts" / script.name, script)
    (root / "resume_materials.example.md").write_text("# Public placeholder\n", encoding="utf-8")
    (root / "job_search_preferences.example.md").write_text(
        "# Discovery placeholder\n", encoding="utf-8"
    )
    return root, script


def test_private_overlay_initializer_is_safe_and_idempotent(tmp_path: Path) -> None:
    root, script = _initializer_fixture(tmp_path)
    private_root = root / "private"
    private_root.mkdir()
    unrelated = private_root / "keep-me.txt"
    unrelated.write_text("synthetic marker", encoding="utf-8")

    first = _run_script(script, cwd=root)
    assert first.returncode == 0, first.stdout + first.stderr
    materials = private_root / "resume_materials_net.md"
    finance_materials = private_root / "求职资料库_央企科技_金融科技版.md"
    preferences = private_root / "job_search_preferences.md"
    assert materials.read_text(encoding="utf-8") == "# Public placeholder\n"
    assert finance_materials.read_text(encoding="utf-8") == "# Public placeholder\n"
    assert preferences.read_text(encoding="utf-8") == "# Discovery placeholder\n"
    assert unrelated.read_text(encoding="utf-8") == "synthetic marker"

    materials.write_text("synthetic existing materials", encoding="utf-8")
    finance_materials.write_text("synthetic existing finance materials", encoding="utf-8")
    preferences.write_text("synthetic existing preferences", encoding="utf-8")
    (root / "resume_materials.example.md").write_text("changed template", encoding="utf-8")
    (root / "job_search_preferences.example.md").write_text(
        "changed preference template", encoding="utf-8"
    )
    second = _run_script(script, cwd=root)
    assert second.returncode == 0, second.stdout + second.stderr
    assert materials.read_text(encoding="utf-8") == "synthetic existing materials"
    assert preferences.read_text(encoding="utf-8") == "synthetic existing preferences"
    assert finance_materials.read_text(encoding="utf-8") == "synthetic existing finance materials"
    assert second.stdout.count("was not read or changed") == 3
    assert unrelated.read_text(encoding="utf-8") == "synthetic marker"


@pytest.mark.parametrize(
    "existing_name", ["resume_materials_net.md", "求职资料库_央企科技_金融科技版.md", "job_search_preferences.md"]
)
def test_private_overlay_initializer_creates_only_the_missing_file(
    tmp_path: Path, existing_name: str
) -> None:
    root, script = _initializer_fixture(tmp_path)
    private_root = root / "private"
    private_root.mkdir()
    existing = private_root / existing_name
    existing.write_text("synthetic existing content", encoding="utf-8")

    result = _run_script(script, cwd=root)

    assert result.returncode == 0, result.stdout + result.stderr
    assert existing.read_text(encoding="utf-8") == "synthetic existing content"
    expected = {
        "resume_materials_net.md": "# Public placeholder\n",
        "求职资料库_央企科技_金融科技版.md": "# Public placeholder\n",
        "job_search_preferences.md": "# Discovery placeholder\n",
    }
    for name, placeholder in expected.items():
        if name != existing_name:
            assert (private_root / name).read_text(encoding="utf-8") == placeholder


@pytest.mark.parametrize("conflict", ["private", "materials", "preferences"])
def test_private_overlay_initializer_rejects_conflicting_paths(
    tmp_path: Path, conflict: str
) -> None:
    root, script = _initializer_fixture(tmp_path)
    if conflict == "private":
        (root / "private").write_text("synthetic conflict", encoding="utf-8")
    elif conflict == "materials":
        (root / "private" / "resume_materials_net.md").mkdir(parents=True)
    else:
        (root / "private" / "job_search_preferences.md").mkdir(parents=True)

    result = _run_script(script, cwd=root)
    assert result.returncode != 0


def test_private_workspace_checks_each_material_version(tmp_path: Path) -> None:
    root = tmp_path / "public-repository"
    scripts = root / "scripts"
    scripts.mkdir(parents=True)
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    (root / ".gitignore").write_text("/private/\n", encoding="utf-8")
    shutil.copy2(REPOSITORY_ROOT / "AGENTS.md", root / "AGENTS.md")
    script = scripts / "Test-PrivateWorkspace.ps1"
    shutil.copy2(REPOSITORY_ROOT / "scripts" / script.name, script)

    private = root / "private"
    private.mkdir()
    (private / "resume.txt").write_text("synthetic attachment", encoding="utf-8")
    (private / "job_search_preferences.md").write_text(
        "## 岗位范围\n## 优先方向\n## JD 判断偏好\n", encoding="utf-8"
    )
    contents = (
        "## 附件与外链资料\n- 简历附件：resume.txt\n"
        "## 基本信息\n## 投递默认值与授权\n"
        "### 经历与成果的填写顺序\n### 声明与自愿披露授权\n"
    )
    (private / "resume_materials_net.md").write_text(contents, encoding="utf-8")
    finance = private / "求职资料库_央企科技_金融科技版.md"
    finance.write_text(contents, encoding="utf-8")

    result = _run_script(script, cwd=root)
    assert result.returncode == 0, result.stdout + result.stderr

    finance.write_text(contents.replace("resume.txt", "missing.txt"), encoding="utf-8")
    result = _run_script(script, cwd=root)
    assert result.returncode != 0
    assert f"FAIL: {finance.name}/attachment-exists" in result.stdout


def test_public_release_policy_self_test_is_index_independent() -> None:
    script = REPOSITORY_ROOT / "scripts" / "Test-PublicRelease.ps1"
    result = _run_script(script, "-PolicySelfTest")
    assert result.returncode == 0, result.stdout + result.stderr
    assert "RESULT: PASS" in result.stdout


def _release_tree(root: Path) -> Path:
    if not shutil.which("git"):
        pytest.skip("Git is required")
    subprocess.run(["git", "init", "-q"], cwd=root, check=True)
    for filename in (
        ".gitignore",
        "AGENTS.md",
        "resume_materials.example.md",
        "job_search_preferences.example.md",
        "app/browser-agent/windows/test/campus.mjs",
        "app/browser-agent/windows/test/archive.mjs",
        "scripts/Test-PublicRelease.ps1",
    ):
        target = root / filename
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(REPOSITORY_ROOT / filename, target)
        subprocess.run(["git", "add", "--", filename], cwd=root, check=True)
    return root / "scripts" / "Test-PublicRelease.ps1"


def test_release_ignores_and_rejects_forced_credential_files(tmp_path: Path) -> None:
    script = _release_tree(tmp_path)
    paths = [
        prefix + filename
        for prefix in ("", "app/deep/", "scripts/")
        for filename in (
            ".env", ".env.local", ".env.production", "models.bin", "a.pem", "b.key",
            "c.p12", "d.pfx", ".ENV.team", "nested/CLIENT.PeM", "nested/MODELS.BIN",
        )
    ]
    for relative in paths:
        file = tmp_path / relative
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text("no secret\n", encoding="utf-8")
    ignored = subprocess.run(
        ["git", "check-ignore", "--", *paths, "app/.env.example"],
        cwd=tmp_path, check=True, capture_output=True, text=True,
    )
    assert set(ignored.stdout.splitlines()) == set(paths)
    subprocess.run(["git", "add", "-f", "--", *paths], cwd=tmp_path, check=True)
    result = _run_script(script, "-Staged")
    assert result.returncode == 1
    assert "FAIL: staged-path-allowlist" in result.stdout
    for filename in paths:
        assert f"FAIL: public-path:{filename}\n" in result.stdout


def test_release_checks_secret_literals_in_the_selected_snapshot(tmp_path: Path) -> None:
    script = _release_tree(tmp_path)
    token = "".join(["N7j", "qR5", "xV8", "mK2", "uB4", "pS9", "zF3", "tC6"])
    cases = {
        "app/.env.example": "GPT_API_KEY=" + token,
        "app/config.ini": "api_key = '" + token + "'",
        "scripts/model.conf": "x-api-key: " + token,
        "app/client.mjs": "const opts = {apiKey: '" + token + "'};",
        "app/http.py": 'headers = {"Authorization": "Bearer ' + token + '"}',
        "scripts/credential.ps1": "$v = 'sk-" + "proj-" + token + "'",
    }
    clean = {
        "app/.env.example": "GPT_API_KEY=\nAPI_KEY=YOUR_API_KEY\n",
        "app/config.ini": "api_key = $env:OPENAI_API_KEY",
        "scripts/model.conf": "x-api-key: <key>",
        "app/client.mjs": "const apiKey = process.env.GPT_API_KEY;",
        "app/http.py": 'headers = {"Authorization": "Bearer synthetic-token"}',
        "scripts/credential.ps1": "$v = $env:API_KEY",
    }

    def write(contents: dict[str, str]) -> None:
        for filename, content in contents.items():
            (tmp_path / filename).write_text(content + "\n", encoding="utf-8")

    def check(staged: bool, sensitive: bool) -> None:
        result = _run_script(script, *(["-Staged"] if staged else []))
        assert token not in result.stdout + result.stderr
        # This small repository intentionally omits unrelated mandatory files.
        failures = {line for line in result.stdout.splitlines() if line.startswith("FAIL:")}
        expected = {"FAIL: required-public-files-present"}
        if sensitive:
            expected.update(f"FAIL: public-content:{name}" for name in cases)
        assert failures == expected
        assert "PASS: public-content:scripts/Test-PublicRelease.ps1" in result.stdout
        for name in cases:
            status = "FAIL" if sensitive else "PASS"
            assert f"{status}: public-content:{name}\n" in result.stdout

    write(cases)
    subprocess.run(["git", "add", "--", *cases], cwd=tmp_path, check=True)
    write(clean)
    check(staged=True, sensitive=True)
    check(staged=False, sensitive=False)
    subprocess.run(["git", "add", "--", *clean], cwd=tmp_path, check=True)
    write(cases)
    check(staged=True, sensitive=False)
    check(staged=False, sensitive=True)
