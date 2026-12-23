// Reads an answer aloud with a voice installed on this computer; voices that need a network are never used.
import { getState, setState } from "../store.js";
import { toast } from "./feedback.js";

const VOICES_MS = 1500;
const set = (speaking) => setState((s) => ({ assistant: { ...s.assistant, speaking } }));

/** The list can arrive a moment after the first question for it. */
function localVoices() {
  const synth = window.speechSynthesis, here = () => synth.getVoices().filter((v) => v.localService);
  if (synth.getVoices().length) return Promise.resolve(here());
  return new Promise((resolve) => {
    const done = () => { clearTimeout(timer); synth.removeEventListener("voiceschanged", done); resolve(here()); };
    const timer = setTimeout(done, VOICES_MS);
    synth.addEventListener("voiceschanged", done);
  });
}
const voiceFor = (voices, wanted) => voices.find((v) => v.lang === wanted) ?? voices.find((v) => v.lang.slice(0, 2) === wanted.slice(0, 2)) ?? voices.find((v) => v.default) ?? voices[0];

export function stopSpeaking() {
  if (getState().assistant.speaking === null) return;
  set(null);
  window.speechSynthesis.cancel();
}
export async function readAloud({ id, text }) {
  if (getState().assistant.speaking === id) { stopSpeaking(); return; }
  stopSpeaking();
  const voice = voiceFor(await localVoices(), navigator.language);
  if (!voice) { toast(getState().platform === "linux" ? "No voice is installed. Install speech-dispatcher and a voice such as espeak-ng, then start Draft again." : "No voice is installed on this computer."); return; }
  const speech = new SpeechSynthesisUtterance(text.replace(/\[\d+\]/g, ""));
  const ended = () => { if (getState().assistant.speaking === id) set(null); };
  Object.assign(speech, { voice, lang: voice.lang, onend: ended, onerror: ended });
  set(id);
  window.speechSynthesis.speak(speech);
}
