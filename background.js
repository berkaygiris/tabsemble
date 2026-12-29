import { DEFAULTS, keyFor, shortTitle, titlesFor } from "./grouping.js";

// A site gets its own group once it has this many tabs in a window.
const MIN_TABS = 2;
const COLORS = ["blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"];

function colorFor(key) {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
}

async function organize(windowId, manual = false) {
  const win = await chrome.windows.get(windowId).catch(() => null);
  if (!win || win.type !== "normal") return;
  const settings = await chrome.storage.local.get(DEFAULTS);
  if (!settings.auto && !manual) return;

  // Only groups whose title this extension created are ever changed.
  const { labels } = await chrome.storage.local.get({ labels: [] });
  const known = new Set(labels);
  const groups = await chrome.tabGroups.query({ windowId });
  const mine = new Map(groups.filter((g) => known.has(g.title)).map((g) => [g.id, g.title]));

  const buckets = new Map();
  for (const tab of await chrome.tabs.query({ windowId })) {
    if (tab.pinned || (tab.groupId !== -1 && !mine.has(tab.groupId))) continue;
    const key = keyFor(tab.url, settings);
    if (!key) continue;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(tab);
  }

  const large = [...buckets].filter(([, tabs]) => tabs.length >= MIN_TABS);
  const titles = titlesFor(large.map(([key]) => key));

  // Match sites to the groups they already have before moving any tab.
  const claimed = new Map();
  for (const [key, tabs] of large) {
    let best, bestCount = -1;
    for (const [id, title] of mine) {
      if ([...claimed.values()].includes(id) || (title !== shortTitle(key) && title !== key)) continue;
      const count = tabs.filter((t) => t.groupId === id).length;
      // A shared short title says nothing about which site owns the group, so its tabs decide.
      if (count === 0 && title !== titles.get(key)) continue;
      if (count > bestCount) { best = id; bestCount = count; }
    }
    if (best !== undefined) claimed.set(key, best);
  }

  for (const [key, tabs] of large) {
    const title = titles.get(key);
    if (!known.has(title)) {
      known.add(title);
      await chrome.storage.local.set({ labels: [...known] });
    }
    const existing = claimed.get(key);
    if (existing === undefined) {
      const groupId = await chrome.tabs.group({
        tabIds: tabs.map((t) => t.id),
        createProperties: { windowId },
      });
      await chrome.tabGroups.update(groupId, { title, color: colorFor(key) });
    } else {
      const missing = tabs.filter((t) => t.groupId !== existing).map((t) => t.id);
      if (missing.length) await chrome.tabs.group({ groupId: existing, tabIds: missing });
      if (mine.get(existing) !== title) await chrome.tabGroups.update(existing, { title });
    }
  }

  const leftovers = [...buckets.values()]
    .filter((tabs) => tabs.length < MIN_TABS)
    .flat()
    .filter((t) => t.groupId !== -1)
    .map((t) => t.id);
  if (leftovers.length) await chrome.tabs.ungroup(leftovers);
}

// Run one pass at a time.
let queue = Promise.resolve();
function enqueue(job) {
  const run = queue.then(job);
  queue = run.catch(() => {});
  return run;
}

// Automatic passes wait for a burst of tab changes to settle, per window.
const timers = new Map();
function schedule(windowId, retries = 5) {
  clearTimeout(timers.get(windowId));
  timers.set(windowId, setTimeout(() => {
    timers.delete(windowId);
    enqueue(() => organize(windowId)).catch((e) => {
      // Chrome refuses edits while a tab is being dragged, or a tab may have just closed.
      if (retries > 0) schedule(windowId, retries - 1);
      else console.warn(e);
    });
  }, 400));
}

const normalWindows = () => chrome.windows.getAll({ windowTypes: ["normal"] });
async function scheduleAll() {
  for (const w of await normalWindows()) schedule(w.id);
}

async function groupAll() {
  for (const w of await normalWindows()) await enqueue(() => organize(w.id, true));
}

// Removes every group in every normal window, including ones the user made by hand.
// Automatic mode goes off too, or the next tab change would bring the groups back.
function ungroupAll() {
  return enqueue(async () => {
    await chrome.storage.local.set({ auto: false });
    const tabs = await chrome.tabs.query({ windowType: "normal" });
    const ids = tabs.filter((t) => t.groupId !== -1).map((t) => t.id);
    if (ids.length) await chrome.tabs.ungroup(ids);
  });
}

chrome.tabs.onUpdated.addListener((_id, change, tab) => { if (change.url) schedule(tab.windowId); });
chrome.tabs.onRemoved.addListener((_id, info) => { if (!info.isWindowClosing) schedule(info.windowId); });
chrome.tabs.onAttached.addListener((_id, info) => schedule(info.newWindowId));
chrome.runtime.onStartup.addListener(scheduleAll);

chrome.runtime.onInstalled.addListener(async () => {
  // Version 1.1 stored "paused" and had a right-click menu.
  const { paused } = await chrome.storage.local.get("paused");
  if (paused !== undefined) {
    await chrome.storage.local.set({ auto: !paused });
    await chrome.storage.local.remove("paused");
  }
  scheduleAll();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && (changes.auto?.newValue || changes.mode || changes.exceptions)) scheduleAll();
});

const actions = { group: groupAll, ungroup: ungroupAll };
chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  const action = actions[message.action];
  if (!action) return;
  action().then(() => reply({ ok: true }), (e) => reply({ ok: false, error: e.message }));
  return true;
});
