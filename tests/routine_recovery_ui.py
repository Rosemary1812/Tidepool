"""Run the routine switch and reconnect controls against a real, temporarily stopped daemon."""
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import subprocess
import tempfile

from agent_workspace import DAEMON, ROOT, connect_assistant, until
from local_setup import custom, running


STEPS = """
await app.waitFor("id:avatar");
await app.press("id:avatar");
await app.waitFor("暂停 每周提醒");
await app.press("暂停 每周提醒");
await app.waitFor("id:reconnect", { timeout: 15000 });
await app.press("启用 每周提醒");
await app.waitUntil(() => app.texts().some(text => text.includes("未能更改例行任务")));
await app.press("id:reconnect");
await app.waitUntil(() => !app.shows("id:reconnect"), { timeout: 15000 });
await app.press("启用 每周提醒");
await app.waitFor("暂停 每周提醒");
"""


def test():
    cli = os.environ.get("NSH_BIN", str(ROOT / "toolchain/nsh/target/debug/nsh"))
    with tempfile.TemporaryDirectory() as folder, running(Path(folder)) as rpc:
        connect_assistant(rpc, custom(rpc("snapshot")["settings"]), "例行验收")
        plan = rpc("routine_create", title="每周提醒", prompt="检查日程", frequency="weekly",
                   weekdays=[1], time="08:35", timezone="Asia/Shanghai")
        env = {**os.environ, "PERSONAL_HOME": folder, "PERSONAL_DAEMON": str(DAEMON)}
        with ThreadPoolExecutor(max_workers=1) as pool:
            ui = pool.submit(subprocess.run, [cli, "test", "app/App.tsx", "--target", "macos"],
                             input=STEPS, text=True, cwd=ROOT, env=env, check=True, timeout=120)
            try:
                until(lambda: not rpc("routine_list")[0]["enabled"], "native switch to pause", 90)
                rpc("daemon_exit")
                ui.result()
                restored, = rpc("routine_list")
                assert restored["id"] == plan["id"] and restored["enabled"]
            finally:
                subprocess.run([str(DAEMON), "rpc", "daemon_exit", "{}"], env=env,
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    print("PASS native reconnect restarts the daemon and the routine switch can retry")


if __name__ == "__main__":
    test()
