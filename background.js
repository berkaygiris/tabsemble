// A host gets its own group once it has this many tabs in a window.
const MIN_TABS = 2;
const COLORS = ["blue", "red", "yellow", "green", "pink", "purple", "cyan", "orange"];

// mail.example.com -> "mail.example"; null for non-web pages.
function labelFor(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  if (!/^https?:$/.test(u.protocol)) return null;
  const host = u.hostname.replace(/^www\./, "");
  if (/^[\d.]+$/.test(host) || host.startsWith("[") || !host.includes(".")) return host;
  return host.slice(0, host.lastIndexOf("."));
}

function colorFor(label) {
  let h = 0;
  for (const c of label) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return COLORS[h % COLORS.length];
}

async function organize(windowId) {
  const win = await chrome.windows.get(windowId).catch(() => null);
  if (!win || win.type !== "normal") return;

  // Only groups whose title this extension created are ever changed.
  const { labels = [], paused } = await chrome.storage.local.get(["labels", "paused"]);
  if (paused) return;
  const known = new Set(labels);
  const groups = await chrome.tabGroups.query({ windowId });
  const mine = new Map(groups.filter((g) => known.has(g.title)).map((g) => [g.id, g.title]));

  const buckets = new Map();
  for (const tab of await chrome.tabs.query({ windowId })) {
    if (tab.pinned || (tab.groupId !== -1 && !mine.has(tab.groupId))) continue;
    const label = labelFor(tab.url);
    if (!label) continue;
    if (!buckets.has(label)) buckets.set(label, []);
    buckets.get(label).push(tab);
  }

  for (const [label, tabs] of buckets) {
    if (tabs.length < MIN_TABS) {
      const grouped = tabs.filter((t) => t.groupId !== -1).map((t) => t.id);
      if (grouped.length) await chrome.tabs.ungroup(grouped);
      continue;
    }
    const existing = [...mine].find(([, title]) => title === label)?.[0];
    if (existing !== undefined) {
      const missing = tabs.filter((t) => t.groupId !== existing).map((t) => t.id);
      if (missing.length) await chrome.tabs.group({ groupId: existing, tabIds: missing });
    } else {
      known.add(label);
      await chrome.storage.local.set({ labels: [...known] });
      const groupId = await chrome.tabs.group({
        tabIds: tabs.map((t) => t.id),
        createProperties: { windowId },
      });
      await chrome.tabGroups.update(groupId, { title: label, color: colorFor(label) });
    }
  }
}

// Debounce per window and run one pass at a time.
const timers = new Map();
let queue = Promise.resolve();
function schedule(windowId, retries = 5) {
  clearTimeout(timers.get(windowId));
  timers.set(windowId, setTimeout(() => {
    timers.delete(windowId);
    queue = queue.then(() => organize(windowId)).catch((e) => {
      // Chrome refuses edits while a tab is being dragged, or a tab may have just closed.
      if (retries > 0) schedule(windowId, retries - 1);
      else console.warn(e);
    });
  }, 400));
}

async function scheduleAll() {
  for (const w of await chrome.windows.getAll({ windowTypes: ["normal"] })) schedule(w.id);
}

chrome.tabs.onUpdated.addListener((_id, change, tab) => { if (change.url) schedule(tab.windowId); });
chrome.tabs.onRemoved.addListener((_id, info) => { if (!info.isWindowClosing) schedule(info.windowId); });
chrome.tabs.onAttached.addListener((_id, info) => schedule(info.newWindowId));
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "regroup", title: "Ungroup all, then regroup by hostname", contexts: ["action"] });
    chrome.contextMenus.create({ id: "ungroup", title: "Ungroup all and pause", contexts: ["action"] });
  });
  scheduleAll();
});
chrome.runtime.onStartup.addListener(scheduleAll);

// Both of these remove every group in every normal window, including ones you named.
function ungroupAll(pause) {
  const run = queue.then(async () => {
    await chrome.storage.local.set({ paused: pause });
    const tabs = await chrome.tabs.query({ windowType: "normal" });
    const ids = tabs.filter((t) => t.groupId !== -1).map((t) => t.id);
    if (ids.length) await chrome.tabs.ungroup(ids);
  });
  queue = run.catch(console.warn);
  return run;
}
async function resume() {
  await chrome.storage.local.set({ paused: false });
  await scheduleAll();
}
chrome.contextMenus.onClicked.addListener(async (info) => {
  if (info.menuItemId === "ungroup") await ungroupAll(true);
  if (info.menuItemId === "regroup") { await ungroupAll(false); await scheduleAll(); }
});
chrome.action.onClicked.addListener(resume);
