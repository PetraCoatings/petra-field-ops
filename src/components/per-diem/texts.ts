import en from "../../../messages/en.json";
import es from "../../../messages/es.json";

/**
 * The sign screen can be switched to the other language by the person
 * signing, whatever language the giver's phone is set to. (The app otherwise
 * loads one language at a time.)
 */
export type SignTexts = { en: typeof en.perDiem.sign; es: typeof en.perDiem.sign };
export const signTexts = (): SignTexts => ({ en: en.perDiem.sign, es: es.perDiem.sign });
