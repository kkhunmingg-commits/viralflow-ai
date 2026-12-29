"""29 Dec 21:50: the Shopee post is marked on the web just before Post is tapped; no mark, no tap.
Run: python workers/phone-usb/test_tap_mark.py"""
import importlib.util
import os
import pathlib

src_path = pathlib.Path(__file__).with_name("phone_agent.py")
spec = importlib.util.spec_from_file_location("pa", src_path)
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
pa.log = lambda *a, **k: None
backed = []
pa.back_out = lambda d: backed.append(1)


def run(answer):
    calls = []

    def web(action, body=None):
        calls.append((action, body))
        if isinstance(answer, Exception):
            raise answer
        return answer
    pa.web_call = web
    try:
        pa.mark_tapping(None)
        return calls, None
    except SystemExit as e:
        return calls, str(e)


def test_marked_then_goes_on():
    os.environ["VF_JOB_ID"] = "job-1"
    backed.clear()
    calls, stop = run({"ok": True})
    assert calls == [("phone-tapping", {"jobId": "job-1"})] and stop is None and not backed


def test_no_mark_no_tap():
    os.environ["VF_JOB_ID"] = "job-1"
    for answer in ({"ok": False}, {}, RuntimeError("no answer")):
        backed.clear()
        _, stop = run(answer)
        assert stop and stop.startswith(pa.TAP_MARK_FAILED_NOTE) and backed == [1], (answer, stop)


def test_manual_run_needs_no_mark():
    os.environ.pop("VF_JOB_ID", None)
    calls, stop = run(RuntimeError("x"))
    assert calls == [] and stop is None


def test_mark_comes_right_before_the_tap():
    body = src_path.read_text(encoding="utf-8")
    at = body.index("held_before_post(d)\n    human_pause()\n    mark_tapping(d)")
    assert at < body.index('print("POST_TAPPED: shopee"', at) < body.index("post.click()", at) == body.index("post.click()", body.index('print("POST_TAPPED: shopee"'))
    assert '**({"marks": True} if status == "RUNNING" else {})' in body
    # The same words as the web's TAP_MARK_FAILED_NOTE.
    ts = (src_path.parents[2] / "src/features/phone-usb/contracts.ts").read_text(encoding="utf-8")
    assert f'TAP_MARK_FAILED_NOTE = "{pa.TAP_MARK_FAILED_NOTE}"' in ts


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
    print("tap mark ok")
