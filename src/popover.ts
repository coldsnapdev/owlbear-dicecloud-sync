import { BUILD, BUILD_NOTE } from "./build";
import { liveBuild, refreshPages, REFRESH_CHANNEL } from "./refresh";
import { LINK_STATUS_KEY, LIVE_STATUS_KEY, RELAY_STATUS_KEY } from "./live";
import { applyDisplayName, baseName, clearMatch, genericNames, hideFor, linkedPerson, linkTokens, loadCast, NAMER_KEY, setHidden, type NamerData } from "./cast";
import { CARD_CHANNEL, CARD_KEY, type CardMeta } from "./cardShared";
import { FX_OFF_KEY, FX_PREVIEW_KEY } from "./fxShared";
import { CLOCK_HIDE_KEY } from "./clock";
import { OPEN_SHOWN_KEY, setShown, veilState } from "./veilShared";
import OBR, { type Item } from "@owlbear-rodeo/sdk";
import {
  diceCloudLogin,
  fetchCreatureStats,
  fetchCompanionStats,
  parseCreatureId,
  type DiceCloudSession,
} from "./dicecloud";
import { isForgeUnit, readForgeStats } from "./forge";
import { getGitHubToken, getMailboxStatus, setGitHubToken } from "./mailbox";
import { addPartyToScene, getParty, removeFromParty, roomBytes, saveParty } from "./party";
import { saveInventories, inventoryReport } from "./inventory";
import {
  getCharacterLinks,
  getMappings,
  getStoredCredentials,
  ignoreItemName,
  isNameIgnored,
  reconcileMappings,
  removeMapping,
  setStoredCredentials,
  unignoreItemName,
  upsertMapping,
  type CharacterLink,
  type Mapping,
} from "./config";

const app = document.getElementById("app")!;

app.innerHTML = `
  <header class="top">
    <h1>DM Panel Set-up</h1>
    <span class="build">build ${BUILD} <span id="newer"></span><button id="update" class="secondary mini" type="button" title="Fetch the newest version of the extension and reload it, for you and the players">⟳ Update</button></span>
  </header>
  <div class="open-row">
    <button id="dm-panel-link" type="button">Open DM panel ↗</button>
    <span id="relay-status" class="status"></span>
  </div>

  <section class="block">
    <h2>Party</h2>
    <div class="row party-row"><button id="party-add" type="button">Add party to scene</button><button id="party-save" class="secondary" type="button" title="Make the sheet-linked tokens in this scene the whole party">Save party from this scene</button><span id="party-status" class="status"></span></div>
    <div class="party-members" id="party-members"></div>
    <div id="mapping-list">Loading tokens…</div>
    <div id="ignored-list"></div>
  </section>

  <section class="block">
    <h2>Names</h2>
    <div class="row party-row"><button id="names-setup" type="button" title="Link every unlinked token whose name clearly means someone in the cast, and hide its name">Set up all</button><button id="names-hide" class="secondary" type="button">Hide all</button><button id="names-reveal" class="secondary" type="button">Reveal all</button></div>
    <div class="status" id="names-status"></div>
  </section>

  <section class="block">
    <h2>Scene</h2>
    <div class="row party-row"><button id="veil-btn" type="button">Show scene to players</button><span class="status" id="veil-status"></span></div>
    <div class="row"><input id="card-title" type="text" placeholder="Title card, e.g. The Shallow Tuber" /></div>
    <div class="row"><input id="card-time" type="text" placeholder="Time of day (blank: from the clock)" /><label class="hint"><input id="card-date" type="checkbox" checked /> Date &amp; time</label></div>
    <div class="row party-row"><button id="card-save" type="button">Save</button><button id="card-show" class="secondary" type="button">Show everyone now</button><span class="status" id="card-status"></span></div>
    <div class="row party-row"><label class="hint"><input id="fx-on" type="checkbox" /> Screen effects for players</label><label class="hint"><input id="fx-preview" type="checkbox" /> Feel the selected token's</label></div>
    <div class="row party-row"><label class="hint"><input id="clock-on" type="checkbox" /> Clock on screen out of combat</label></div>
  </section>

  <details class="settings">
    <summary>Settings</summary>
    <div class="set">
      <h3>Scenes</h3>
      <label class="hint"><input id="veil-on" type="checkbox" checked /> New scenes open on black for players</label>
    </div>
    <div class="set">
      <h3>Party inventories</h3>
      <div class="row"><button id="inv-save" type="button">Save snapshot</button><span id="inv-status" class="status"></span></div>
    </div>
    <div class="set">
      <h3>Room data</h3>
      <div class="status" id="room-bytes"></div>
      <div class="hint" id="room-keys"></div>
    </div>
    <div class="set">
      <h3>DiceCloud login</h3>
      <input id="username" type="text" placeholder="Username or email" autocomplete="off" />
      <input id="password" type="password" placeholder="Password" autocomplete="off" />
      <div class="row"><button id="save-creds">Save &amp; test</button><span id="creds-status" class="status"></span></div>
    </div>
    <div class="set">
      <h3>GitHub token</h3>
      <input id="gh-token" type="password" placeholder="GitHub token" autocomplete="off" />
      <div class="row"><button id="save-gh-token">Save</button><span id="gh-status" class="status"></span></div>
      <p id="live-status" class="hint"></p>
    </div>
    <div id="debug-list"></div>
  </details>

  <p class="hint foot">build ${BUILD} — ${BUILD_NOTE}</p>
`;

