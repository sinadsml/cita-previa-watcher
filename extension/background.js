importScripts("shared.js");

const { START_URL, DEFAULTS, PROCEDURES, clampInterval, currentPerson, usesClave } = Cita;

const MINUTE = 60 * 1000;
const CHECK_TIMEOUT = 4 * MINUTE;
const MIN_GAP = 2 * MINUTE;
const MAX_REJECTIONS = 3;
const FLOW_URL = /^https:\/\/(icp\.administracionelectronica|pasarela\.clave)\.gob\.es\//;

const setState = (patch) => chrome.storage.local.set(patch);

async function getState() {
  return { ...DEFAULTS, ...(await chrome.storage.local.get(null)) };
}

// State updates are read-modify-write, so events are handled one at a time.
let queue = Promise.resolve();
function serial(task) {
  const run = queue.then(task);
  queue = run.catch((error) => console.error(error));
  return run;
}

async function record(kind, text) {
  const { log } = await getState();
  const entry = { at: Date.now(), kind, text };
  await setState({ last: entry, log: [entry, ...log].slice(0, 50) });
}

async function scheduleIn(minutes) {
  const when = Date.now() + minutes * MINUTE;
  await chrome.alarms.create("check", { when });
  await setState({ nextAt: when });
}

function scheduleNormal(state) {
  return scheduleIn(clampInterval(state.intervalMin) * (1 + Math.random() * 0.2));
}

async function stopWatching(text) {
  await chrome.alarms.clearAll();
  await setState({ enabled: false, nextAt: 0, check: { ...DEFAULTS.check, startedAt: (await getState()).check.startedAt } });
  await record("info", text);
}

async function openSite(state) {
  if (state.tabId !== null) {
    try {
      const tab = await chrome.tabs.get(state.tabId);
      if (tab.pinned || FLOW_URL.test(tab.url || "")) return await chrome.tabs.update(tab.id, { url: START_URL });
    } catch {
      // The tab was closed.
    }
  }
  return chrome.tabs.create({ url: START_URL, active: false, pinned: true });
}

async function startCheck() {
  const state = await getState();
  if (!state.enabled) return { ok: false, message: "Start watching first." };
  if (state.attention) return { ok: false, message: "Finish the current alert first." };
  if (!currentPerson(state)) {
    await stopWatching("Stopped: nobody is waiting for an appointment");
    return { ok: false, message: "Add a person first." };
  }

  const age = Date.now() - state.check.startedAt;
  if (state.check.active && age < CHECK_TIMEOUT) {
    if (!(await chrome.alarms.get("check"))) await scheduleNormal(state);
    return { ok: false, message: "A check is already running." };
  }
  if (age < MIN_GAP) {
    if (!(await chrome.alarms.get("check"))) await scheduleIn((MIN_GAP - age) / MINUTE + 0.1);
    return { ok: false, message: "Checked less than 2 minutes ago. Try again shortly." };
  }

  // Messages from the page wait in the queue until this state is saved.
  const tab = await openSite(state);
  await setState({ tabId: tab.id, check: { active: true, startedAt: Date.now(), steps: [] } });
  await scheduleNormal(state);
  await chrome.alarms.create("timeout", { when: Date.now() + CHECK_TIMEOUT });
  return { ok: true };
}

async function finishCheck() {
  const { check } = await getState();
  await chrome.alarms.clear("timeout");
  await setState({ check: { ...check, active: false } });
}

async function onNoSlots() {
  await finishCheck();
  await setState({ errors: 0, rejections: 0 });
  await record("none", "No appointments");
}

async function onFailure(text, reason) {
  await finishCheck();
  const state = await getState();
  const errors = state.errors + 1;
  const rejections = reason === "rejected" ? state.rejections + 1 : state.rejections;
  await setState({ errors, rejections });
  await record("error", text);

  if (rejections >= MAX_REJECTIONS) {
    await stopWatching("Stopped: the site refused several checks. Wait a few hours before starting again");
    notify("problem", "Watching stopped", "The site refused several checks. Wait a few hours before starting again.");
    return;
  }
  if (reason === "rejected") await scheduleIn(Math.max(30, clampInterval(state.intervalMin) * 4));
  else if (reason === "session" && errors === 1) await scheduleIn(2.5);
  if (errors === 3) notify("problem", "Checks keep failing", text);
}

async function onAttention(text) {
  await finishCheck();
  await chrome.alarms.clear("check");
  await setState({ attention: { at: Date.now(), text }, errors: 0, rejections: 0, nextAt: 0 });
  await record("found", text);
  await raiseAlert("Your turn", text);
}

