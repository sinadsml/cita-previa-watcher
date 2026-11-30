const { DEFAULTS, PROCEDURES, currentPerson, usesClave } = Cita;
const byId = (id) => document.getElementById(id);

const formatTime = (at) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const formatDate = (at) =>
  new Date(at).toLocaleString([], { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

async function getState() {
  return { ...DEFAULTS, ...(await chrome.storage.local.get(null)) };
}

function describe(state, person) {
  const next = state.nextAt ? ` Next check around ${formatTime(state.nextAt)}.` : "";
  if (state.attention) {
    return { view: "found", headline: "Your turn", detail: state.attention.text };
  }
  if (!person) {
    return state.people.length
      ? { view: "idle", headline: "Everyone is booked", detail: "Add another person to keep watching." }
      : { view: "idle", headline: "Who needs an appointment?", detail: "Add the first person to start." };
  }
  if (!state.enabled) {
    const stopped = state.last?.text.startsWith("Stopped:") ? state.last.text : "Start when you are ready.";
    return { view: "idle", headline: "Not watching", detail: stopped };
  }
  if (state.check.active) {
    return { view: "checking", headline: "Checking now", detail: "This usually takes under a minute." };
  }
  if (state.last?.kind === "error") {
    return { view: "problem", headline: "Check failed", detail: `${state.last.text}.${next}` };
  }
  if (state.last?.kind === "none") {
    return { view: "waiting", headline: "No appointments", detail: `Checked at ${formatTime(state.last.at)}.${next}` };
  }
  return { view: "waiting", headline: "Watching", detail: next.trim() };
}

function renderLog(log) {
  const rows = log.slice(0, 12).map((entry) => {
    const row = document.createElement("li");
    const time = document.createElement("time");
    const text = document.createElement("span");
    time.textContent = formatDate(entry.at);
    text.textContent = entry.text;
    row.append(time, text);
    return row;
  });
  if (!rows.length) {
    const row = document.createElement("li");
    row.textContent = "None yet";
    rows.push(row);
  }
  byId("log").replaceChildren(...rows);
}

async function render() {
  const state = await getState();
  const person = currentPerson(state);
  const { view, headline, detail } = describe(state, person);

  byId("ticket").dataset.state = view;
  byId("turn").textContent = person ? state.people.indexOf(person) + 1 : state.people.length + 1;
  byId("person").textContent = person ? person.name : "";
  byId("headline").textContent = headline;
  byId("detail").textContent = detail;

  byId("setup-actions").hidden = Boolean(person);
  byId("watch-actions").hidden = !person || Boolean(state.attention);
  byId("alert-actions").hidden = !state.attention;
  byId("toggle").textContent = state.enabled ? "Stop watching" : "Start watching";
  byId("check").disabled = !state.enabled || state.check.active;

  const { clave } = PROCEDURES[state.procedure];
  const locked = state.check.active || Boolean(state.attention);
  byId("procedure").value = state.procedure;
  byId("procedure").disabled = locked;
  for (const input of document.querySelectorAll('input[name="entry"]')) {
    input.checked = input.value === (usesClave(state) ? "clave" : "direct");
    input.disabled = locked || (input.value === "clave" && !clave);
  }
  byId("entry-hint").textContent = !clave
    ? "Cl@ve is not offered for this appointment."
    : usesClave(state) ? "Chrome may ask you to choose a certificate." : "";

  renderLog(state.log);
}

async function command(message) {
  byId("message").textContent = "";
  const result = await chrome.runtime.sendMessage(message);
  if (result && !result.ok && result.message) byId("message").textContent = result.message;
  render();
}

for (const [value, { label }] of Object.entries(PROCEDURES)) {
  byId("procedure").append(new Option(label, value));
}

byId("toggle").onclick = async () => command({ type: (await getState()).enabled ? "stop" : "start" });
byId("check").onclick = () => command({ type: "checkNow" });
byId("show").onclick = () => command({ type: "showTab" });
byId("booked").onclick = () => command({ type: "resume", booked: true });
byId("missed").onclick = () => command({ type: "resume", booked: false });
byId("add").onclick = () => chrome.tabs.create({ url: "options.html#add" });
byId("options").onclick = () => chrome.runtime.openOptionsPage();
byId("procedure").onchange = (event) => chrome.storage.local.set({ procedure: event.target.value });
for (const input of document.querySelectorAll('input[name="entry"]')) {
  input.onchange = () => chrome.storage.local.set({ useClave: input.value === "clave" });
}

chrome.storage.onChanged.addListener(render);
render();