// party list: save the sheet-linked tokens here as the party; drop them into any scene
const partyStatus = document.getElementById("party-status")!;
async function showParty() {
  const party = await getParty();
  partyStatus.textContent = party.length ? "" : "No party saved yet";
  const box = document.getElementById("party-members")!;
  box.innerHTML = party
    .map((m) => `<span class="member">${m.name.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)}<button type="button" class="member-x" title="Remove from the party" data-name="${encodeURIComponent(m.name)}">×</button></span>`)
    .join("");
}
document.getElementById("party-members")!.addEventListener("click", async (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>(".member-x");
  if (!b) return;
  await removeFromParty(decodeURIComponent(b.dataset.name!));
  await showParty();
});
document.getElementById("party-save")!.addEventListener("click", async () => {
  partyStatus.textContent = "Saving…";
  partyStatus.className = "status";
  try {
    const linked = new Set((await getMappings()).filter((m) => !m.companion).map((m) => m.itemId));
    const items = (await OBR.scene.items.getItems()).filter((i) => linked.has(i.id));
    if (!items.length) {
      partyStatus.textContent = "No sheet-linked tokens in this scene";
      return;
    }
    const n = await saveParty(items);
    partyStatus.textContent = `Saved ${n} as the party`;
    partyStatus.className = "status ok";
    await showParty();
    setTimeout(() => (partyStatus.textContent = ""), 2500);
  } catch (err) {
    console.error("[abelon] save party:", err);
    const kb = (await roomBytes().catch(() => 0)) / 1024;
    partyStatus.textContent = `Couldn't save: ${err instanceof Error ? err.message : String(err)}${kb ? ` (room data ${kb.toFixed(1)} of 16 KB)` : ""}`;
    partyStatus.className = "status error";
  }
});
// --- Scene: the title card and screen effects ----------------------------------------------
async function loadSceneBits() {
  const roomMeta = await OBR.room.getMetadata();
  (document.getElementById("clock-on") as HTMLInputElement).checked = !roomMeta[CLOCK_HIDE_KEY];
  const fxOff = !!roomMeta[FX_OFF_KEY];
  (document.getElementById("fx-on") as HTMLInputElement).checked = !fxOff;
  try {
    (document.getElementById("fx-preview") as HTMLInputElement).checked = localStorage.getItem(FX_PREVIEW_KEY) === "1";
  } catch { /* no storage */ }
  if (!(await OBR.scene.isReady())) return;
  const c = (await OBR.scene.getMetadata())[CARD_KEY] as CardMeta | undefined;
  (document.getElementById("card-title") as HTMLInputElement).value = c?.title ?? "";
  (document.getElementById("card-time") as HTMLInputElement).value = c?.time ?? "";
  (document.getElementById("card-date") as HTMLInputElement).checked = c ? !!c.date : true;
}
// --- Party inventories: a snapshot to GitHub for prep -----------------------------------------
document.getElementById("inv-save")!.addEventListener("click", async () => {
  const btn = document.getElementById("inv-save") as HTMLButtonElement;
  const st = document.getElementById("inv-status")!;
  btn.disabled = true;
  st.textContent = "Saving…";
  st.className = "status";
  try {
    const creds = getStoredCredentials();
    if (!creds) throw new Error("no DiceCloud login saved");
    const session = await diceCloudLogin(creds.usernameOrEmail, creds.password);
    const n = await saveInventories(session.token);
    st.textContent = n ? `Saved: ${n} characters` : inventoryReport();
    st.className = `status ${n ? "ok" : "error"}`;
  } catch (e) {
    st.textContent = "Couldn't save: " + String((e as Error)?.message ?? e);
    st.className = "status error";
  } finally {
    btn.disabled = false;
  }
});
// --- Room data: Owlbear allows 16 KB shared across every extension in the room -----------------
async function showRoomBytes() {
  const meta = await OBR.room.getMetadata();
  const size = (v: unknown) => new Blob([JSON.stringify(v)]).size;
  const total = size(meta);
  const st = document.getElementById("room-bytes")!;
  st.textContent = `${(total / 1024).toFixed(1)} of 16 KB`;
  st.className = `status ${total > 14 * 1024 ? "error" : "ok"}`;
  const rows = Object.entries(meta).map(([k, v]) => [k, size(v) + k.length + 4] as const).sort((a, b) => b[1] - a[1]).slice(0, 8);
  document.getElementById("room-keys")!.innerHTML = rows.map(([k, n]) => `${k.replace(/</g, "&lt;")}: ${(n / 1024).toFixed(1)} KB`).join("<br>");
}
OBR.onReady(() => {
  void showRoomBytes();
  OBR.room.onMetadataChange(() => void showRoomBytes());
  void loadSceneBits();
  void showVeil();
  OBR.scene.onReadyChange(() => {
    void loadSceneBits();
    void showVeil();
  });
  OBR.room.onMetadataChange(() => void showVeil());
});

