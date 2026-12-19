import type { Folder } from "../core/types";
import { openClientStore } from "./clientStore";
import { mountFiles } from "./mountFiles";
import { mountInk, type Mounted } from "./mountInk";
import { mountText } from "./mountText";
import { getLayout, getSyncSettings, saveSyncSettings, setLayout, type Layout } from "./prefs";
import { detectRole } from "./role";
import { SyncRunner } from "./SyncRunner";
import { syncOnce, type SyncResult } from "./sync";
import { formatReport, storageStats } from "./stats";
import { summarizeLog } from "./syncLog";
import { topicSummaries } from "./topicList";

const $ = (id: string) => document.getElementById(id)!;
const role = detectRole();
const store = await openClientStore({ role });
$("role").textContent = `(${role})`;

let topicId: string | null = null;
let mounts: Mounted[] = [];

// ---- sync: on start, every minute, when back online, and shortly after any local change
type Result = SyncResult | { ok: false; reason: "not-configured" };
const status = (t: string) => ($("status").textContent = t);
const describe = (r: Result) => {
  if (r.ok) return status(`Synced ${new Date().toLocaleTimeString()} (sent ${r.pushed}, received ${r.pulled + r.downloaded})`);
  status(
    r.reason === "unreachable" ? "Laptop not reachable. Your notes are safe here and will sync later."
    : r.reason === "unauthorized" ? "The laptop rejected the token. Check Settings."
    : r.reason === "not-configured" ? "Sync is not set up. Open Settings."
    : `Sync problem: ${r.detail ?? "unknown"}`,
  );
};
const runner = new SyncRunner<Result>(
  async () => {
    const s = getSyncSettings(localStorage);
    if (!s) return { ok: false as const, reason: "not-configured" as const };
    status("Syncing...");
    const t0 = Date.now();
    const r = await syncOnce(store, s);
    await store.logSync({
      at: Date.now(), ok: r.ok, reason: r.ok ? undefined : r.reason, ms: Date.now() - t0,
      pushed: r.ok ? r.pushed : 0, pulled: r.ok ? r.pulled : 0, downloaded: r.ok ? r.downloaded : 0,
    });
    return r;
  },
  async (r) => {
    describe(r);
    if (r.ok && (r.pulled || r.downloaded)) {
      await renderTopics();
      await Promise.all(mounts.map((m) => m.refresh()));
    }
  },
);
const syncNow = () => void runner.trigger().catch((e) => status(`Sync problem: ${e}`));
let syncTimer = 0;
const onLocalChange = () => { clearTimeout(syncTimer); syncTimer = window.setTimeout(syncNow, 3000); };
setInterval(syncNow, 60_000);
addEventListener("online", syncNow);
document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && syncNow());
$("sync").onclick = syncNow;

// ---- stats: the real numbers that replace the planning estimates
const statsDlg = $("statsdlg") as HTMLDialogElement;
$("stats").onclick = async () => {
  $("statstext").textContent = "Working...";
  statsDlg.showModal();
  const browser = await navigator.storage?.estimate?.();
  $("statstext").textContent = formatReport(await storageStats(store), summarizeLog(await store.getSyncLog()), browser);
};
$("statscopy").onclick = () => void navigator.clipboard?.writeText($("statstext").textContent ?? "");
$("statsclose").onclick = () => statsDlg.close();

// ---- settings
const dlg = $("settings") as HTMLDialogElement;
$("gear").onclick = () => {
  const s = getSyncSettings(localStorage);
  ($("url") as HTMLInputElement).value = s?.baseUrl ?? (role === "laptop" && location.protocol.startsWith("http") ? location.origin : "");
  ($("tok") as HTMLInputElement).value = s?.token ?? "";
  dlg.showModal();
};
$("save").onclick = () => {
  saveSyncSettings(localStorage, { baseUrl: ($("url") as HTMLInputElement).value, token: ($("tok") as HTMLInputElement).value });
  syncNow();
};

