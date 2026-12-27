"""28 Dec: the model list every check uses. Run: python -m pytest workers/phone-usb/test_model_reading.py (or python it)."""
import importlib.util
import pathlib

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)


def test_pin_confirmed_pairs():
    assert pa.pin_confirmed("Lenovo Xiaoxin 100P โปรเจคเตอร์ 570 CVIA (1300 ANSI) Wifi6 1080P", "Lenovo Xiaoxin 100P โปรเจคเตอร์") == "right"
    assert pa.pin_confirmed("แปรงสีฟันไฟฟ้า usmile P10 Electric กันน้ำ IPX7", "[✨แบตอึดสุด 365 วัน] usmile Y1S แปรงสีฟันไฟฟ้า") == "wrong"


def test_models_of():
    assert pa._models_of("Lenovo Xiaoxin 100P 570 CVIA 1300 ANSI Wifi6 1080P 4K 2+32GB") == ["100P"]
    assert pa._models_of("usmile P10 IPX7 BT5.3 PD3.0 QC3.0") == ["P10"]


if __name__ == "__main__":
    test_pin_confirmed_pairs(); test_models_of(); print("ok")