// --- Scene: the black screen players wait behind until the reveal ------------------------
const veilBtn = document.getElementById("veil-btn") as HTMLButtonElement;
const veilOn = document.getElementById("veil-on") as HTMLInputElement;
async function showVeil() {
  const ready = await OBR.scene.isReady();
  const v = await veilState();
  veilOn.checked = v.opensOnBlack;
  veilBtn.disabled = !ready;
  const st = document.getElementById("veil-status")!;
  if (!ready) {
    st.textContent = "";
    return;
  }
  veilBtn.textContent = v.held ? "Show scene to players" : "Hide scene from players";
  veilBtn.className = v.held ? "" : "secondary";
  st.textContent = v.held ? "Players see black." : "Players can see the scene.";
  st.className = `status ${v.held ? "error" : "ok"}`;
}
veilBtn.addEventListener("click", async () => {
  veilBtn.disabled = true;
  try {
    await setShown((await veilState()).held);
    setTimeout(showVeil, 150);
  } catch (e) {
    const st = document.getElementById("veil-status")!;
    st.textContent = "Couldn't save: " + String((e as Error)?.message ?? e);
    st.className = "status error";
    veilBtn.disabled = false;
  }
});
veilOn.addEventListener("change", async () => {
  await OBR.room.setMetadata({ [OPEN_SHOWN_KEY]: veilOn.checked ? undefined : true });
  setTimeout(showVeil, 150);
});
const cardNow = (): CardMeta => ({
  title: (document.getElementById("card-title") as HTMLInputElement).value.trim(),
  time: (document.getElementById("card-time") as HTMLInputElement).value.trim() || undefined,
  date: (document.getElementById("card-date") as HTMLInputElement).checked,
});
const cardSay = (t: string, tone = "") => {
  const el = document.getElementById("card-status")!;
  el.textContent = t;
  el.className = `status ${tone}`;
};
document.getElementById("card-save")!.addEventListener("click", async () => {
  if (!(await OBR.scene.isReady())) return cardSay("Open a scene first.", "error");
  const c = cardNow();
  await OBR.scene.setMetadata({ [CARD_KEY]: c.title ? c : undefined });
  cardSay(c.title ? "Saved: plays when this scene loads." : "Cleared.", "ok");
});
document.getElementById("card-show")!.addEventListener("click", async () => {
  const c = cardNow();
  if (!c.title) return cardSay("Give it a title first.", "error");
  await OBR.broadcast.sendMessage(CARD_CHANNEL, c, { destination: "ALL" });
  cardSay("Showing.", "ok");
});
document.getElementById("clock-on")!.addEventListener("change", async (e) => {
  await OBR.room.setMetadata({ [CLOCK_HIDE_KEY]: (e.target as HTMLInputElement).checked ? undefined : true });
});
document.getElementById("fx-on")!.addEventListener("change", async (e) => {
  await OBR.room.setMetadata({ [FX_OFF_KEY]: (e.target as HTMLInputElement).checked ? undefined : true });
});
document.getElementById("fx-preview")!.addEventListener("change", (e) => {
  try {
    localStorage.setItem(FX_PREVIEW_KEY, (e.target as HTMLInputElement).checked ? "1" : "0");
  } catch { /* no storage */ }
  // the background listens for player changes: nudge it by re-setting the selection
  void OBR.player.getSelection().then((sel) => (sel?.length ? OBR.player.select(sel) : undefined));
});