// ---- topics
async function renderTopics() {
  const el = $("topics");
  const topics = await topicSummaries(store);
  el.textContent = "";
  const sections = {} as Record<Folder, HTMLElement>;
  for (const [folder, label] of [["inbox", "Inbox"], ["main", "Main"]] as const) {
    const s = (sections[folder] = document.createElement("div"));
    s.className = "folder";
    s.innerHTML = `<h4>${label}</h4>`;
    s.ondragover = (e) => { e.preventDefault(); s.classList.add("over"); };
    s.ondragleave = (e) => { if (!s.contains(e.relatedTarget as Node | null)) s.classList.remove("over"); };
    s.ondrop = async (e) => {
      e.preventDefault();
      s.classList.remove("over");
      const id = e.dataTransfer?.getData("text/plain");
      if (!id) return;
      await store.moveTopic(id, folder);
      onLocalChange();
      await renderTopics();
    };
    el.appendChild(s);
  }
  for (const t of topics) {
    const d = document.createElement("div");
    d.className = "t" + (t.id === topicId ? " on" : "");
    d.innerHTML = `<span></span><small>${t.pageCount} handwritten page${t.pageCount === 1 ? "" : "s"}</small>`;
    d.firstElementChild!.textContent = t.title;
    d.onclick = () => void openTopic(t.id);
    d.draggable = true;
    d.ondragstart = (e) => e.dataTransfer?.setData("text/plain", t.id);
    sections[t.folder].appendChild(d);
  }
}
($("new") as HTMLInputElement).onkeydown = async (e) => {
  const input = e.target as HTMLInputElement;
  if (e.key !== "Enter" || !input.value.trim()) return;
  const t = await store.createTopic(input.value.trim());
  await store.ensureTextBlocks(t.id);
  input.value = "";
  onLocalChange();
  await openTopic(t.id);
};

async function openTopic(id: string) {
  await Promise.all(mounts.map((m) => m.destroy())); // saves anything still waiting to be written
  mounts = [];
  topicId = id;
  await renderTopics();
  const layout = getLayout(localStorage);
  $("main").innerHTML = `
    <div id="bar" class="${layout}">
      <span class="seg"><button data-l="side-by-side">Side by side</button><button data-l="tabs">Tabs</button></span>
      <span class="tabbtns seg"><button data-t="ink">Handwritten</button><button data-t="text">Typed</button><button data-t="files">Files</button></span>
    </div>
    <div id="panels" class="${layout}" data-tab="ink">
      <section data-p="ink"><h2>Handwritten</h2><div class="body" id="m-ink"></div></section>
      <section data-p="text"><h2>Typed</h2><div class="body" id="m-text"></div></section>
      <section data-p="files"><h2>Files</h2><div class="body" id="m-files"></div></section>
    </div>`;
  const panels = $("panels"), bar = $("bar");
  const mark = () => {
    bar.querySelectorAll<HTMLElement>("[data-l]").forEach((b) => b.classList.toggle("on", b.dataset.l === getLayout(localStorage)));
    bar.querySelectorAll<HTMLElement>("[data-t]").forEach((b) => b.classList.toggle("on", b.dataset.t === panels.dataset.tab));
  };
  bar.onclick = (e) => {
    const b = (e.target as HTMLElement).closest("button");
    if (!b) return;
    if (b.dataset.l) { setLayout(localStorage, b.dataset.l as Layout); panels.className = bar.className = b.dataset.l; }
    if (b.dataset.t) panels.dataset.tab = b.dataset.t;
    mark();
  };
  mark();
  mounts = await Promise.all([
    mountInk($("m-ink"), store, id, { editable: role === "tablet", onLocalChange }),
    mountText($("m-text"), store, id, role, onLocalChange),
    mountFiles($("m-files"), store, id, role, onLocalChange),
  ]);
}

addEventListener("pagehide", () => void Promise.all(mounts.map((m) => m.destroy())));
void navigator.storage?.persist?.(); // ask the browser not to evict our data when the tablet runs low on space
await renderTopics();
if (!getSyncSettings(localStorage) && role === "laptop" && location.protocol.startsWith("http")) $("gear").click();
syncNow();
