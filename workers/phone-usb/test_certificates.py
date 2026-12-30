"""30 Dec: an expired certificate in Windows' store must not hide the valid one a site sends, and a site whose own
certificate ran out, or carries another name, is still refused. Run: python workers/phone-usb/test_certificates.py"""
import importlib.util
import pathlib
import socket
import ssl
import subprocess
import tempfile
import threading

spec = importlib.util.spec_from_file_location("pa", pathlib.Path(__file__).with_name("phone_agent.py"))
pa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pa)
tmp = pathlib.Path(tempfile.mkdtemp())


def sh(*args): subprocess.run(["openssl", *args], cwd=tmp, check=True, capture_output=True)


def key(name): sh("req", "-new", "-newkey", "rsa:2048", "-nodes", "-keyout", f"{name}.key", "-out", f"{name}.csr", "-subj", f"/CN={name}")


def sign(name, ca, out, start, end, ext):
    (tmp / "ext").write_text(ext); (tmp / "index").write_text("")
    (tmp / "ca.cnf").write_text("[ca]\ndefault_ca=c\n[c]\ndatabase=index\nnew_certs_dir=.\nrand_serial=yes\ndefault_md=sha256\npolicy=p\nunique_subject=no\n[p]\ncommonName=supplied\n")
    who = ["-selfsign", "-keyfile", f"{name}.key"] if ca is None else ["-cert", f"{ca}.crt", "-keyfile", f"{ca}.key"]
    sh("ca", "-batch", "-config", "ca.cnf", "-in", f"{name}.csr", "-out", out, "-notext", "-startdate", start, "-enddate", end, "-extfile", "ext", *who)


CA = "basicConstraints=critical,CA:TRUE\nkeyUsage=keyCertSign\n"
OLD, NEW, PAST, LATER = "20200101000000Z", "20260101000000Z", "20250915000000Z", "20400101000000Z"
for n in ("X1", "X2", "site"):
    key(n)
sign("X1", None, "X1.crt", OLD, LATER, CA)
sign("X2", "X1", "X2-old.crt", OLD, PAST, CA)      # what Windows still held
sign("X2", "X1", "X2.crt", NEW, LATER, CA)         # what the site sends
sign("site", "X2", "site.crt", NEW, LATER, "subjectAltName=DNS:site.test\n")
sign("site", "X2", "site-old.crt", OLD, PAST, "subjectAltName=DNS:site.test\n")
der = lambda f: ssl.PEM_cert_to_DER_cert((tmp / f).read_text())


def visit(certs, leaf="site.crt", name="site.test"):
    (tmp / "chain.pem").write_text((tmp / leaf).read_text() + (tmp / "X2.crt").read_text())
    server = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); server.load_cert_chain(tmp / "chain.pem", tmp / "site.key")
    a, b = socket.socketpair()

    def serve():
        try: server.wrap_socket(a, server_side=True).close()
        except OSError: pass
    t = threading.Thread(target=serve); t.start()
    client = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    for c in certs:
        client.load_verify_locations(cadata=c)
    try:
        client.wrap_socket(b, server_hostname=name).close(); return "ok"
    except ssl.SSLCertVerificationError as e:
        return e.verify_message
    finally:
        b.close(); t.join(5); a.close()


WEB = "1.3.6.1.5.5.7.3.1"
store = [(der("X2-old.crt"), "x509_asn", True), (der("X1.crt"), "x509_asn", {WEB})]
assert visit([c[0] for c in store]) == "certificate has expired"   # the fault of 28-30 Dec
good = pa.store_certs(store)
assert good == [der("X1.crt")]
assert visit(good) == "ok"
assert visit(good, leaf="site-old.crt") == "certificate has expired"
assert "mismatch" in visit(good, name="other.test").lower()
assert "issuer" in visit([]) or "self" in visit([])
# Not for websites, not a certificate, or damaged: left out.
assert pa.store_certs([(der("X1.crt"), "x509_asn", {"1.2.3"}), (der("X1.crt"), "pkcs_7_asn", True), (b"junk", "x509_asn", True)]) == []
print("ok")