// --- Names: the old Namer's bulk buttons --------------------------------------------------
// The party never gets a placeholder: anyone linked to a DiceCloud sheet is skipped.
async function namesTargets() {
  const [items, maps] = await Promise.all([OBR.scene.items.getItems((i) => i.layer === "CHARACTER"), getMappings()]);
  const party = new Set(maps.map((m) => m.itemId));
  return items.filter((i) => !party.has(i.id));
}
function namesSay(text: string, tone = "") {
  const el = document.getElementById("names-status")!;
  el.textContent = text;
  el.className = `status ${tone}`;
}
document.getElementById("names-setup")!.addEventListener("click", async () => {
  try {
    const items = await namesTargets();
    const { people } = await loadCast(true);
    const generic = await genericNames();
    let linked = 0;
    const unsure: string[] = [];
    for (const it of items) {
      const d = it.metadata[NAMER_KEY] as NamerData | undefined;
      const known = linkedPerson(people, it);
      // already linked and set up: leave it; set up by the old Namer as a "Stranger": try again
      if (d && known && !d.placeholder.startsWith("Stranger")) continue;
      if (!known && generic.has(baseName(it.name))) continue; // a creature, not a person
      const p = known ?? clearMatch(people, d?.realName ?? it.name);
      if (!p) {
        unsure.push(d?.realName ?? it.name);
        continue;
      }
      await linkTokens([it.id], p, await hideFor(p));
      linked++;
    }
    namesSay(`${linked ? `Set up ${linked}.` : "Nothing new to set up."}${unsure.length ? ` Not sure who these are (right-click → This is…): ${[...new Set(unsure)].join(", ")}` : ""}`, unsure.length ? "" : "ok");
  } catch (err) {
    namesSay(`Couldn't: ${err instanceof Error ? err.message : String(err)}`, "error");
  }
});
for (const [id, hide] of [["names-hide", true], ["names-reveal", false]] as const) {
  document.getElementById(id)!.addEventListener("click", async () => {
    const items = (await namesTargets()).filter((i) => (i.metadata[NAMER_KEY] as NamerData | undefined)?.hidden === !hide);
    await setHidden(items.map((i) => i.id), hide);
    namesSay(items.length ? `${hide ? "Hid" : "Revealed"} ${items.length}.` : "Nothing to change.", "ok");
  });
}

document.getElementById("party-add")!.addEventListener("click", async () => {
  const n = await addPartyToScene();
  partyStatus.textContent = n ? `Added ${n}` : "Everyone's already here";
  setTimeout(showParty, 1500);
});

