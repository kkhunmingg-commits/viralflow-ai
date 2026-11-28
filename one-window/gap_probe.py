# Logs gaps > 80 ms in the engine MJPEG stream (test helper, 2026-11-28 stutter work). usage: python gap_probe.py SECONDS
import socket, sys, time
dur = float(sys.argv[1]) if len(sys.argv) > 1 else 120
s = socket.create_connection(("127.0.0.1", 8776), timeout=3); s.sendall(b"GET /stream.mjpg HTTP/1.0\r\nHost: 127.0.0.1\r\n\r\n")
buf = b""; last = None; t_end = time.time() + dur; n = 0
while time.time() < t_end:
    d = s.recv(262144)
    if not d: break
    buf += d
    while True:
        a = buf.find(b"\xff\xd8"); b = buf.find(b"\xff\xd9", a + 2) if a >= 0 else -1
        if a < 0 or b < 0: break
        now = time.time(); n += 1
        if last and now - last > 0.08: print(time.strftime("%H:%M:%S", time.localtime(now)) + ".%03d gap %d ms" % (int(now * 1000) % 1000, (now - last) * 1000), flush=True)
        last = now; buf = buf[b + 2:]
print("frames", n, flush=True)
