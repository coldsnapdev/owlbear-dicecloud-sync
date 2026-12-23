// A snapshot of every linked PC's inventory, saved beside the roster on the combat-roster branch
// so the DM's prep can see what the party carries. GM only; needs the GitHub token.
import OBR from "@owlbear-rodeo/sdk";
import { fetchInventory, type InventoryItem } from "./dicecloud";
import { getCharacterLinks } from "./config";
import { BRANCH, REPO, encode, getGitHubToken, headers, readJson } from "./mailbox";

const URL_ = `https://api.github.com/repos/${REPO}/contents/inventories.json`;

interface Snapshot { savedAt: string; characters: { name: string; token: string; items: InventoryItem[] }[] }

let lastReport = "";
/** Why the last save wrote nothing, in a few words. */
export function inventoryReport(): string {
  return lastReport || "Nothing saved";
}

export async function saveInventories(dcToken: string): Promise<number> {
  const gh = getGitHubToken();
  if (!gh) return (lastReport = "No GitHub token saved", 0);
  if ((await OBR.player.getRole()) !== "GM") return (lastReport = "GM only", 0);
  const links = (await getCharacterLinks()).filter((l) => l.creatureId && !l.ignored && !l.companion);
  if (!links.length) return (lastReport = "No characters linked to DiceCloud", 0);
  const failed: string[] = [];
  const seen = new Set<string>();
  const characters: Snapshot["characters"] = [];
  for (const l of links) {
    if (seen.has(l.creatureId!)) continue;
    seen.add(l.creatureId!);
    try {
      const inv = await fetchInventory(l.creatureId!, dcToken);
      characters.push({ name: inv.name, token: l.itemName, items: inv.items });
    } catch (e) {
      console.warn("[abelon] couldn't read inventory for", l.itemName, e);
      failed.push(`${l.itemName}: ${String((e as Error)?.message ?? e)}`);
    }
  }
  if (!characters.length) return (lastReport = failed[0] ?? "No inventories read", 0);
  characters.sort((a, b) => a.name.localeCompare(b.name));
  const current = await readJson<Snapshot>(`${URL_}?ref=${BRANCH}`, gh);
  if (current && JSON.stringify(current.data.characters) === JSON.stringify(characters)) return characters.length;
  const body = JSON.stringify({ savedAt: new Date().toISOString(), characters } satisfies Snapshot, null, 1) + "\n";
  const r = await fetch(URL_, {
    method: "PUT",
    headers: { ...headers(gh), "Content-Type": "application/json" },
    body: JSON.stringify({ message: "Party inventories snapshot", branch: BRANCH, content: encode(body), ...(current ? { sha: current.sha } : {}) }),
  });
  if (!r.ok) throw new Error(`save ${r.status}`);
  return characters.length;
}