// Update: refresh the extension's pages past the cache, then reload every part of it,
// here and (via the broadcast) on every player's screen; the DM panel reloads too.
const updateBtn = document.getElementById("update") as HTMLButtonElement;
async function checkNewer() {
  const live = await liveBuild();
  const el = document.getElementById("newer")!;
  el.textContent = live && live > BUILD ? `→ ${live} ready` : "";
  updateBtn.classList.toggle("ready", !!live && live > BUILD);
}
updateBtn.addEventListener("click", async () => {
  updateBtn.disabled = true;
  updateBtn.textContent = "Updating…";
  await refreshPages();
  await OBR.broadcast.sendMessage(REFRESH_CHANNEL, { at: Date.now() }, { destination: "ALL" });
  setTimeout(() => location.replace(`index.html${location.search.replace(/([?&])v=\d+&?/, "$1").replace(/[?&]$/, "")}`), 300);
});

const usernameInput = document.getElementById("username") as HTMLInputElement;
const passwordInput = document.getElementById("password") as HTMLInputElement;
const credsStatus = document.getElementById("creds-status")!;
const mappingList = document.getElementById("mapping-list")!;
const ignoredList = document.getElementById("ignored-list")!;
const debugList = document.getElementById("debug-list")!;

const ghTokenInput = document.getElementById("gh-token") as HTMLInputElement;
const ghStatus = document.getElementById("gh-status")!;
// live roll channel, as reported by the background page (GM only)
const liveEl = document.getElementById("live-status")!;
// opened with window.open (not a plain link, which browsers now open without a back-reference)
// so the panel keeps a handle on this Owlbear tab and can message it directly
document.getElementById("dm-panel-link")!.addEventListener("click", () => {
  window.open(new URL(`dm-panel.html?v=${BUILD}`, location.href).href, "abelon-dm-panel");
});
const relayEl = document.getElementById("relay-status")!;
function renderRelay() {
  let st: { state?: string } = {};
  try { st = JSON.parse(localStorage.getItem(RELAY_STATUS_KEY) || "{}"); } catch { /* none yet */ }
  let link: { at?: number } = {};
  try { link = JSON.parse(localStorage.getItem(LINK_STATUS_KEY) || "{}"); } catch { /* none yet */ }
  relayEl.textContent = link.at && Date.now() - link.at < 15000
    ? "✓ Linked"
    : st.state === "connected" ? "✓ Linked (relay)" : "Not linked";
}
renderRelay();
setInterval(renderRelay, 2000);
function renderLive() {
  let st: { state?: string; code?: string } = {};
  try { st = JSON.parse(localStorage.getItem(LIVE_STATUS_KEY) || "{}"); } catch { /* none yet */ }
  liveEl.textContent = !st.code
    ? ""
    : st.state === "connected"
      ? `Backup roll channel ${st.code}: connected`
      : `Backup roll channel ${st.code}: ${st.state ?? "connecting"}…`;
}
renderLive();
setInterval(renderLive, 2000);

function renderMailboxStatus() {
  const token = getGitHubToken();
  const status = getMailboxStatus();
  if (!token) {
    ghStatus.textContent = "No token saved";
    ghStatus.className = "status error";
  } else if (status) {
    const time = new Date(status.at).toLocaleTimeString();
    ghStatus.textContent = status.ok ? `✓ Saved ${time}` : `Save failed ${time}: ${status.message}`;
    ghStatus.className = status.ok ? "status ok" : "status error";
  } else {
    ghStatus.textContent = "✓ Token saved";
    ghStatus.className = "status";
  }
}

document.getElementById("save-gh-token")!.addEventListener("click", () => {
  setGitHubToken(ghTokenInput.value.trim());
  ghTokenInput.value = "";
  ghTokenInput.placeholder = getGitHubToken() ? "•••••••• (saved)" : "GitHub token";
  renderMailboxStatus();
});

