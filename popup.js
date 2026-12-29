import { DEFAULTS, parseDomain } from "./grouping.js";

const $ = (id) => document.getElementById(id);
const status = (text) => { $("status").textContent = text; };
const save = (change) => chrome.storage.local.set(change);
let settings;

function exceptionRow(domain, rule) {
  const li = document.createElement("li");
  const name = document.createElement("span");
  name.textContent = name.title = domain;
  const select = document.createElement("select");
  select.ariaLabel = `Grouping for ${domain}`;
  select.append(new Option("By host", "host"), new Option("By domain", "domain"));
  select.value = rule;
  select.onchange = () => save({ exceptions: { ...settings.exceptions, [domain]: select.value } });
  const remove = document.createElement("button");
  remove.textContent = "✕";
  remove.ariaLabel = `Remove ${domain}`;
  remove.onclick = () => {
    const { [domain]: _, ...rest } = settings.exceptions;
    save({ exceptions: rest });
  };
  li.append(name, select, remove);
  return li;
}

async function render() {
  settings = await chrome.storage.local.get(DEFAULTS);
  $("auto").checked = settings.auto;
  document.querySelector(`[name="mode"][value="${settings.mode}"]`).checked = true;
  $("exceptions").replaceChildren(
    ...Object.entries(settings.exceptions).sort(([a], [b]) => a.localeCompare(b)).map((e) => exceptionRow(...e)),
  );
}

async function run(action, done) {
  const buttons = [$("group"), $("ungroup")];
  buttons.forEach((b) => { b.disabled = true; });
  const result = await chrome.runtime.sendMessage({ action }).catch((e) => ({ ok: false, error: e.message }));
  buttons.forEach((b) => { b.disabled = false; });
  status(result?.ok ? done : `Chrome refused: ${result?.error ?? "no answer"}. Try again.`);
}

$("auto").onchange = (e) => save({ auto: e.target.checked });
$("mode").onchange = (e) => save({ mode: e.target.value });
$("group").onclick = () => run("group", "Tabs grouped.");
$("ungroup").onclick = () => run("ungroup", "All groups removed. Automatic grouping is off.");
$("add").onsubmit = (e) => {
  e.preventDefault();
  const domain = parseDomain($("domain").value);
  if (!domain) return status("Enter a domain, such as example.com.");
  // An exception starts as the opposite of the default, since that is the reason to add one.
  if (!Object.hasOwn(settings.exceptions, domain)) {
    save({ exceptions: { ...settings.exceptions, [domain]: settings.mode === "host" ? "domain" : "host" } });
  }
  $("domain").value = "";
  status("");
};
chrome.storage.onChanged.addListener(render);

await render();
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
if (/^https?:/.test(tab?.url ?? "")) $("domain").value = parseDomain(tab.url) ?? "";
