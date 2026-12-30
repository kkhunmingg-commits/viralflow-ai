"""30 Dec (app 0.77): the computer's jobs and the phone app's jobs never run at once on one phone."""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import phone_agent as pa

calls, state = [], {"installed": True, "busy": 0}


def fake_adb(*args, check=False):
    calls.append(args)
    if "pm" in args:
        return "package:ai.viralflow.phone\n" if state["installed"] else ""
    if "dumpsys" in args:
        if state["busy"]:
            state["busy"] -= 1
            return "Wake Locks: size=1\n  PARTIAL_WAKE_LOCK 'vf:job' ACQ=-1s"
        return "Wake Locks: size=0"
    return ""


pa.adb, pa.time.sleep, pa.APP_WAIT_SECONDS = fake_adb, lambda s: None, 300
broadcasts = lambda: [a[a.index("seconds") + 1] for a in calls if "broadcast" in a]

# the app is idle: held for the job, released after it
assert pa.app_hold("X") and broadcasts() == ["1200"]
pa.app_release()
assert broadcasts() == ["1200", "0"]

# the app is running a job for a while: waited for, then held
calls.clear(); state["busy"] = 3
assert pa.app_hold("X"); pa.app_release()
assert broadcasts() == ["1200", "0"]

# the app stays busy past the limit: the hold is taken back and the job stays queued
calls.clear(); state["busy"] = 10 ** 6; pa.APP_WAIT_SECONDS = 0
assert not pa.app_hold("X") and broadcasts() == ["1200", "0"]
state["busy"] = 0

# no app (or an older one): nothing is sent, the computer goes on as before
calls.clear(); state["installed"] = False
assert pa.app_hold("X") and broadcasts() == []
pa.app_release()
assert broadcasts() == []

src = open(pa.__file__, encoding="utf8").read()
run = src[src.index("def _web_run("):src.index("\nCOMMANDS = {")]
assert run.index("app_hold(serial)") < run.index('report("RUNNING")') and "app_release()" in run
assert "finally:\n        app_release()" in src
print("app hold ok")