async function initCredentialsForm() {
  if (getGitHubToken()) ghTokenInput.placeholder = "•••••••• (saved)";
  renderMailboxStatus();
  setInterval(renderMailboxStatus, 5000);
  const stored = getStoredCredentials();
  if (stored) {
    usernameInput.value = stored.usernameOrEmail;
    passwordInput.placeholder = "•••••••• (saved)";
  }
}

document.getElementById("save-creds")!.addEventListener("click", async () => {
  const usernameOrEmail = usernameInput.value.trim();
  const password = passwordInput.value;
  if (!usernameOrEmail || !password) {
    credsStatus.textContent = "Enter a username/email and password.";
    credsStatus.className = "status error";
    return;
  }

  credsStatus.textContent = "Testing…";
  credsStatus.className = "status";
  try {
    cachedSession = await diceCloudLogin(usernameOrEmail, password);
    setStoredCredentials({ usernameOrEmail, password });
    credsStatus.textContent = "✓ Saved";
    credsStatus.className = "status ok";
  } catch (err) {
    console.error("[dicecloud-sync] credentials test failed:", err);
    credsStatus.textContent = err instanceof Error
      ? `Login request failed: ${err.message}`
      : "Login failed.";
    credsStatus.className = "status error";
  }
});

// Cache the DiceCloud session instead of re-hitting POST /api/login on every
// Save click / row render — besides being wasteful, doing that repeatedly in
// quick succession is a plausible way to trip a rate-limit or bot-protection
// layer in front of dicecloud.com.
let cachedSession: DiceCloudSession | undefined;

async function getSession(): Promise<DiceCloudSession | undefined> {
  const creds = getStoredCredentials();
  if (!creds) return undefined;
  if (cachedSession && new Date(cachedSession.tokenExpires).getTime() > Date.now() + 60_000) {
    return cachedSession;
  }
  cachedSession = await diceCloudLogin(creds.usernameOrEmail, creds.password);
  return cachedSession;
}

let itemChangeListenerAttached = false;

