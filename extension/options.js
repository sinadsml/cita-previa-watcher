const { DEFAULTS, PROVINCES, COUNTRIES, MIN_INTERVAL, MAX_INTERVAL, normaliseNie, validNie, validEmail } = Cita;
const byId = (id) => document.getElementById(id);

const editor = byId("editor");
const personForm = byId("person-form");
const settingsForm = byId("settings");
let editingId = null;

async function getState() {
  return { ...DEFAULTS, ...(await chrome.storage.local.get(null)) };
}

async function updatePeople(change) {
  const { people } = await getState();
  await chrome.storage.local.set({ people: change(people) });
}

function createButton(label, accessibleLabel, onClick, { disabled = false, danger = false } = {}) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.setAttribute("aria-label", accessibleLabel);
  button.disabled = disabled;
  if (danger) button.className = "danger";
  button.onclick = onClick;
  return button;
}

function move(id, offset) {
  return updatePeople((people) => {
    const from = people.findIndex((p) => p.id === id);
    const reordered = [...people];
    const [person] = reordered.splice(from, 1);
    reordered.splice(from + offset, 0, person);
    return reordered;
  });
}

function personTicket(person, index, people, locked) {
  const item = document.createElement("li");
  item.className = person.booked ? "ticket booked" : "ticket";

  const stub = document.createElement("div");
  stub.className = "stub";
  const label = document.createElement("span");
  label.textContent = "Turn";
  const number = document.createElement("strong");
  number.textContent = index + 1;
  stub.append(label, number);

  const body = document.createElement("div");
  body.className = "ticket-body";
  const name = document.createElement("h3");
  name.textContent = person.name;
  const identity = document.createElement("p");
  identity.textContent = `${person.nie}, ${person.nationality}`;
  const contact = document.createElement("p");
  contact.className = "hint";
  contact.textContent = [person.phone, person.email].filter(Boolean).join(", ") || "No phone or email";

  const actions = document.createElement("div");
  actions.className = "person-actions";
  actions.append(
    createButton("Edit", `Edit ${person.name}`, () => openEditor(person), { disabled: locked }),
    createButton("Move up", `Move ${person.name} up`, () => move(person.id, -1), { disabled: locked || index === 0 }),
    createButton("Move down", `Move ${person.name} down`, () => move(person.id, 1), {
      disabled: locked || index === people.length - 1
    }),
    createButton(
      person.booked ? "Needs an appointment" : "Mark as booked",
      person.booked ? `${person.name} needs an appointment` : `Mark ${person.name} as booked`,
      () => updatePeople((list) => list.map((p) => (p.id === person.id ? { ...p, booked: !p.booked } : p))),
      { disabled: locked }
    ),
    createButton("Remove", `Remove ${person.name}`, () => {
      if (confirm(`Remove ${person.name}?`)) updatePeople((list) => list.filter((p) => p.id !== person.id));
    }, { disabled: locked, danger: true })
  );

  body.append(name, identity, contact, actions);
  item.append(stub, body);
  return item;
}

async function renderPeople() {
  const { people, check, attention } = await getState();
  const locked = check.active || Boolean(attention);
  byId("empty").hidden = people.length > 0;
  byId("people").replaceChildren(...people.map((p, index) => personTicket(p, index, people, locked)));
}

function showErrors(errors) {
  for (const output of personForm.querySelectorAll("[data-for]")) {
    const field = output.dataset.for;
    output.textContent = errors[field] || "";
    personForm.elements[field].setAttribute("aria-invalid", String(Boolean(errors[field])));
  }
  const first = Object.keys(errors)[0];
  if (first) personForm.elements[first].focus();
}

function openEditor(person = null) {
  editingId = person?.id || null;
  personForm.reset();
  showErrors({});
  for (const field of ["name", "nie", "nationality", "phone", "email", "birthYear"]) {
    personForm.elements[field].value = person?.[field] || "";
  }
  byId("editor-title").textContent = person ? "Edit person" : "Add a person";
  editor.showModal();
}

