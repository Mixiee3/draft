// The language of the app: the system's when Draft has it, else English. The build puts $T and $EN into every file (scripts/i18n).
import messages from "draft:messages";
import { makeTranslator } from "../core/translate.js";

const wanted = navigator.language.slice(0, 2).toLowerCase();
export const language = Object.hasOwn(messages, wanted) ? wanted : "en";
export const $EN = language === "en";
const translator = makeTranslator(language, messages[language] ?? {});
export const $T = translator.text;
/** For English text that was made elsewhere, such as an error from the main process. */
export const translated = $EN ? (said) => said : translator.message;
/** Why something failed, without what Electron puts before an error of the main process. */
export const reasonOf = (e) => translated(e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ""));
/** English has a text of its own for one; in a translation the other one holds every plural. */
export const plural = (n, one, other) => (n === 1 && $EN ? one : other);
export const locale = $EN ? null : navigator.language;
