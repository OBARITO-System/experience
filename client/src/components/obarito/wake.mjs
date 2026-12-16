// Optional wake word. It runs only with on-device speech recognition and stops when the page is hidden.
import { brand, lines } from './locales.mjs';

/** @typedef {'off'|'listening'|'armed'|'unavailable'|'downloadable'|'blocked'|'secure-context'} WakeState */
/** @typedef {{readonly enabled:boolean,start:(tag:string)=>Promise<void>,stop:()=>void}} WakeController */
/** @param {string} text */
const fold = text => text.normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
// Removes accents and Arabic vowel marks but keeps the vowel signs that distinguish Indic words.
/** @param {string} text */
const loose = text => text.normalize('NFD').replace(/[\u0300-\u036f\u064b-\u065f\u0670]/g,'').normalize('NFC').toLowerCase();
const latin = fold(brand.name);
const others = [...new Set(Object.values(lines).map(entry => Array.isArray(entry) ? entry[1] : brand.name))]
  .filter(form => form !== brand.name);
const scripts = [...new Set(others.map(loose))];
// The wake word starts an utterance, optionally after a short greeting such as "hey".
/** @param {string} prefix */
const leading = prefix => prefix.length <= 16 && prefix.trim().split(/\s+/).filter(Boolean).length <= 2;

/** @param {string} a @param {string} b */
function distance(a,b) {
  let row = Array.from({length:b.length+1},(_,index) => index);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j]+1,next[j-1]+1,row[j-1]+(a[i-1] === b[j-1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** Returns the command spoken after the wake word, '' for the wake word alone, or undefined. @param {string} transcript */
export function wakeCommand(transcript) {
  const text = transcript.normalize('NFC').trim();
  // Fold each character separately so a match maps back to the original command text.
  let folded = '';
  /** @type {number[]} */ const ends = [];
  let offset = 0;
  for (const char of text) {
    offset += char.length;
    const piece = loose(char);
    folded += piece;
    for (let index = 0; index < piece.length; index++) ends.push(offset);
  }
  for (const form of scripts) {
    const at = folded.indexOf(form);
    if (at < 0 || !leading(text.slice(0,at ? ends[at-1] : 0))) continue;
    return text.slice(ends[at+form.length-1]).replace(/^[\s\p{P}]+/u,'').trim();
  }
  const words = text.split(/\s+/);
  const index = words.slice(0,3).findIndex(word => {
    const plain = fold(word);
    return plain.length >= 6 && plain.length <= 9 && distance(plain,latin) <= (plain.length < latin.length ? 1 : 2);
  });
  return index < 0 || !leading(words.slice(0,index).join(' ')) ? undefined
    : words.slice(index+1).join(' ').replace(/^[\s\p{P}]+/u,'').trim();
}

/**
 * @typedef {EventTarget & {lang:string,processLocally:boolean,continuous:boolean,interimResults:boolean,
 *   maxAlternatives:number,start:()=>void,abort:()=>void}} Recognition
 * @typedef {{new():Recognition,prototype:Recognition,available:(options:{langs:string[],processLocally:true})=>Promise<string>}} LocalRecognition
 * @param {{onCommand:(command:string)=>void,onState:(state:WakeState)=>void}} handlers
 * @returns {WakeController}
 */
export function wakeWord({onCommand,onState}) {
  const globals = /** @type {Window & {SpeechRecognition?:LocalRecognition,webkitSpeechRecognition?:LocalRecognition}} */ (window);
  const candidate = isSecureContext ? globals.SpeechRecognition ?? globals.webkitSpeechRecognition : undefined;
  const engine = candidate && 'processLocally' in candidate.prototype && typeof candidate.available === 'function' ? candidate : undefined;
  /** @type {Recognition|undefined} */ let running;
  let enabled = false, language = 'en', armedUntil = 0, failures = 0, startRequest = 0;
  /** @param {string} text */
  function hear(text) {
    const command = wakeCommand(text);
    if (command === undefined) {
      if (Date.now() < armedUntil && text.trim()) { armedUntil = 0; onCommand(text.trim()); }
      return;
    }
    if (command) { armedUntil = 0; onCommand(command); }
    else { armedUntil = Date.now()+8000; onState('armed'); }
  }
  function listen() {
    if (!engine || !enabled || running || document.hidden) return;
    const recognition = new engine();
    Object.assign(recognition,{lang:language,processLocally:true,continuous:true,interimResults:false,maxAlternatives:1});
    recognition.addEventListener('result',event => {
      const {results,resultIndex} = /** @type {Event & {resultIndex:number,results:ArrayLike<{isFinal:boolean,0?:{transcript:string}}>}} */ (event);
      for (let index = resultIndex; index < results.length; index++) {
        const transcript = results[index][0]?.transcript;
        if (results[index].isFinal && transcript) { failures = 0; hear(transcript); }
      }
    });
    recognition.addEventListener('error',event => {
      const code = /** @type {Event & {error?:string}} */ (event).error ?? '';
      if (['not-allowed','service-not-allowed','language-not-supported'].includes(code) || ++failures > 5) {
        stop();
        onState('blocked');
      }
    });
    recognition.addEventListener('end',() => {
      if (running !== recognition) return;
      running = undefined;
      if (enabled) setTimeout(listen,400);
    });
    running = recognition;
    try { recognition.start(); onState('listening'); }
    catch { running = undefined; stop(); onState('blocked'); }
  }
  function stop() {
    startRequest++;
    enabled = false;
    const active = running;
    running = undefined;
    active?.abort();
    onState('off');
  }
  document.addEventListener('visibilitychange',() => {
    if (document.hidden) { const active = running; running = undefined; active?.abort(); }
    else listen();
  });
  return {
    get enabled() { return enabled; },
    /** @param {string} tag */
    async start(tag) {
      if (!isSecureContext) { onState('secure-context'); return; }
      if (!engine) { onState('unavailable'); return; }
      const policyDocument = /** @type {Document & {permissionsPolicy?:{allowsFeature:(feature:string)=>boolean},featurePolicy?:{allowsFeature:(feature:string)=>boolean}}} */ (document);
      const policy = policyDocument.permissionsPolicy ?? policyDocument.featurePolicy;
      if (policy?.allowsFeature('microphone') === false) { onState('blocked'); return; }
      const request = ++startRequest;
      language = tag;
      const state = await engine.available({langs:[tag],processLocally:true}).catch(() => 'unavailable');
      if (request !== startRequest) return;
      if (state !== 'available') { onState(state === 'downloadable' ? 'downloadable' : 'unavailable'); return; }
      enabled = true; failures = 0;
      listen();
    },
    stop,
  };
}
