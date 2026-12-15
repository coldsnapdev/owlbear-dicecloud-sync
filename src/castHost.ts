// The cast in Owlbear (GM only): the right-click menu for who a token is and whether the
// players see their name, and a gold real-name tag over every disguised token that only the
// GM's own screen shows.
import OBR, { buildLabel, type Item } from "@owlbear-rodeo/sdk";
import { BUILD } from "./build";
import { applyDisplayName, baseName, CAST_LINK_KEY, clearMatch, enforceKnown, genericNames, hideFor, linkedPerson, linkTokens, loadCast, mirrorExtras, mirrorKnown, NAMER_KEY, nextPlaceholder, search, setHidden, setKnown, type NamerData, type Person } from "./cast";
import { getMappings } from "./config";
import { PICKER_ID } from "./castPicker.ids";

function openPicker(ids: string[]) {
  return OBR.modal.open({
    id: PICKER_ID,
    url: new URL(`cast-picker.html?v=${BUILD}&items=${encodeURIComponent(ids.join(","))}`, location.href).href,
    width: 460,
    height: 600,
  });
}

function menus() {
  const icon = new URL("icons/cast.svg", location.href).href;
  OBR.contextMenu.create({
    id: "com.abelon.cast/this-is",
    icons: [{ icon, label: "This is…", filter: { roles: ["GM"], every: [{ key: "layer", value: "CHARACTER" }] } }],
    onClick: (ctx) => openPicker(ctx.items.map((i) => i.id)),
  });
  OBR.contextMenu.create({
    id: "com.abelon.cast/hide",
    icons: [{ icon, label: "Hide name", filter: { roles: ["GM"], every: [{ key: "layer", value: "CHARACTER" }, { key: ["metadata", NAMER_KEY, "hidden"], value: true, operator: "!=" }] } }],
    onClick: async (ctx) => {
      // already linked (or set up by the old Namer): just hide. Otherwise the token's own name
      // decides who it is, if it clearly means one person; if not, ask.
      const known = ctx.items.filter((i) => i.metadata[NAMER_KEY]);
      if (known.length) await setHidden(known.map((i) => i.id), true);
      const rest = ctx.items.filter((i) => !i.metadata[NAMER_KEY]);
      if (!rest.length) return;
      const { people } = await loadCast();
      const unsure: Item[] = [];
      for (const it of rest) {
        const p = clearMatch(people, it.name);
        if (p) {
          await linkTokens([it.id], p, true);
          await setKnown({ [p.id]: false });
        } else unsure.push(it);
      }
      if (unsure.length) await openPicker(unsure.map((i) => i.id));
    },
  });
  OBR.contextMenu.create({
    id: "com.abelon.cast/reveal",
    icons: [{ icon, label: "Reveal name", filter: { roles: ["GM"], every: [{ key: ["metadata", NAMER_KEY, "hidden"], value: true }] } }],
    onClick: (ctx) => setHidden(ctx.items.map((i) => i.id), false),
  });
}