function notify(id, title, message, sticky = false) {
  return chrome.notifications.create(id, {
    type: "basic",
    iconUrl: chrome.runtime.getURL("icons/128.png"),
    title,
    message,
    priority: 2,
    requireInteraction: sticky
  });
}

async function showWatcherTab() {
  const { tabId } = await getState();
  if (tabId === null) return;
  try {
    const tab = await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true, drawAttention: true });
  } catch {
    // The tab was closed.
  }
}

async function raiseAlert(title, text, { test = false } = {}) {
  const state = await getState();
  notify("attention", title, text, !test);
  if (!test) await showWatcherTab();
  if (state.sound) chrome.tts.speak("Posible cita disponible", { lang: "es-ES" });
  if (state.ntfyTopic) {
    fetch("https://ntfy.sh/" + encodeURIComponent(state.ntfyTopic), {
      method: "POST",
      headers: { Title: test ? "Test alert" : "Possible appointment", Priority: test ? "default" : "urgent" },
      body: test ? "Phone alerts are working." : "Go to your computer to continue."
    }).catch(() => record("error", "The phone alert could not be sent"));
  }
}

async function resume({ booked }) {
  const state = await getState();
  if (booked) {
    const person = currentPerson(state);
    const people = state.people.map((p) => (person && p.id === person.id ? { ...p, booked: true } : p));
    await setState({ people, currentId: null });
    await record("info", "Marked as booked");
    if (!people.some((p) => !p.booked)) {
      await setState({ attention: null });
      await stopWatching("Everyone has an appointment");
      return { ok: true };
    }
  }
  await setState({ attention: null });
  return startCheck();
}

async function handleInterface(message) {
  switch (message.type) {
    case "start": {
      const state = await getState();
      if (!currentPerson(state)) return { ok: false, message: "Add a person first." };
      await setState({ enabled: true, attention: null, errors: 0, rejections: 0 });
      await record("info", "Started watching");
      return startCheck();
    }
    case "stop":
      await setState({ attention: null });
      await stopWatching("Stopped watching");
      return { ok: true };
    case "checkNow":
      return startCheck();
    case "resume":
      return resume(message);
    case "showTab":
      await showWatcherTab();
      return { ok: true };
    case "testAlert":
      await raiseAlert("Test alert", "Alerts are working.", { test: true });
      return { ok: true };
    case "reset":
      await chrome.alarms.clearAll();
      await chrome.storage.local.clear();
      return { ok: true };
    default:
      return { ok: false };
  }
}

async function handlePage(message, tabId) {
  const state = await getState();
  if (tabId !== state.tabId) return { mode: "off", ok: false };

  if (message.type === "whoami") {
    const person = currentPerson(state);
    if (!state.enabled || !person) return { mode: "off" };
    if (state.attention) return { mode: "assist", person };
    if (!state.check.active) return { mode: "off" };
    return {
      mode: "check",
      person,
      steps: state.check.steps,
      province: state.province,
      procedure: PROCEDURES[state.procedure].text,
      useClave: usesClave(state)
    };
  }

  if (!state.check.active) return { ok: false };
  switch (message.type) {
    case "claim":
      if (state.check.steps.includes(message.step)) return { ok: false };
      await setState({ check: { ...state.check, steps: [...state.check.steps, message.step] } });
      return { ok: true };
    case "noSlots":
      await onNoSlots();
      break;
    case "failure":
      await onFailure(message.text, message.reason);
      break;
    case "attention":
      await onAttention(message.text);
      break;
  }
  return { ok: true };
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const fromInterface = (sender.url || "").startsWith(chrome.runtime.getURL(""));
  serial(() => (fromInterface ? handleInterface(message) : handlePage(message, sender.tab?.id)))
    .then(reply, () => reply({ ok: false, mode: "off", message: "Something went wrong. Try again." }));
  return true;
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "check") serial(startCheck);
  if (alarm.name === "timeout") {
    serial(async () => {
      const { check } = await getState();
      if (check.active) await onFailure("The site did not finish loading within 4 minutes");
    });
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  serial(async () => {
    const state = await getState();
    if (tabId !== state.tabId) return;
    await setState({ tabId: null });
    if (state.check.active) await onFailure("The watcher tab was closed during a check");
  });
});

chrome.notifications.onClicked.addListener((id) => {
  if (id === "attention") serial(showWatcherTab);
});

// Tab ids are not stable across browser restarts.
chrome.runtime.onStartup.addListener(() => {
  serial(async () => {
    const state = await getState();
    await setState({ tabId: null, check: { ...state.check, active: false } });
    if (state.enabled && !state.attention) await scheduleIn(1);
  });
});
