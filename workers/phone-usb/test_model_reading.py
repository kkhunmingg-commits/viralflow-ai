"""28 Dec: the model list every check uses. Run: python -m pytest workers/phone-usb/test_model_reading.py (or python it)."""
import importlib.util
import pathlib

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)


def test_pin_confirmed_pairs():
    assert pa.pin_confirmed("Lenovo Xiaoxin 100P โปรเจคเตอร์ 570 CVIA (1300 ANSI) Wifi6 1080P", "Lenovo Xiaoxin 100P โปรเจคเตอร์") == "right"
    assert pa.pin_confirmed("แปรงสีฟันไฟฟ้า usmile P10 Electric กันน้ำ IPX7", "[✨แบตอึดสุด 365 วัน] usmile Y1S แปรงสีฟันไฟฟ้า") == "wrong"


def test_thai_amount_is_not_a_model():
    # 28 Dec (Llamito cacao 250 g): "250 กรัม" is an amount, like "250g".
    assert pa.model_codes("Llamito ผงคาเคาออร์แกนิค 250 กรัม") == set()
    assert pa.pin_confirmed("Llamito Organic Cacao Powder 250g ผงคาเคาออร์แกนิค", "Llamito ผงคาเคาออร์แกนิค 250 กรัม") == "right"


def test_models_of():
    assert pa._models_of("Lenovo Xiaoxin 100P 570 CVIA 1300 ANSI Wifi6 1080P 4K 2+32GB") == ["100P"]
    assert pa._models_of("usmile P10 IPX7 BT5.3 PD3.0 QC3.0") == ["P10"]


if __name__ == "__main__":
    test_pin_confirmed_pairs(); test_models_of(); test_thai_amount_is_not_a_model(); print("ok")


def _xml(*nodes):
    return "".join(f'<node class="{c}" package="{p}" text="{t}" focused="{"true" if f else "false"}" bounds="{b}">' for c, p, t, f, b in nodes)


TT = "com.ss.android.ugc.trill"
KEY = ("android.widget.FrameLayout", "com.google.android.inputmethod.latin", "", True, "[0,1500][108,1600]")


def test_typing_box():
    # 1f0cd8bf / dump 10202: a keyboard key is focused first; the caption box is TikTok's EditText.
    caption = ("android.widget.EditText", TT, "เพิ่มคำอธิบาย...", True, "[48,253][624,721]")
    assert pa.typing_box(_xml(KEY, caption), TT, None, True)["text"] == "เพิ่มคำอธิบาย..."
    # Not marked focused: the box just tapped, with the keyboard open, is taken; without the keyboard it is not.
    caption_nf = caption[:3] + (False,) + caption[4:]
    assert pa.typing_box(_xml(KEY, caption_nf), TT, (300, 400), True) is not None
    assert pa.typing_box(_xml(KEY, caption_nf), TT, (300, 400), False) is None
    assert pa.typing_box(_xml(KEY), TT, (300, 400), True) is None  # only the keyboard: nothing to type into
    shopee = "com.shopee.th"
    for box in [("android.widget.EditText", shopee, "เขียนแคปชั่น...", True, "[40,300][1040,600]"),
                ("android.widget.EditText", shopee, "ค้นหาสินค้า", True, "[144,303][1032,357]"),
                ("android.widget.EditText", TT, "ค้นหา", True, "[144,303][1032,357]")]:
        got = pa.typing_box(_xml(KEY, box), box[1], None, True)
        assert got is not None and not pa.chat_box(got)
    chat = ("android.widget.EditText", TT, "ส่งข้อความ...", True, "[40,2000][900,2100]")
    assert pa.chat_box(pa.typing_box(_xml(KEY, chat), TT, None, True))
    assert not pa.chat_box({"text": "ทักแชทมาได้เลย สินค้าดีมาก ราคาถูก ส่งไว ของแท้ 100%"})


if __name__ == "__main__":
    test_typing_box(); print("typing ok")