function validate(values, people) {
  const errors = {};
  if (!values.name) errors.name = "Enter the full name.";
  if (!validNie(values.nie)) errors.nie = "Check the NIE. Its number and final letter do not match.";
  else if (people.some((p) => p.nie === values.nie && p.id !== editingId)) errors.nie = "This NIE is already in the list.";
  if (!values.nationality) errors.nationality = "Choose a nationality.";
  if (values.phone && !/^\+?\d{9,15}$/.test(values.phone)) errors.phone = "Enter a valid phone number.";
  if (values.email && !validEmail(values.email)) errors.email = "Enter a complete email address.";
  const year = Number(values.birthYear);
  if (values.birthYear && !(/^\d{4}$/.test(values.birthYear) && year >= 1900 && year <= new Date().getFullYear())) {
    errors.birthYear = "Enter a four-digit year.";
  }
  return errors;
}

personForm.onsubmit = async (event) => {
  event.preventDefault();
  const data = new FormData(personForm);
  const read = (field) => String(data.get(field) || "").trim();
  const values = {
    name: read("name").replace(/\s+/g, " "),
    nie: normaliseNie(read("nie")),
    nationality: read("nationality"),
    phone: read("phone").replace(/[\s()-]/g, ""),
    email: read("email"),
    birthYear: read("birthYear")
  };
  const { people } = await getState();
  const errors = validate(values, people);
  showErrors(errors);
  if (Object.keys(errors).length) return;

  await updatePeople((list) => editingId
    ? list.map((p) => (p.id === editingId ? { ...p, ...values } : p))
    : [...list, { id: crypto.randomUUID(), booked: false, ...values }]);
  editor.close();
};

async function loadSettings() {
  const state = await getState();
  settingsForm.elements.province.value = state.province;
  settingsForm.elements.intervalMin.value = state.intervalMin;
  settingsForm.elements.sound.checked = state.sound;
  settingsForm.elements.ntfyTopic.value = state.ntfyTopic;
}

settingsForm.onsubmit = async (event) => {
  event.preventDefault();
  const { province, intervalMin, sound, ntfyTopic } = settingsForm.elements;
  const topic = ntfyTopic.value.trim();
  const minutes = Number(intervalMin.value);
  byId("settings-status").textContent = "";

  let error = "";
  if (!Number.isInteger(minutes) || minutes < MIN_INTERVAL || minutes > MAX_INTERVAL) {
    error = `Enter a whole number from ${MIN_INTERVAL} to ${MAX_INTERVAL} minutes.`;
  } else if (topic && !/^[A-Za-z0-9_-]{12,64}$/.test(topic)) {
    error = "Use 12 to 64 letters, numbers, dashes or underscores for the topic.";
  } else if (topic && !(await chrome.permissions.request({ origins: ["https://ntfy.sh/*"] }))) {
    error = "Phone alerts need permission to contact ntfy.sh.";
  }
  byId("settings-error").textContent = error;
  if (error) return;

  if (!topic) await chrome.permissions.remove({ origins: ["https://ntfy.sh/*"] });
  await chrome.storage.local.set({
    province: province.value, intervalMin: minutes, sound: sound.checked, ntfyTopic: topic
  });
  byId("settings-status").textContent = "Settings saved";
};

byId("add").onclick = () => openEditor();
byId("cancel").onclick = () => editor.close();
byId("test").onclick = () => chrome.runtime.sendMessage({ type: "testAlert" });
byId("reset").onclick = async () => {
  if (!confirm("Delete every person, all settings and the check history? This cannot be undone.")) return;
  await chrome.runtime.sendMessage({ type: "reset" });
  loadSettings();
};

for (const province of PROVINCES) settingsForm.elements.province.append(new Option(province));
personForm.elements.nationality.append(new Option("Choose", ""), ...COUNTRIES.map((country) => new Option(country)));

chrome.storage.onChanged.addListener(renderPeople);
renderPeople();
loadSettings();
if (location.hash === "#add") openEditor();
