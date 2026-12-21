// The black screen: players see black over a scene until the GM shows it (with its title card).
// The GM's one button shows or hides the current scene; a room setting decides whether a newly
// opened scene starts on black or shown. The shown/hidden choice lives in the room, keyed by an
// id each scene is given, so it only ever applies to the scene it was made for.
import OBR from "@owlbear-rodeo/sdk";

export const VEIL_ID = "com.abelon.scene/veil";
export const VEIL_LIFT = "com.abelon.scene/veil-lift"; // local: show the black, or lift it (with the card)
export const VEIL_HELLO = "com.abelon.scene/veil-hello"; // local: the overlay asking what to show
export const SCENE_ID_KEY = "com.abelon.scene/id"; // scene: a stable id we give each scene
export const SHOWN_KEY = "com.abelon.scene/shown"; // room: the GM's choice for one scene
export const OPEN_SHOWN_KEY = "com.abelon.scene/open-shown"; // room: true = new scenes open shown, not on black

export interface Shown {
  scene: string;
  shown: boolean;
  at: number;
}

export interface VeilMsg {
  show: boolean;
  /** lifting with the scene's title card */
  title?: string;
  sub?: string;
}

export interface VeilState {
  /** players see black */
  held: boolean;
  /** scenes start on black unless the GM shows them */
  opensOnBlack: boolean;
  sceneId?: string;
}

/** whether players see black over the current scene, ignoring choices from an earlier visit */
export function heldFor(id: string | undefined, rec: Shown | undefined, opensOnBlack: boolean) {
  if (id && rec?.scene === id) return !rec.shown;
  return opensOnBlack;
}

export async function veilState(): Promise<VeilState> {
  const room = await OBR.room.getMetadata();
  const opensOnBlack = !room[OPEN_SHOWN_KEY];
  if (!(await OBR.scene.isReady())) return { held: true, opensOnBlack };
  const scene = await OBR.scene.getMetadata();
  const sceneId = scene[SCENE_ID_KEY] as string | undefined;
  return { held: heldFor(sceneId, shownRec(scene, room), opensOnBlack), opensOnBlack, sceneId };
}

/** the current scene's id, giving it one if it hasn't got one yet */
export async function sceneId(): Promise<string> {
  let id = (await OBR.scene.getMetadata())[SCENE_ID_KEY] as string | undefined;
  if (!id) {
    id = crypto.randomUUID();
    await OBR.scene.setMetadata({ [SCENE_ID_KEY]: id });
  }
  return id;
}

/** the GM's choice: kept on the scene (the room's storage can fill up), older rooms on the room */
export function shownRec(scene: Record<string, unknown>, room: Record<string, unknown>): Shown | undefined {
  return (scene[SHOWN_KEY] ?? room[SHOWN_KEY]) as Shown | undefined;
}

/** show (true) or hide (false) the current scene from players */
export async function setShown(shown: boolean) {
  const id = await sceneId();
  await OBR.scene.setMetadata({ [SHOWN_KEY]: { scene: id, shown, at: Date.now() } satisfies Shown });
}

/** forget the GM's choice for the scene, so the room's default applies again */
export async function clearShown() {
  await OBR.scene.setMetadata({ [SHOWN_KEY]: undefined });
  try {
    await OBR.room.setMetadata({ [SHOWN_KEY]: undefined });
  } catch { /* room storage full */ }
}
