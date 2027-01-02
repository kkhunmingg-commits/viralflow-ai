import "server-only";
/**
 * 2 Jan 2027 (Lucky: the phone works with the PC off): the phone state files are changed by more than the PC (the phone server,
 * deploy/phone-server). Then the PC's disk and memory no longer know every change: locks and a phone's "nothing new" go
 * through the database (20270102120000_phone_server.sql). Off unless set, on every copy at the same time.
 */
export const sharedState = () => process.env.VF_SHARED_STATE === "1";
/** The files both change. */
export const sharedFile = (path: string) => /^owner\/[^/]+\/(phone-plans\.json|phone-tokens\.json|phone-practice\/)/.test(path);