// tokens you've chosen to add to the party but haven't linked to a sheet yet
const pendingParty = new Set<string>();
let othersOpen = false;
async function renderMappings() {
  // Scene APIs throw if called before a scene is actually open/ready.
  const ready = await OBR.scene.isReady();
  if (!ready) {
    mappingList.innerHTML = `<p class="hint">Waiting for a scene to be open…</p>`;
    ignoredList.innerHTML = "";
    debugList.innerHTML = "";
    return;
  }

  if (!itemChangeListenerAttached) {
    itemChangeListenerAttached = true;
    OBR.scene.items.onChange(() => {
      renderMappings();
    });
  }

  let items: Item[];
  let mappings: Mapping[];
  let links: CharacterLink[];
  try {
    items = await OBR.scene.items.getItems();
    // Auto-attach any token whose name we already have a DiceCloud link
    // for (from another scene), then load that reconciled list.
    [mappings, links] = await Promise.all([reconcileMappings(items), getCharacterLinks()]);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error("[dicecloud-sync] failed to load scene items/mappings:", err);
    mappingList.innerHTML = `<p class="hint" style="color:#c0392b;">Couldn't load scene data: ${escapeHtml(message)}</p>`;
    ignoredList.innerHTML = "";
    debugList.innerHTML = "";
    return;
  }

  // tokens worth linking: anything Forge-style stats live on, or any character token (with
  // Forge switched off, a new character has no stats until it's linked)
  const allForgeItems = items.filter((item: Item) => isForgeUnit(item.metadata) || (item.type === "IMAGE" && item.layer === "CHARACTER"));
  renderDebugList(items, allForgeItems);
  void links;

  if (allForgeItems.length === 0) {
    mappingList.innerHTML = `<p class="hint">No character tokens in this scene.</p>`;
    ignoredList.innerHTML = "";
    return;
  }

  const mappingByItem = new Map<string, Mapping>(mappings.map((m) => [m.itemId, m]));
  // nobody is in the party by default: only tokens linked to a sheet, or ones you've just added
  for (const id of [...pendingParty]) if (mappingByItem.has(id) || !allForgeItems.some((i) => i.id === id)) pendingParty.delete(id);
  const partyItems = allForgeItems.filter((i) => mappingByItem.has(i.id) || pendingParty.has(i.id));
  const others = allForgeItems.filter((i) => !partyItems.includes(i)).sort((a, b) => a.name.localeCompare(b.name));
  renderOthers(others);

  mappingList.innerHTML = partyItems.length ? "" : "";
  for (const item of partyItems) {
    const existing = mappingByItem.get(item.id);
    const forgeStats = readForgeStats(item.metadata);

    const row = document.createElement("div");
    row.className = "mapping-row";
    row.innerHTML = `
      <div class="mapping-header">
        <strong>${escapeHtml(item.name)}</strong>
        <span class="hint">HP ${forgeStats.currentHP ?? "–"}/${forgeStats.maxHP ?? "–"}${
      forgeStats.tempHP && forgeStats.tempHP !== "0" ? ` +${forgeStats.tempHP}` : ""
    } · AC ${forgeStats.ac ?? "–"}</span>
      </div>
      <div class="row">
        <input type="text" class="creature-url" placeholder="DiceCloud sheet link" value="${escapeHtml(existing?.creatureId ?? "")}" />
        <button class="save-mapping">Save</button>
        <button class="ignore-item secondary" type="button" title="Not a party member: unlink it and move it back to Not in the party">Remove</button>
      </div>
      <div class="row">
        <label class="companion-toggle hint"><input type="checkbox" class="companion-checkbox" ${existing?.companion ? "checked" : ""} /> Companion</label>
        <span class="status"></span>
      </div>
    `;

    const input = row.querySelector(".creature-url") as HTMLInputElement;
    const companionCheckbox = row.querySelector(".companion-checkbox") as HTMLInputElement;
    const saveButton = row.querySelector(".save-mapping") as HTMLButtonElement;
    const ignoreButton = row.querySelector(".ignore-item") as HTMLButtonElement;
    const status = row.querySelector(".status") as HTMLSpanElement;

    saveButton.addEventListener("click", async () => {
      const creatureId = parseCreatureId(input.value);
      if (!creatureId) {
        if (existing) await removeMapping(item.id, item.name);
        status.textContent = "Cleared.";
        status.className = "status";
        return;
      }

      status.textContent = "Checking…";
      status.className = "status";

      let session: DiceCloudSession | undefined;
      try {
        session = await getSession();
      } catch (err) {
        console.error("[dicecloud-sync] login (from mapping save) failed:", err);
        status.textContent = err instanceof Error
          ? `Login request failed: ${err.message}`
          : "Login request failed.";
        status.className = "status error";
        return;
      }

      const companion = companionCheckbox.checked;
      try {
        const stats = companion
          ? await fetchCompanionStats(creatureId, session?.token)
          : await fetchCreatureStats(creatureId, session?.token);
        // a party member is never disguised: drop any Namer placeholder and show their real name
        let itemName = item.name;
        const namer = item.metadata[NAMER_KEY] as NamerData | undefined;
        if (namer) {
          itemName = namer.realName || stats.name || item.name;
          await OBR.scene.items.updateItems([item.id], (its) => {
            for (const x of its) {
              delete x.metadata[NAMER_KEY];
              applyDisplayName(x, itemName);
            }
          });
        }
        await upsertMapping({ itemId: item.id, itemName, creatureId, companion });
        status.textContent = `✓ ${stats.name ?? (companion ? "Companion" : "Linked")}`;
        status.className = "status ok";
      } catch (err) {
        console.error("[dicecloud-sync] fetch creature stats failed:", err);
        status.textContent = err instanceof Error
          ? `Sheet request failed: ${err.message}`
          : "Couldn't reach that sheet.";
        status.className = "status error";
      }
    });

    ignoreButton.addEventListener("click", async () => {
      pendingParty.delete(item.id);
      if (existing) await removeMapping(item.id, item.name);
      renderMappings();
    });
    if (pendingParty.has(item.id) && !existing) setTimeout(() => input.focus(), 0);

    mappingList.appendChild(row);
  }
}

