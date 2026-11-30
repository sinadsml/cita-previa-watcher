"""Runs the extension in Chromium against a local copy of the site.

Requests are redirected at DNS level. Playwright's route() can miss the first
request of a tab opened by an extension, which would reach the real site.
"""
import datetime
import ssl
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.x509.oid import NameOID
from playwright.sync_api import expect, sync_playwright

ROOT = Path(__file__).resolve().parent.parent
EXTENSION = ROOT / "extension"
OUTPUT = Path(__file__).resolve().parent / "output"
HOSTS = ("icp.administracionelectronica.gob.es", "pasarela.clave.gob.es")
BASE = f"https://{HOSTS[0]}"
NO_SLOTS = "<p>En este momento no hay citas disponibles.</p>"

PEOPLE = [
    {"id": "1", "name": "ANA EXAMPLE", "nie": "X0000000T", "nationality": "NIGER",
     "birthYear": "1990", "phone": "600000000", "email": "ana@example.com", "booked": False},
    {"id": "2", "name": "LUIS EXAMPLE", "nie": "Y0000000Z", "nationality": "CANADA",
     "birthYear": "", "phone": "", "email": "", "booked": False},
]


class Site:
    def __init__(self):
        self.procedures = []
        self.reset()

    def reset(self, outcome="none", captcha=False, banner=False):
        self.outcome, self.captcha, self.banner = outcome, captcha, banner
        self.visits = []
        self.query = ""

    def page(self, url):
        parsed = urlparse(url)
        path = parsed.path
        self.visits.append(path)
        go = lambda target: f"location.href='{target}'"
        if parsed.hostname == "pasarela.clave.gob.es":
            target = f"{BASE}/icpplustiem//acEntrada" if self.outcome != "cert" else url
            return f"<h1>Cl@ve</h1><button onclick=\"/* AFIRMA */ {go(target)}\">eIdentificador</button>"
        if path == "/icpplus/index.html":
            if self.outcome == "rejected":
                return "<title>Request Rejected</title>The requested URL was rejected."
            return ("<select id=form><option>Albacete<option>Madrid</select>"
                    f"<input type=button id=btnAceptar value=Aceptar onclick=\"{go('/icpplustiem/citar')}\">")
        if path.endswith("/citar"):
            options = "".join(f"<option>{p}</option>" for p in self.procedures)
            return (f"<select id='tramiteGrupo[0]'><option>Other</select><select id='tramiteGrupo[1]'>{options}</select>"
                    f"<input type=button id=btnAceptar value=Aceptar onclick=\"{go('/icpplustiem/acInfo')}\">")
        if path.endswith("/acInfo"):
            return (f"<div id=btnEntrar onclick=\"{go('/icpplustiem/acEntrada')}\">Sin Cl@ve</div>"
                    f"<div id=btnAccesoClave onclick=\"{go('https://pasarela.clave.gob.es/Proxy2/ServiceProvider')}\">Con Cl@ve</div>")
        if path.endswith("/acEntrada"):
            captcha = "<input id=captchaInput style='width:200px;height:30px'>" if self.captcha else ""
            banner = NO_SLOTS if self.banner else ""
            after = "acCitar" if self.outcome == "direct" else "acValidarEntrada"
            submit = f"location.href='/icpplustiem/{after}?'+new URLSearchParams({{nie:txtIdCitado.value,name:txtDesCitado.value,country:txtPaisNac.value}})"
            return (f"{banner}<input id=idPresentador value=HOLDER readonly disabled>"
                    "<input type=radio id=rdbTipoDocNie><input id=txtIdCitado><input id=txtDesCitado>"
                    "<select id=txtPaisNac><option>Seleccionar<option>NIGERIA<option>NIGER</select>"
                    f"{captcha}<input type=button id=btnEnviar value=Aceptar onclick=\"{submit}\">")
        if path.endswith("/acValidarEntrada"):
            self.query = parsed.query or self.query
            if self.outcome == "clave-none":
                return f"<h2>Información</h2>{NO_SLOTS}<input type=button id=btnSubmit value=Aceptar>"
            if self.outcome == "clave-found":
                return ("<input id=txtTelefonoCitado><input id=emailUNO><input id=emailDOS>"
                        f"<input type=button id=btnEnviar value=Siguiente onclick=\"{go('/icpplustiem/booking')}\">")
            target = "/icpplustiem/acEntrada" if self.outcome == "form" else "/icpplustiem/acCitar"
            return f"<input type=button id=btnEnviar value='Solicitar Cita' onclick=\"{go(target)}\">"
        if path.endswith("/acCitar"):
            if self.outcome in ("found", "direct"):
                return "<h1>Datos</h1><input id=txtTelefonoCitado><input id=emailUNO><input id=emailDOS>"
            return NO_SLOTS
        return "<h1>Unknown</h1>"


