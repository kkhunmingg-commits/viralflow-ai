/**
 * 14 Dec (Lucky: "every clip goes on the drive of the computer that made it, so the server never fills up"): the PC
 * worker serves its clip library on this computer only (127.0.0.1). A page opened on that computer plays a clip from
 * there once its cloud copy is gone. Chrome may ask once to let the site reach "apps on this device".
 */
export const LOCAL_CLIP_PORT = 47391;
export const localClipUrl = (clipId: string) => `http://127.0.0.1:${LOCAL_CLIP_PORT}/clip/${clipId}`;