// everyone who isn't in the party, folded away until you need them
function renderOthers(others: Item[]) {
  if (!others.length) {
    ignoredList.innerHTML = "";
    return;
  }
  ignoredList.innerHTML = `
    <details class="hidden-tokens" ${othersOpen ? "open" : ""}>
      <summary>Not in the party (${others.length})</summary>
      ${others.map((i) => `<div class="hidden-row" data-id="${escapeHtml(i.id)}"><span>${escapeHtml(i.name) || "(unnamed)"}</span><button class="add-party secondary" type="button">Add to party</button></div>`).join("")}
    </details>`;
  ignoredList.querySelector("details")!.addEventListener("toggle", (e) => (othersOpen = (e.currentTarget as HTMLDetailsElement).open));
  ignoredList.querySelectorAll<HTMLButtonElement>(".add-party").forEach((b) =>
    b.addEventListener("click", () => {
      pendingParty.add(b.closest<HTMLElement>(".hidden-row")!.dataset.id!);
      renderMappings();
    }),
  );
}

function renderIgnoredList(ignoredLinks: CharacterLink[]) {
  if (ignoredLinks.length === 0) {
    ignoredList.innerHTML = "";
    return;
  }

  const rows = ignoredLinks
    .map(
      (link) => `
        <div class="hidden-row" data-name="${escapeHtml(link.itemName)}">
          <span>${escapeHtml(link.itemName)}</span>
          <button class="unignore-item secondary" type="button">Restore</button>
        </div>
      `
    )
    .join("");

  ignoredList.innerHTML = `
    <details class="hidden-tokens">
      <summary>Skipped tokens (${ignoredLinks.length})</summary>
      ${rows}
    </details>
  `;

  ignoredList.querySelectorAll(".unignore-item").forEach((button) => {
    button.addEventListener("click", async (e) => {
      const row = (e.currentTarget as HTMLElement).closest(".hidden-row") as HTMLElement;
      const name = row.dataset.name!;
      await unignoreItemName(name);
      renderMappings();
    });
  });
}

// Always-on (not just on error) view of exactly what's in the scene right
// now and whether Forge has put its tracking metadata on each item yet.
// Forge only writes that metadata once IT starts tracking a token in a
// given scene — a token can look completely normal on the map and still be
// invisible to us until Forge has touched it there, which is the usual
// reason "the same" token isn't found after a scene change.
function renderDebugList(items: Item[], forgeItems: Item[]) {
  const forgeIds = new Set(forgeItems.map((i) => i.id));
  const rows = items
    .map((item) => {
      const tracked = forgeIds.has(item.id);
      const stats = tracked ? readForgeStats(item.metadata) : undefined;
      const tempNote = stats?.tempHP && stats.tempHP !== "0" ? ` (+${stats.tempHP} temp)` : "";
      const detail = tracked
        ? `HP ${stats?.currentHP ?? "–"}/${stats?.maxHP ?? "–"}${tempNote} · AC ${stats?.ac ?? "–"}`
        : "not in Forge";
      return `<div class="hidden-row"><span>${escapeHtml(item.name) || "(unnamed)"}</span><span class="hint">${detail}</span></div>`;
    })
    .join("");

  debugList.innerHTML = `
    <details class="hidden-tokens">
      <summary>Scene items (${items.length})</summary>
      ${rows || `<p class="hint">No items in this scene.</p>`}
    </details>
  `;
}

function escapeHtml(s: string): string {
  const div = document.createElement("div");
  div.textContent = s;
  return div.innerHTML;
}

OBR.onReady(async () => {
  // DM tools only: players get a one-line note in a small popover, and none of the set-up
  if ((await OBR.player.getRole()) !== "GM") {
    app.innerHTML = `<p class="hint" style="margin:0">Abelon DM tools — nothing to set up here.</p>`;
    await OBR.action.setHeight(48);
    return;
  }
  await initCredentialsForm();
  showParty().catch(() => {});
  checkNewer().catch(() => {});
  await renderMappings();
  // Covers both "no scene yet, one opens later" and "scene changes" — the
  // onChange listener itself only gets attached (once) inside
  // renderMappings, after we know a scene actually exists.
  OBR.scene.onReadyChange(() => {
    renderMappings();
  });
});
