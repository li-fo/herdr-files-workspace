"""Exercise both installer layout migrations using the same expected JSON."""
import copy
import json
import os
import runpy
import subprocess
import sys
import tempfile
from pathlib import Path

tests = Path(__file__).resolve().parent
case = json.loads((tests / "layout-migration.json").read_text(encoding="utf-8-sig"))
migrate = runpy.run_path(str(tests / "macos/install-herdr-workspace-macos.py"))["migrate_layout"]
layout = copy.deepcopy(case["existing"])
for attempt in range(2):
    migrate(layout, copy.deepcopy(case["base"]), "0.1.20")
    assert layout == case["expected"], layout
print("PASS macOS layout migration and reinstall", flush=True)

if sys.platform == "win32":
    with tempfile.TemporaryDirectory() as temporary:
        app = Path(temporary)
        layouts = app / "layouts"
        layouts.mkdir()
        (app / "keys.json").write_text("{}")
        base = layouts / "main.json"
        base.write_text(json.dumps(case["base"]))
        custom = layouts / "files-workspace.json"
        custom.write_text(json.dumps(case["existing"]))
        for attempt in range(2):
            subprocess.run(["pwsh", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command",
                            "function herdr-app { $global:LASTEXITCODE=0; if ($args[0] -eq '--version') { 'herdr-app 0.1.20' } }; "
                            "& ./install-windows.ps1 -NoActivate -AppHome $env:HERDR_LAYOUT_TEST_DIR"],
                           cwd=tests.parent, env=dict(os.environ, HERDR_LAYOUT_TEST_DIR=temporary), check=True)
            assert json.loads(custom.read_text()) == case["expected"]
            assert json.loads(base.read_text()) == case["base"]
    print("PASS Windows layout migration and reinstall")


