(async () => {
  const STEP_DELAY = 1500;

  const byId = (id) => document.getElementById(id);
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const send = (message) => chrome.runtime.sendMessage(message);
  const fail = (text, reason) => send({ type: "failure", text, reason });
  const visible = (el) => el.offsetWidth > 40 && el.offsetHeight > 10;
  const editable = (el) => el && !el.disabled && !el.readOnly;

  async function waitFor(find, timeout = 15000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const found = find();
      if (found) return found;
      await sleep(300);
    }
    return null;
  }

  function setValue(el, value) {
    el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function optionFor(select, text) {
    const wanted = text.trim().toUpperCase();
    return [...select.options].find((option) => option.text.trim().toUpperCase() === wanted);
  }

  function findOption(selector, text) {
    for (const select of document.querySelectorAll(selector)) {
      const option = optionFor(select, text);
      if (option) return { select, option };
    }
    return null;
  }

  function captchaVisible() {
    const candidates = document.querySelectorAll(
      '.g-recaptcha, .h-captcha, iframe[src*="captcha"], img[src*="captcha" i], img[id*="captcha" i], ' +
      'input[id*="captcha" i]:not([type="hidden"]), input[name*="captcha" i]:not([type="hidden"])'
    );
    return [...candidates].some((el) => visible(el) && !el.closest(".grecaptcha-badge"));
  }

  async function press(id) {
    const button = byId(id);
    if (!button) return fail(`Button ${id} was not found`);
    if (captchaVisible()) {
      return send({ type: "attention", text: "Solve the captcha in the watcher tab, then continue." });
    }
    button.click();
  }

  async function claim(step) {
    const { ok } = await send({ type: "claim", step });
    return ok;
  }

  function fillContact(person) {
    const values = { txtTelefonoCitado: person.phone, emailUNO: person.email, emailDOS: person.email };
    for (const [id, value] of Object.entries(values)) {
      const field = byId(id);
      if (editable(field) && value && !field.value) setValue(field, value);
    }
  }

  let context;
  try {
    context = await send({ type: "whoami" });
  } catch {
    return;
  }
  if (!context || context.mode === "off") return;
  if (context.mode === "assist") {
    fillContact(context.person);
    return;
  }

  const { person } = context;
  const path = location.pathname;
  const text = document.body?.innerText || "";
  const noSlots = /no hay citas disponibles/i.test(text);

  if (/request rejected|requested URL was rejected|demasiadas peticiones|too many requests/i.test(text)) {
    return fail("The site refused the request", "rejected");
  }
  if (/service unavailable|bad gateway|gateway time-?out|internal server error|HTTP Status \d/i.test(text)) {
    return fail("The site is temporarily unavailable");
  }

  if (location.hostname === "pasarela.clave.gob.es") {
    const button = await waitFor(() =>
      [...document.querySelectorAll("button, a")].find((el) => /AFIRMA/.test(el.getAttribute("onclick") || "")));
    if (!button) return;
    if (!(await claim("certificate"))) return fail("Cl@ve did not accept the certificate");
    await sleep(STEP_DELAY);
    button.click();
    return;
  }

  if (/sesi[oó]n (?:\S+ )?ha (?:caducado|expirado)/i.test(text)) {
    return fail("The site session expired", "session");
  }

  if (path.endsWith("/icpplus/index.html")) {
    if (!(await claim("province"))) return fail("The site returned to the province page");
    const match = await waitFor(() => findOption("select", context.province));
    if (!match) return fail(`${context.province} was not found in the province list`);
    setValue(match.select, match.option.value);
    await sleep(STEP_DELAY);
    return press("btnAceptar");
  }

  if (path.includes("/citar")) {
    if (!(await claim("procedure"))) return fail("The site returned to the procedure page");
    const match = await waitFor(() => findOption('select[id^="tramiteGrupo"]', context.procedure));
    if (!match) return fail(`This procedure is not offered in ${context.province}`);
    setValue(match.select, match.option.value);
    await sleep(STEP_DELAY);
    return press("btnAceptar");
  }

  if (path.includes("/acInfo")) {
    if (!(await claim("information"))) return fail("The site returned to the information page");
    await sleep(STEP_DELAY);
    return press(context.useClave ? "btnAccesoClave" : "btnEntrar");
  }

  if (path.includes("/acEntrada")) {
    // With Cl@ve the form itself can show the notice, so it only counts as
    // the result once the form has already been submitted in this check.
    if (!(await claim("identity"))) {
      return noSlots ? send({ type: "noSlots" }) : fail("The site did not accept the personal details");
    }
    const nie = await waitFor(() => (editable(byId("txtIdCitado")) ? byId("txtIdCitado") : null));
    const name = byId("txtDesCitado");
    if (!nie || !editable(name)) return fail("The NIE or name field was not found");

    const nieType = byId("rdbTipoDocNie");
    if (nieType && !nieType.checked) nieType.click();
    setValue(nie, person.nie);
    setValue(name, person.name);

    const country = byId("txtPaisNac");
    if (country) {
      const option = optionFor(country, person.nationality);
      if (!option) return fail("The nationality was not found in the site's list");
      setValue(country, option.value);
    }
    const birthYear = byId("txtAnnoCitado");
    if (editable(birthYear)) {
      if (!person.birthYear) return fail("The site asks for a birth year. Add it to this person");
      setValue(birthYear, person.birthYear);
    }
    await sleep(STEP_DELAY);
    return press("btnEnviar");
  }

  // With Cl@ve this can already be the result page, where a button with the
  // same id could belong to the booking itself.
  const requestButton = byId("btnEnviar");
  if (path.includes("/acValidarEntrada") &&
      /solicitar\s+cita/i.test(requestButton?.value || requestButton?.innerText || "")) {
    if (!(await claim("request"))) {
      return noSlots ? send({ type: "noSlots" }) : fail("The site returned to the options page");
    }
    await sleep(STEP_DELAY);
    return press("btnEnviar");
  }

  if (noSlots) return send({ type: "noSlots" });
  if (!context.steps.includes("identity")) return fail(`Unexpected page: ${path.split(";")[0]}`);

  fillContact(person);
  return send({ type: "attention", text: "There may be an appointment. Check the watcher tab." });
})();