// --- The GM's real-name tags ---------------------------------------------------------------
// Local items: drawn on this screen only, never in the scene the players load.
const TAG_KEY = "com.abelon.cast/tag";
let tagBusy = false;
let tagAgain = false;
async function drawTags() {
  if (tagBusy) {
    tagAgain = true;
    return;
  }
  tagBusy = true;
  try {
    if (!(await OBR.scene.isReady())) return;
    const [items, mine, dpi] = await Promise.all([OBR.scene.items.getItems((i) => i.layer === "CHARACTER"), OBR.scene.local.getItems((i) => !!i.metadata[TAG_KEY]), OBR.scene.grid.getDpi()]);
    // gold: a disguised token's real name. Grey: a token that isn't anyone in the cast yet,
    // either because its name could mean several people or because nobody matches.
    const [{ people }, maps, generic] = await Promise.all([loadCast().catch(() => ({ people: [] as Person[] })), getMappings().catch(() => []), genericNames()]);
    const party = new Set(maps.map((m) => m.itemId));
    // a party member is never disguised: if one still carries a Namer placeholder (linked to
    // their sheet before that rule existed), put their real name back and forget the disguise
    const disguised = items.filter((i) => party.has(i.id) && i.metadata[NAMER_KEY]);
    if (disguised.length) {
      await OBR.scene.items.updateItems(
        disguised.map((i) => i.id),
        (its) => {
          for (const x of its) {
            const d = x.metadata[NAMER_KEY] as NamerData | undefined;
            delete x.metadata[NAMER_KEY];
            if (d?.realName) applyDisplayName(x, d.realName);
          }
        },
      );
      return; // the item change re-runs the tags
    }
    // a creature ("Rot Dreg 3") is never disguised: one carrying a Namer disguise (a copy of a
    // token that once was someone) gets its creature name back and loses the link
    const creatures = items.filter((i) => {
      if (party.has(i.id) || !(i.metadata[NAMER_KEY] || i.metadata[CAST_LINK_KEY])) return false;
      const d = i.metadata[NAMER_KEY] as NamerData | undefined;
      return generic.has(baseName(i.name)) || (!!d?.realName && generic.has(baseName(d.realName)));
    });
    if (creatures.length) {
      await OBR.scene.items.updateItems(
        creatures.map((i) => i.id),
        (its) => {
          for (const x of its) {
            const d = x.metadata[NAMER_KEY] as NamerData | undefined;
            delete x.metadata[NAMER_KEY];
            delete x.metadata[CAST_LINK_KEY];
            if (!generic.has(baseName(x.name)) && d?.realName) applyDisplayName(x, d.realName);
          }
        },
      );
      return;
    }
    // every token of a person the party knows shows their name; everyone else stays hidden
    if (await enforceKnown(party)) return;
    const tags: { t: Item; text: string; unsure: boolean }[] = [];
    for (const i of items) {
      if (party.has(i.id)) continue; // party members are never in the cast
      const d = i.metadata[NAMER_KEY] as NamerData | undefined;
      if (d?.hidden && d.realName) {
        tags.push({ t: i, text: d.realName, unsure: false });
        continue;
      }
      if (d || linkedPerson(people, i)) continue;
      const base = i.name.replace(/\s*\d+$/, "").trim().toLowerCase();
      if (!base || generic.has(base)) continue; // creatures and generic stat blocks aren't people
      const hits = search(people, i.name).filter((p) => [p.name, ...(p.aka ?? [])].some((n) => n.toLowerCase() === base));
      tags.push({ t: i, text: hits.length > 1 ? `Which ${i.name.replace(/\s*\d+$/, "")}? (${hits.length})` : "Not in the cast", unsure: true });
    }
    const keep = new Set<string>();
    const add: Item[] = [];
    for (const { t, text: real, unsure } of tags) {
      const b = await OBR.scene.items.getItemBounds([t.id]);
      const at = { x: Math.round(b.center.x), y: Math.round(b.min.y + dpi * 0.04) };
      const sig = JSON.stringify([2, real, unsure, at, Math.round(dpi)]); // 2: the smaller size
      const have = mine.find((m) => (m.metadata[TAG_KEY] as { parent: string; sig: string }).parent === t.id && (m.metadata[TAG_KEY] as { sig: string }).sig === sig);
      if (have) {
        keep.add(have.id);
        continue;
      }
      add.push(
        buildLabel()
          .plainText(real)
          .position(at)
          .pointerDirection("DOWN")
          .pointerWidth(Math.round(dpi * 0.06))
          .pointerHeight(Math.round(dpi * 0.03))
          .fontWeight(600)
          .fontSize(Math.max(8, Math.round(dpi * 0.085)))
          .padding(Math.round(dpi * 0.025))
          .cornerRadius(Math.round(dpi * 0.04))
          .fillColor(unsure ? "#efe3c8" : "#1b140c")
          .backgroundColor(unsure ? "#4a4038" : "#e2c27f")
          .backgroundOpacity(unsure ? 0.85 : 0.92)
          .attachedTo(t.id)
          .disableAttachmentBehavior(["ROTATION", "SCALE", "COPY"])
          .layer("POPOVER")
          .locked(true)
          .disableHit(true)
          .metadata({ [TAG_KEY]: { parent: t.id, sig } })
          .build(),
      );
    }
    const stale = mine.filter((m) => !keep.has(m.id)).map((m) => m.id);
    if (stale.length) await OBR.scene.local.deleteItems(stale);
    if (add.length) await OBR.scene.local.addItems(add);
  } catch (err) {
    console.warn("[abelon] real-name tags:", err);
  } finally {
    tagBusy = false;
    if (tagAgain) {
      tagAgain = false;
      void drawTags();
    }
  }
}

