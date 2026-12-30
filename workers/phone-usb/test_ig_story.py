"""30 Dec (Instagram practice 0.33): the link Story's tick, the way out, and a Reel that is posted whatever its Story does.
Run: python workers/phone-usb/test_ig_story.py"""
import importlib.util
import pathlib

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
SRC = pathlib.Path(__file__).with_name("phone_agent.py").read_text(encoding="utf-8")


def node(text="", desc="", cls="android.widget.Button", box=(0, 0, 10, 10)):
    l, t, r, b = box
    return f'<node text="{text}" content-desc="{desc}" resource-id="" class="{cls}" bounds="[{l},{t}][{r},{b}]" />'


def test_tick_from_one_read():
    xml = node("ยกเลิก", box=(20, 120, 200, 220)) + node(box=(950, 120, 1060, 230)) + node("แชร์", box=(900, 2000, 1060, 2100))
    assert pa.story_tick(xml, 1080, 2208) == (1005, 175)
    assert pa.story_tick(node("ยกเลิก", box=(20, 120, 200, 220)), 1080, 2208) is None


def test_story_note():
    assert "ลองใหม่ได้เฉพาะสตอรี่" in pa.story_note("x\nIGSTORY: failed ติ๊กยืนยันลิงก์ไม่ได้\n")
    assert pa.story_note("IGSTORY: posted") == " · สตอรี่ลิงก์: ลงแล้ว" and pa.story_note("nothing") == ""


def test_posted_whatever_the_story_does():
    assert 'elif r.returncode == 0 or (live and "JOB_END: posted" in r.stdout):' in SRC
    assert 'if live and "JOB_END: posted" in out:' in SRC  # a hang after the post: posted, never again
    run = SRC[SRC.index("def cmd_web_run("):]
    assert run.index('"JOB_END: posted" in r.stdout') < run.index('elif "POST_TAPPED" in r.stdout:')
    ig = SRC[SRC.index("def cmd_ig_post("):SRC.index("def ig_story_leave(")]
    assert ig.index('job_end("final button pressed")') < ig.index("share.click(); time.sleep(random.uniform(6, 9))")
    assert ig.index("record_post(\"instagram\"") < ig.index("ig_story_link(d, live=True)")
    only = ig[ig.index('if job_product().get("storyOnly"):'):ig.index("if not video.exists()")]
    assert "ig_story_link(d, live)" in only and "share" not in only and "record_post" not in only


def test_story_leave_ends_at_the_feed():
    leave = SRC[SRC.index("def ig_story_leave("):SRC.index("def story_tick(")]
    assert 'd.app_start("com.instagram.android", stop=True)' in leave and "ig_home(d)" in leave
    link = SRC[SRC.index("def ig_story_link("):SRC.index("def shorts_title(")]
    assert link.count("ig_story_leave(d)") >= 3  # dry run, posted, failed


def test_ai_label_before_the_final_tap():
    ig = SRC[SRC.index("def cmd_ig_post("):SRC.index("def ig_story_leave(")]
    assert ig.index("ig_ai_label(d)  #") < ig.index('print("POST_TAPPED: instagram"')


if __name__ == "__main__":
    for name, f in list(globals().items()):
        if name.startswith("test_"):
            f()
    print("ig story ok")