def start_server(site, folder):
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "localhost")])
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (x509.CertificateBuilder().subject_name(name).issuer_name(name).public_key(key.public_key())
            .serial_number(x509.random_serial_number()).not_valid_before(now - datetime.timedelta(days=1))
            .not_valid_after(now + datetime.timedelta(days=1)).sign(key, hashes.SHA256()))
    pem = Path(folder) / "server.pem"
    pem.write_bytes(
        key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
        + cert.public_bytes(serialization.Encoding.PEM))

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path == "/favicon.ico":
                self.send_response(204)
                self.end_headers()
                return
            body = f"<!doctype html><meta charset=utf-8><body>{site.page(f'https://{self.headers['Host']}{self.path}')}"
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body.encode())

        def log_message(self, *args):
            pass

    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    tls.load_cert_chain(pem)
    class Server(ThreadingHTTPServer):
        def __exit__(self, *args):
            self.shutdown()
            super().__exit__(*args)

    server = Server(("127.0.0.1", 0), Handler)
    server.socket = tls.wrap_socket(server.socket, server_side=True)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def launch(pw, profile, port):
    rules = ", ".join([*(f"MAP {host} 127.0.0.1:{port}" for host in HOSTS), "MAP * ~NOTFOUND", "EXCLUDE 127.0.0.1"])
    return pw.chromium.launch_persistent_context(
        profile, channel="chromium", headless=True, viewport={"width": 1200, "height": 900},
        args=[f"--disable-extensions-except={EXTENSION}", f"--load-extension={EXTENSION}",
              f"--host-resolver-rules={rules}", "--no-proxy-server", "--ignore-certificate-errors"])