// --- Linking as you go ------------------------------------------------------------------------
// A token dropped into the scene, or renamed, whose name clearly means one person in the cast
// (a full name, or a short name only one person has) is linked to them and its name hidden,
// straight away. Tokens already in the scene when it loads are left for "Set up all". The party
// (anyone linked to a DiceCloud sheet) is never touched. Undo: Reveal name, or This is….
const seenNames = new Map<string, string>();
let primed = false;
let autoBusy = false;
async function autoLink() {
  if (autoBusy) return;
  autoBusy = true;
  try {
    if (!(await OBR.scene.isReady())) return;
    const items = await OBR.scene.items.getItems((i) => i.layer === "CHARACTER");
    const changed: Item[] = [];
    const copies: Item[] = [];
    const creatureCopies: Item[] = [];
    const generic = await genericNames();
    for (const it of items) {
      const before = seenNames.get(it.id);
      seenNames.set(it.id, it.name);
      if (!primed || before === it.name) continue;
      const d = it.metadata[NAMER_KEY] as NamerData | undefined;
      // a copy of a disguised token arrives with the same placeholder: give it the next number
      if (before === undefined && d && items.some((o) => o.id !== it.id && (o.metadata[NAMER_KEY] as NamerData | undefined)?.placeholder === d.placeholder)) {
        copies.push(it);
        continue;
      }
      // a copy of a creature ("Rot Dreg 1" pasted again) gets the next free number
      if (before === undefined && !d && generic.has(baseName(it.name)) && items.some((o) => o.id !== it.id && o.name === it.name)) {
        creatureCopies.push(it);
        continue;
      }
      // our own name changes (to the placeholder or back to the real name) aren't renames
      if (d && (it.name === d.placeholder || it.name === d.realName)) continue;
      changed.push(it);
    }
    for (const id of [...seenNames.keys()]) if (!items.some((i) => i.id === id)) seenNames.delete(id);
    primed = true;
    for (const it of copies) {
      const d = it.metadata[NAMER_KEY] as NamerData;
      const [gender, ...rest] = d.placeholder.replace(/\s*\d+$/, "").split(" ");
      const next = await nextPlaceholder({ gender, species: rest.join(" ") || null });
      await OBR.scene.items.updateItems([it.id], (its) => {
        for (const x of its) {
          x.metadata[NAMER_KEY] = { ...d, placeholder: next };
          if (d.hidden) applyDisplayName(x, next);
        }
      });
    }
    for (const it of creatureCopies) {
      const base = it.name.replace(/\s*\d+$/, "").trim();
      const all = await OBR.scene.items.getItems((i) => i.layer === "CHARACTER");
      const used = new Set(all.filter((o) => o.id !== it.id && baseName(o.name) === base.toLowerCase()).map((o) => Number(o.name.match(/(\d+)$/)?.[1] ?? 1)));
      let n = 1;
      while (used.has(n)) n++;
      seenNames.set(it.id, `${base} ${n}`);
      await OBR.scene.items.updateItems([it.id], (its) => {
        for (const x of its) applyDisplayName(x, `${base} ${n}`);
      });
    }
    if (!changed.length) return;
    const party = new Set((await getMappings()).map((m) => m.itemId));
    const { people } = await loadCast();
    for (const it of changed) {
      if (party.has(it.id)) continue;
      const p = clearMatch(people, it.name);
      if (!p) continue;
      await linkTokens([it.id], p, await hideFor(p));
    }
  } catch (err) {
    console.warn("[abelon] linking tokens as you go:", err);
  } finally {
    autoBusy = false;
  }
}

let started = false;
export async function startCastHost() {
  if (started) return;
  started = true;
  if ((await OBR.player.getRole()) !== "GM") return;
  menus();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let linkTimer: ReturnType<typeof setTimeout> | undefined;
  const soon = () => {
    clearTimeout(timer);
    timer = setTimeout(() => void drawTags(), 200);
    clearTimeout(linkTimer);
    linkTimer = setTimeout(() => void autoLink(), 500); // after a drag or a rename settles
  };
  let listening = false;
  const hook = async () => {
    if (!(await OBR.scene.isReady())) return;
    if (!listening) {
      listening = true;
      OBR.scene.items.onChange(soon);
      OBR.room.onMetadataChange(soon); // who the party knows changed somewhere else
    }
    soon();
  };
  OBR.scene.onReadyChange((ready) => {
    // a new scene: what's already in it is a snapshot, not something just dropped in
    seenNames.clear();
    primed = false;
    if (ready) void hook();
  });
  void hook();
  // anyone carried over from the old Namer's room list shows up on the manual's Cast page
  mirrorExtras().catch(() => {});
  mirrorKnown().catch(() => {});
}