def run():
    OUTPUT.mkdir(exist_ok=True)
    errors = []
    site = Site()
    with (tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder,
          start_server(site, folder) as server, sync_playwright() as pw):
        context = launch(pw, Path(folder) / "profile", server.server_address[1])
        worker = context.service_workers[0] if context.service_workers else context.wait_for_event("serviceworker")
        root = f"chrome-extension://{worker.url.split('/')[2]}"

        ui = context.new_page()
        ui.on("pageerror", lambda error: errors.append(str(error)))
        ui.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
        ui.goto(f"{root}/options.html")
        site.procedures = ui.evaluate("Object.values(Cita.PROCEDURES).map((p) => p.text)")

        state = lambda: ui.evaluate("chrome.storage.local.get(null)")
        save = lambda patch: ui.evaluate("(patch) => chrome.storage.local.set(patch)", patch)
        send = lambda message: ui.evaluate("(message) => chrome.runtime.sendMessage(message)", message)

        def check(**settings):
            send({"type": "stop"})
            save({"people": PEOPLE, "check": {"active": False, "startedAt": 0, "steps": []}, "log": [],
                  "last": None, "sound": False, **settings})
            assert send({"type": "start"})["ok"]
            end = time.time() + 45
            while time.time() < end:
                if not state()["check"]["active"]:
                    # Any message waits for earlier state changes to finish.
                    send({"type": "sync"})
                    return state()
                ui.wait_for_timeout(250)
            raise AssertionError(f"Check did not finish: {site.visits}")

        assert ui.evaluate("Cita.validNie('x-0000000-t') && Cita.validNie('Y0000000Z')")
        assert not ui.evaluate("Cita.validNie('X0000000A')")
        assert ui.evaluate("[Cita.clampInterval(1), Cita.clampInterval(999)]") == [5, 120]
        assert send({"type": "start"})["ok"] is False
        print("ok  validation and empty start")

        for procedure in ("fingerprints", "dggm"):
            site.reset()
            result = check(procedure=procedure, useClave=False)
            assert result["last"]["kind"] == "none", result["last"]
            assert "nie=X0000000T" in site.query and site.query.endswith("country=NIGER")
            assert result["nextAt"] - result["check"]["startedAt"] >= 5 * 60_000
            assert send({"type": "checkNow"})["ok"] is False
            print(f"ok  no certificate, {procedure}")

        site.reset(banner=True)
        result = check(procedure="fingerprints", useClave=True)
        assert result["last"]["kind"] == "none", result["last"]
        assert "/Proxy2/ServiceProvider" in site.visits and "nie=X0000000T" in site.query
        print("ok  Cl@ve")

        site.reset()
        check(procedure="dggm", useClave=True)
        assert "/Proxy2/ServiceProvider" not in site.visits
        print("ok  Cl@ve is ignored where it is not offered")

        site.reset(outcome="form", banner=True)
        result = check(procedure="fingerprints", useClave=True)
        assert result["last"]["kind"] == "none", result["last"]
        assert sum(v.endswith("/acValidarEntrada") for v in site.visits) == 1, site.visits
        print("ok  returning form is submitted once")

        site.reset(outcome="cert")
        result = check(procedure="fingerprints", useClave=True)
        assert "certificate" in result["last"]["text"] and site.visits.count("/Proxy2/ServiceProvider") == 2
        print("ok  rejected certificate does not loop")

        site.reset(captcha=True)
        result = check(procedure="fingerprints", useClave=False)
        assert result["attention"] and not any(v.endswith("/acValidarEntrada") for v in site.visits)
        print("ok  captcha is left to the user")

        site.reset(outcome="clave-none")
        result = check(procedure="fingerprints", useClave=True)
        assert result["last"]["kind"] == "none" and result["errors"] == 0, result["last"]
        assert "request" not in result["check"]["steps"]
        print("ok  Cl@ve result shown straight after the form")

        site.reset(outcome="clave-found")
        result = check(procedure="fingerprints", useClave=True)
        assert result["attention"], result["last"]
        ui.wait_for_timeout(2500)
        assert "/icpplustiem/booking" not in site.visits
        save({"attention": None})
        print("ok  Cl@ve slot page raises an alert and is not submitted")

        site.reset(outcome="direct")
        result = check(procedure="fingerprints", useClave=True)
        assert result["attention"] and not any(v.endswith("/acValidarEntrada") for v in site.visits)
        save({"attention": None})
        print("ok  unknown page after the form raises an alert")

        site.reset(outcome="found")
        result = check(procedure="fingerprints", useClave=False)
        assert result["attention"]
        target = next(p for p in context.pages if p.url.endswith("/acCitar"))
        assert target.input_value("#emailDOS") == "ana@example.com"
        ui.set_viewport_size({"width": 370, "height": 600})
        ui.goto(f"{root}/popup.html")
        expect(ui.locator("#headline")).to_have_text("Your turn")
        ui.screenshot(path=OUTPUT / "popup-found.png", full_page=True)
        site.reset()
        ui.click("#booked")
        expect(ui.locator("#person")).to_have_text("LUIS EXAMPLE")
        assert state()["people"][0]["booked"] is True
        print("ok  alert, contact details and next person")

        site.reset(outcome="rejected")
        result = check(rejections=0)
        assert result["nextAt"] - result["check"]["startedAt"] >= 30 * 60_000, result
        for _ in range(2):
            save({"check": {"active": False, "startedAt": 0, "steps": []}})
            assert send({"type": "checkNow"})["ok"]
            ui.wait_for_timeout(2500)
        assert state()["enabled"] is False
        print("ok  backs off and stops when refused")

        send({"type": "reset"})
        ui.reload()
        expect(ui.locator("#headline")).to_have_text("Who needs an appointment?")
        ui.screenshot(path=OUTPUT / "popup-empty.png", full_page=True)

        ui.set_viewport_size({"width": 1200, "height": 900})
        ui.goto(f"{root}/options.html")
        ui.click("#add")
        ui.fill("[name=name]", "<b>ANA</b> EXAMPLE")
        ui.fill("[name=nie]", "X0000000A")
        ui.click("text=Save person")
        expect(ui.locator("[data-for=nie]")).to_contain_text("do not match")
        ui.screenshot(path=OUTPUT / "editor.png")
        ui.fill("[name=nie]", "x-0000000-t")
        ui.select_option("[name=nationality]", "CANADA")
        ui.click("text=Save person")
        ui.wait_for_selector("#people li")
        assert ui.locator("#people b").count() == 0
        assert state()["people"][0]["nie"] == "X0000000T"
        save({"people": PEOPLE})
        expect(ui.locator("#people li")).to_have_count(2)
        ui.click("[aria-label='Move LUIS EXAMPLE up']")
        expect(ui.locator("#people h3").first).to_have_text("LUIS EXAMPLE")
        save({"people": [{**PEOPLE[0], "booked": True}, PEOPLE[1]]})
        ui.wait_for_selector("#people .booked")
        ui.screenshot(path=OUTPUT / "options.png", full_page=True)
        ui.set_viewport_size({"width": 375, "height": 800})
        assert ui.evaluate("document.documentElement.scrollWidth <= innerWidth")
        ui.screenshot(path=OUTPUT / "options-narrow.png", full_page=True)
        print("ok  people manager")

        now = int(time.time() * 1000)
        entry = {"at": now, "kind": "none", "text": "No appointments"}
        save({"people": PEOPLE, "enabled": True, "last": entry, "log": [entry], "nextAt": now + 420_000})
        ui.set_viewport_size({"width": 370, "height": 600})
        ui.goto(f"{root}/popup.html")
        expect(ui.locator("#headline")).to_have_text("No appointments")
        ui.screenshot(path=OUTPUT / "popup.png", full_page=True)
        ui.emulate_media(color_scheme="dark")
        ui.wait_for_timeout(500)
        ui.screenshot(path=OUTPUT / "popup-dark.png", full_page=True)

        assert not errors, errors
        print("ok  no page errors")
        context.close()


if __name__ == "__main__":
    run()
