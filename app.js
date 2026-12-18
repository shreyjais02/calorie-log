/* The Calorie Log - app logic. No build step, no framework. */
(() => {
'use strict';

const CFG = window.CL_CONFIG || {};
const $ = id => document.getElementById(id);
const LS_STATE = 'cl_state_v1', LS_KEY = 'cl_gemini_key', LS_THEME = 'cl_theme';
const TYPES = { breakfast:'Breakfast', lunch:'Lunch', dinner:'Dinner', snack:'Snack' };
const TCOL  = { breakfast:'var(--amber)', lunch:'var(--blue)', dinner:'var(--red)', snack:'var(--green)' };
const ACT   = { sedentary:1.2, light:1.375, moderate:1.55, active:1.725, very:1.9 };
const KCAL_KG = 7700, LB = 2.20462, HEAT_WEEKS = 15, DAY_PAGE = 7;
const TABLES = { meals:{ pk:'id', conf:'id' }, weights:{ pk:'day', conf:'user_id,day' }, water:{ pk:'day', conf:'user_id,day' } };

/* ---------------- small helpers ---------------- */
const pad = n => String(n).padStart(2, '0');
const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const fromIso = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const addDays = (s, n) => { const d = fromIso(s); d.setDate(d.getDate() + n); return iso(d); };
const today = () => iso(new Date());
const r0 = n => Math.round(n);
const r1 = n => Math.round(n * 10) / 10;
const num = (v, d = 0) => { const n = parseFloat(v); return isFinite(n) ? n : d; };
const fmt = n => Math.round(n).toLocaleString();
const isDay = s => /^\d{4}-\d{2}-\d{2}$/.test(s);
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
function uuid() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0,8)}-${h.slice(8,12)}-${h.slice(12,16)}-${h.slice(16,20)}-${h.slice(20)}`;
}
let toastTimer;
function toast(msg, bad) {
  const t = $('toast'); t.textContent = msg; t.className = 'toast show' + (bad ? ' bad' : '');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = 'toast'; }, 3400);
}
const openDlg = d => { if (!d.open) d.showModal(); };
function setMsg(id, text, kind) { const m = $(id); m.textContent = text || ''; m.className = 'msg' + (kind ? ' ' + kind : ''); }

/* ---------------- state ---------------- */
const EPOCH = '1970-01-01T00:00:00Z';
const blank = () => ({ uid:null, profile:{ u:0 }, meals:{}, weights:{}, water:{}, cur:{ meals:EPOCH, weights:EPOCH, water:EPOCH, profile:'' } });
let S = (() => {
  try { const s = JSON.parse(localStorage.getItem(LS_STATE)); if (s && s.meals && s.profile) return Object.assign(blank(), s); } catch (e) { /* ignore */ }
  return blank();
})();
function persist() {
  try { localStorage.setItem(LS_STATE, JSON.stringify(S)); }
  catch (e) { toast('Browser storage is full. Export a backup and turn off photo thumbnails.', true); }
}
function changed() { persist(); scheduleSync(1500); render(); }
function put(table, key, obj) {
  const row = Object.assign(S[table][key] || {}, obj); row.u = Date.now(); row._d = 1; S[table][key] = row; changed(); return row;
}
function touchProfile(patch) { Object.assign(S.profile, patch); S.profile.u = Date.now(); S.profile._d = 1; changed(); }
const getKey = () => localStorage.getItem(LS_KEY) || '';

/* ---------------- units ---------------- */
const imperial = () => S.profile.units === 'imperial';
const wUnit = () => imperial() ? 'lb' : 'kg';
const toDisp = kg => imperial() ? kg * LB : kg;
const toKg = v => imperial() ? v / LB : v;
const fmtW = kg => r1(toDisp(kg)) + ' ' + wUnit();

/* ---------------- goal maths ---------------- */
function calcPlan(p) {
  const bmr = 10 * p.weightKg + 6.25 * p.heightCm - 5 * p.age + (p.sex === 'm' ? 5 : -161);
  const tdee = bmr * ACT[p.activity];
  const delta = p.targetKg - p.weightKg;
  const adj = delta * KCAL_KG / p.days;
  let limit = tdee + adj;
  const floor = p.sex === 'm' ? 1500 : 1200;
  const warnings = [];
  let floorHit = false, realisticDays = null;
  if (delta < 0 && limit < floor) {
    floorHit = true; limit = floor;
    const room = tdee - floor;
    realisticDays = room > 50 ? Math.ceil(-delta * KCAL_KG / room) : null;
    warnings.push(realisticDays
      ? 'That pace would need fewer than ' + floor + ' kcal a day, which is not safe. The limit is held at ' + floor + ' kcal, so a realistic timeline is about ' + Math.ceil(realisticDays / 7) + ' weeks.'
      : 'Your maintenance calories are already close to the safe minimum of ' + floor + ' kcal, so this loss is not realistic. Consider a doctor or dietitian.');
  }
  if (delta > 0 && adj > 1000) { limit = tdee + 1000; warnings.push('Surplus capped at +1,000 kcal a day. A longer timeline is more realistic.'); }
  const weeklyKg = (limit - tdee) * 7 / KCAL_KG;
  const pct = Math.abs(weeklyKg) / p.weightKg;
  if (!floorHit && delta < 0 && pct > 0.01) warnings.push('This is faster than the commonly recommended 0.5-1% of body weight per week.');
  if (delta > 0 && pct > 0.005) warnings.push('Gaining faster than about 0.5% of body weight per week adds more fat than muscle.');
  if (p.age < 18) warnings.push('These formulas are for adults. If you are under 18, talk to a doctor before dieting.');
  const P = Math.min(1.6 * p.weightKg, 0.35 * limit / 4), F = 0.27 * limit / 9, C = Math.max(0, (limit - 4 * P - 9 * F) / 4);
  return { bmr, tdee, limit, delta, weeklyKg, floor, floorHit, warnings, macros:{ protein:r0(P), carbs:r0(C), fat:r0(F) } };
}
function latestWeight() {
  let best = null;
  Object.values(S.weights).forEach(w => { if (!w.deleted && (!best || w.day > best.day)) best = w; });
  return best ? { day:best.day, kg:best.weight_kg } : null;
}
function effPlan() {
  const pl = S.profile.plan; if (!pl) return null;
  const lw = latestWeight(), cur = lw ? lw.kg : pl.startKg;
  const deadline = addDays(pl.startDate, pl.weeks * 7);
  const left = Math.round((fromIso(deadline) - fromIso(today())) / 864e5);
  const reached = pl.targetKg < pl.startKg ? cur <= pl.targetKg : pl.targetKg > pl.startKg ? cur >= pl.targetKg : true;
  const c = calcPlan({ sex:pl.sex, age:pl.age, heightCm:pl.heightCm, activity:pl.activity, weightKg:cur,
    targetKg:reached ? cur : pl.targetKg, days:Math.max(7, left) });
  const total = Math.max(1, pl.weeks * 7), elapsed = Math.min(total, Math.max(0, Math.round((fromIso(today()) - fromIso(pl.startDate)) / 864e5)));
  const expected = pl.startKg + (pl.targetKg - pl.startKg) * elapsed / total;
  const dir = Math.sign(pl.targetKg - pl.startKg) || 1;
  const progress = pl.targetKg === pl.startKg ? 1 : Math.min(1, Math.max(0, (cur - pl.startKg) / (pl.targetKg - pl.startKg)));
  return { pl, cur, deadline, left, reached, c, expected, dev:dir * (cur - expected), progress };
}

/* ---------------- Gemini ---------------- */
const SCHEMA = { type:'OBJECT', required:['name', 'kcal', 'protein_g', 'carbs_g', 'fat_g', 'confidence'], properties:{
  name:{ type:'STRING' }, kcal:{ type:'NUMBER' }, protein_g:{ type:'NUMBER' }, carbs_g:{ type:'NUMBER' }, fat_g:{ type:'NUMBER' },
  confidence:{ type:'STRING', enum:['low', 'medium', 'high'] }, assumptions:{ type:'STRING' } } };
const SYSTEM = 'You are a careful nutritionist. Estimate the nutrition of the meal the user shows or describes. ' +
  'Return TOTALS for the whole serving (everything on the plate or described), not per 100 g. ' +
  'If the user states quantities or context (e.g. "small bowl", "no sugar", "2 rotis"), follow them. ' +
  'Use realistic everyday portion sizes when unspecified, including cooking oil, sauces and drinks. ' +
  '"name" is a short dish name (max 6 words). "assumptions" is one short sentence on portion size you assumed.';

const LS_MODELS = 'cl_gemini_models';
const ALIASES = ['gemini-flash-latest', 'gemini-flash-lite-latest'];
function rankModels(list) {
  const out = [];
  (list || []).forEach(m => {
    if (!m.supportedGenerationMethods || !m.supportedGenerationMethods.includes('generateContent')) return;
    const id = String(m.name || '').replace(/^models\//, '');
    const x = /^gemini-(\d+(?:\.\d+)?)-flash(-lite)?(-preview(?:-[\w.]+)?)?$/.exec(id);
    if (x) out.push({ id, v:parseFloat(x[1]), lite:!!x[2], prev:!!x[3] });
  });
  out.sort((a, b) => b.v - a.v || a.lite - b.lite || a.prev - b.prev);
  return out.map(m => m.id);
}
async function pickModels(key, force) {
  if (CFG.GEMINI_MODELS && CFG.GEMINI_MODELS.length) return CFG.GEMINI_MODELS;
  if (!force) {
    try { const c = JSON.parse(localStorage.getItem(LS_MODELS)); if (c && c.list && c.list.length && Date.now() - c.t < 12 * 36e5) return c.list; } catch (e) { /* ignore */ }
  }
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', { headers:{ 'x-goog-api-key':key } });
    if (res.ok) {
      const list = rankModels((await res.json()).models).slice(0, 4);
      if (list.length) { const all = list.concat(ALIASES); localStorage.setItem(LS_MODELS, JSON.stringify({ t:Date.now(), list:all })); return all; }
    }
  } catch (e) { /* fall back to aliases */ }
  return ALIASES;
}
async function callGemini(model, key, body) {
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent',
    { method:'POST', headers:{ 'Content-Type':'application/json', 'x-goog-api-key':key }, body:JSON.stringify(body) });
  let json = null; try { json = await res.json(); } catch (e) { /* non-JSON body */ }
  return { res, json };
}
async function estimate(text, photo) {
  const key = getKey(); if (!key) { const e = new Error('nokey'); e.nokey = true; throw e; }
  const parts = [];
  if (photo) parts.push({ inline_data:{ mime_type:'image/jpeg', data:photo.b64 } });
  parts.push({ text:(photo ? 'Estimate the meal in this photo. ' : 'Estimate this meal. ') +
    (text ? 'User description / context: ' + text : 'No extra description given.') + ' Local time now: ' + new Date().toLocaleTimeString() + '.' });
  let lastStatus = 0, lastMsg = '';
  let models = await pickModels(key, false), retried = false;
  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const gen = { responseMimeType:'application/json', responseSchema:SCHEMA, temperature:0.2, maxOutputTokens:4096 };
    if (/2\.5-flash$/.test(model)) gen.thinkingConfig = { thinkingBudget:0 };
    let out;
    try { out = await callGemini(model, key, { systemInstruction:{ parts:[{ text:SYSTEM }] }, contents:[{ role:'user', parts }], generationConfig:gen }); }
    catch (e) { throw new Error('Could not reach Google. Check your internet connection and try again.'); }
    const { res, json } = out;
    if (res.ok) {
      const cand = json && json.candidates && json.candidates[0];
      const txt = cand && cand.content && cand.content.parts ? cand.content.parts.map(p => p.text || '').join('') : '';
      let o = null; try { o = JSON.parse(txt); } catch (e) { /* handled below */ }
      if (!o || !isFinite(Number(o.kcal))) { lastStatus = 0; lastMsg = 'Gemini could not read that. Try a clearer photo or describe the meal.'; continue; }
      return { name:String(o.name || 'Meal').slice(0, 80), kcal:Math.max(0, Number(o.kcal)), protein:Math.max(0, Number(o.protein_g) || 0),
        carbs:Math.max(0, Number(o.carbs_g) || 0), fat:Math.max(0, Number(o.fat_g) || 0), confidence:o.confidence || 'medium', assumptions:String(o.assumptions || '') };
    }
    lastStatus = res.status; lastMsg = (json && json.error && json.error.message) || '';
    if (res.status === 401 || res.status === 403 || (res.status === 400 && /api key/i.test(lastMsg))) throw new Error('Gemini rejected your API key. Check it in Settings.');
    if (res.status === 404 && !retried) {
      retried = true; localStorage.removeItem(LS_MODELS);
      const fresh = await pickModels(key, true).catch(() => models);
      if (fresh.join() !== models.join()) { models = fresh; i = -1; continue; }
    }
    if (![400, 404, 429, 500, 503].includes(res.status)) throw new Error('Gemini error (' + res.status + '). ' + lastMsg.slice(0, 140));
  }
  if (lastStatus === 429) throw new Error('Gemini free-tier limit reached. Wait a minute and try again, or add the meal manually.');
  if (lastStatus === 503 || lastStatus === 500) throw new Error('Gemini is busy right now. Try again in a moment.');
  throw new Error(lastMsg || 'Gemini could not estimate that meal.');
}
async function testKey(key) {
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1', { headers:{ 'x-goog-api-key':key } });
    if (res.ok) return null;
    if (res.status === 400 || res.status === 401 || res.status === 403) return 'Google rejected this key.';
    return 'Unexpected response (' + res.status + ').';
  } catch (e) { return 'Could not reach Google. Check your connection.'; }
}

/* ---------------- photos ---------------- */
let photo = null;
async function loadImage(file) {
  const url = URL.createObjectURL(file);
  try { const img = new Image(); img.src = url; await img.decode(); return img; }
  finally { setTimeout(() => URL.revokeObjectURL(url), 2000); }
}
function drawScaled(img, max, q) {
  const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', q);
}
function makeThumb(img) {
  const s = 80, c = document.createElement('canvas'); c.width = c.height = s;
  const m = Math.min(img.naturalWidth, img.naturalHeight), sx = (img.naturalWidth - m) / 2, sy = (img.naturalHeight - m) / 2;
  c.getContext('2d').drawImage(img, sx, sy, m, m, 0, 0, s, s);
  return c.toDataURL('image/jpeg', 0.55);
}
async function takePhoto(file) {
  if (!file) return;
  setErr('');
  try {
    const img = await loadImage(file);
    const full = drawScaled(img, 1024, 0.8);
    photo = { b64:full.split(',')[1], thumb:makeThumb(img) };
    $('photoPrev').src = full; $('photoRow').hidden = false;
  } catch (e) { photo = null; $('photoRow').hidden = true; setErr('That image could not be read. Try a JPEG or PNG photo.'); }
}
function clearPhoto() { photo = null; $('photoRow').hidden = true; $('photoPrev').removeAttribute('src'); $('fileCamera').value = ''; $('fileGallery').value = ''; }
function setErr(t) { const e = $('estErr'); e.textContent = t; e.hidden = !t; }

/* ---------------- meal helpers ---------------- */
let viewDay = today(), typeFilter = 'all', dayLimit = DAY_PAGE, E = null, D = new Map();
const guessType = () => { const h = new Date().getHours(); return h >= 5 && h < 11 ? 'breakfast' : h >= 11 && h < 16 ? 'lunch' : h >= 19 && h < 23 ? 'dinner' : 'snack'; };
function indexMeals() {
  D = new Map();
  Object.values(S.meals).forEach(m => {
    if (m.deleted) return;
    let d = D.get(m.day); if (!d) { d = { meals:[], kcal:0, protein:0, carbs:0, fat:0 }; D.set(m.day, d); }
    d.meals.push(m); d.kcal += m.kcal; d.protein += m.protein; d.carbs += m.carbs; d.fat += m.fat;
  });
  D.forEach(d => d.meals.sort((a, b) => a.ts - b.ts));
}
const dayTot = day => D.get(day) || { meals:[], kcal:0, protein:0, carbs:0, fat:0 };
function dayLabel(day) {
  const diff = Math.round((fromIso(today()) - fromIso(day)) / 864e5);
  if (diff === 0) return 'Today'; if (diff === 1) return 'Yesterday';
  const d = fromIso(day);
  return d.toLocaleDateString(undefined, { weekday:'long', month:'long', day:'numeric', year:d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}
function newMeal(f, day) {
  const isToday = day === today();
  const ts = isToday ? Date.now() : new Date(day + 'T12:00:00').getTime();
  return { id:uuid(), day, ts, name:f.name, meal_type:f.type || guessType(), kcal:r0(f.kcal), protein:r1(f.protein || 0), carbs:r1(f.carbs || 0), fat:r1(f.fat || 0),
    qty:1, note:'', source:f.source || 'manual', thumb:f.thumb || '', deleted:false };
}

/* ---------------- render ---------------- */
function render() {
  indexMeals(); E = effPlan();
  renderHeader(); renderBudget(); renderCompose(); renderQuick(); renderWater(); renderTimeline();
  renderPlan(); renderWeights(); renderHeat();
}
function renderHeader() {
  $('date').textContent = new Date().toLocaleDateString(undefined, { weekday:'long', year:'numeric', month:'long', day:'numeric' });
}
function renderBudget() {
  const t = dayTot(viewDay), L = E ? Math.round(E.c.limit) : null;
  $('dLabel').textContent = dayLabel(viewDay);
  $('dNext').disabled = viewDay >= today();
  $('bKcal').textContent = fmt(t.kcal);
  $('bOf').textContent = L ? 'of ' + fmt(L) + ' kcal' : 'kcal eaten';
  const bar = $('bBar'), left = $('bLeft');
  const pct = L ? Math.min(100, t.kcal / L * 100) : 0;
  bar.className = 'bar' + (!L ? ' nolimit' : t.kcal > L ? ' over' : t.kcal >= L * 0.9 ? ' warn' : '');
  requestAnimationFrame(() => { $('bFill').style.width = pct + '%'; });
  left.textContent = '';
  if (!L) { left.append('Set your plan to get a daily limit. '); const b = el('button', 'ghost', 'Set up plan'); b.type = 'button'; b.onclick = openPlan; left.appendChild(b); }
  else if (t.kcal > L) { left.append(el('b', '', fmt(t.kcal - L) + ' kcal'), ' over the limit'); }
  else left.append(el('b', '', fmt(L - t.kcal) + ' kcal'), ' left');
  const mt = E ? E.c.macros : null;
  [['P', t.protein, mt && mt.protein], ['C', t.carbs, mt && mt.carbs], ['F', t.fat, mt && mt.fat]].forEach(([k, v, goal]) => {
    $('mt' + k).textContent = r0(v) + (goal ? ' / ' + goal : '') + ' g';
    const w = goal ? Math.min(100, v / goal * 100) : 0;
    requestAnimationFrame(() => { $('mb' + k).style.width = w + '%'; });
  });
}
function renderCompose() {
  const lt = $('logTo'); lt.textContent = 'Logging to: ';
  lt.appendChild(el('b', '', dayLabel(viewDay) + (viewDay === today() ? '' : ' (past day)')));
}
function renderQuick() {
  const favs = S.profile.favs || [], seen = new Set(favs.map(f => f.name.toLowerCase())), recents = [];
  Object.values(S.meals).filter(m => !m.deleted).sort((a, b) => b.ts - a.ts).forEach(m => {
    const k = m.name.toLowerCase(); if (!seen.has(k) && recents.length < 8) { seen.add(k); recents.push({ name:m.name, kcal:m.kcal, protein:m.protein, carbs:m.carbs, fat:m.fat, type:m.meal_type }); }
  });
  const root = $('quick'); root.innerHTML = '';
  $('quickSec').hidden = !favs.length && !recents.length;
  const add = (f, isFav, idx) => {
    const wrap = el('span', 'chipwrap');
    const b = el('button', 'chip', (isFav ? '\u2605 ' : '') + f.name); b.type = 'button';
    b.appendChild(el('small', '', fmt(f.kcal) + ' kcal'));
    b.onclick = () => { const m = newMeal(f, viewDay); S.meals[m.id] = Object.assign(m, { u:Date.now(), _d:1 }); changed(); toast('Logged ' + f.name + ' (' + fmt(f.kcal) + ' kcal)'); };
    wrap.appendChild(b);
    if (isFav) { const x = el('button', 'x', '\u00D7'); x.type = 'button'; x.title = 'Remove favourite'; x.onclick = () => touchProfile({ favs:favs.filter((_, i) => i !== idx) }); wrap.appendChild(x); }
    root.appendChild(wrap);
  };
  favs.forEach((f, i) => add(f, true, i)); recents.forEach(f => add(f, false));
}
function renderWater() {
  const goal = S.profile.waterGoal || 8, row = S.water[viewDay], n = row && !row.deleted ? row.glasses : 0;
  const root = $('wCells'); root.innerHTML = '';
  for (let i = 0; i < Math.max(goal, n); i++) {
    const c = el('button', 'wcell' + (i < n ? ' on' : '')); c.type = 'button'; c.setAttribute('aria-label', 'Set water to ' + (i + 1) + ' glasses');
    c.onclick = () => setWater(i + 1 === n ? i : i + 1); root.appendChild(c);
  }
  $('wLabel').textContent = n + ' / ' + goal + ' glasses';
  $('wMinus').disabled = n <= 0;
}
function setWater(n) { put('water', viewDay, { day:viewDay, glasses:Math.max(0, Math.min(40, n)), deleted:false }); }

function renderTimeline() {
  const f = $('filters'); f.innerHTML = '';
  ['all', ...Object.keys(TYPES)].forEach(k => {
    const b = el('button', 'ghost' + (k === typeFilter ? ' active' : ''), k === 'all' ? 'All' : TYPES[k]); b.type = 'button';
    b.onclick = () => { typeFilter = k; render(); }; f.appendChild(b);
  });
  const tl = $('tl'); tl.innerHTML = '';
  const days = new Set([today(), viewDay]); D.forEach((_, k) => days.add(k));
  const list = [...days].sort().reverse();
  const shown = list.slice(0, dayLimit);
  shown.forEach(day => {
    const t = dayTot(day), meals = t.meals.filter(m => typeFilter === 'all' || m.meal_type === typeFilter).slice().reverse();
    if (!meals.length && day !== viewDay && day !== today()) return;
    const head = el('div', 'day'); head.appendChild(el('span', '', dayLabel(day)));
    head.appendChild(el('span', 'dsum', t.meals.length ? fmt(t.kcal) + ' kcal' : ''));
    head.style.cursor = 'pointer'; head.title = 'View this day'; head.onclick = () => { viewDay = day; render(); window.scrollTo({ top:0, behavior:'smooth' }); };
    tl.appendChild(head);
    if (!meals.length) { tl.appendChild(el('div', 'empty entrygap', t.meals.length ? 'Nothing for this filter.' : 'Nothing logged yet.')); return; }
    meals.forEach(m => {
      const e = el('div', 'entry'); e.style.setProperty('--c', TCOL[m.meal_type] || 'var(--muted)');
      e.tabIndex = 0; e.setAttribute('role', 'button'); e.onclick = () => openMeal({ meal:m });
      e.onkeydown = ev => { if (ev.key === 'Enter') openMeal({ meal:m }); };
      const meta = el('div', 'meta');
      meta.append(el('span', '', new Date(m.ts).toLocaleTimeString(undefined, { hour:'2-digit', minute:'2-digit' })),
        el('span', 'tag', TYPES[m.meal_type] || m.meal_type), el('span', 'kc', fmt(m.kcal) + ' kcal'));
      const body = el('div', 'ebody');
      if (m.thumb && m.thumb.startsWith('data:image/')) { const im = el('img'); im.src = m.thumb; im.alt = ''; body.appendChild(im); }
      const tx = el('div'); tx.appendChild(el('div', 'text', m.name));
      tx.appendChild(el('div', 'sm', 'P ' + r0(m.protein) + 'g \u00B7 C ' + r0(m.carbs) + 'g \u00B7 F ' + r0(m.fat) + 'g' + (m.qty && m.qty !== 1 ? ' \u00B7 ' + m.qty + '\u00D7' : '') + (m.note ? ' \u00B7 ' + m.note : '')));
      body.appendChild(tx); e.append(meta, body); tl.appendChild(e);
    });
  });
  $('moreDays').hidden = list.length <= dayLimit;
}

function renderPlan() {
  const root = $('planCard'); root.innerHTML = '';
  if (!E) {
    root.appendChild(el('p', 'empty', 'No plan yet. Add your age, weight, target and timeframe to get a daily calorie limit.'));
    const b = el('button', '', 'Set up plan'); b.type = 'button'; b.onclick = openPlan; root.appendChild(b); return;
  }
  const c = E.c, pl = E.pl;
  const stats = el('div', 'stats');
  const stat = (v, l) => { const s = el('div', 'stat'); s.append(el('b', '', v), el('span', '', l)); stats.appendChild(s); };
  stat(fmt(c.limit), 'kcal / day limit'); stat(fmt(c.tdee), 'maintenance (TDEE)');
  stat(fmtW(E.cur), 'current'); stat(fmtW(pl.targetKg), 'target');
  root.appendChild(stats);
  let kind = '', msg;
  if (E.reached) msg = 'Target reached. Your limit is now set to maintenance. Update your plan to set a new goal.';
  else if (E.left < 0) { kind = 'bad'; msg = 'Your deadline passed ' + (-E.left) + ' days ago. Limit is calculated for the next 7 days. Update your plan with a new timeframe.'; }
  else if (E.dev >= 0.3) msg = 'Ahead of schedule by ' + r1(toDisp(E.dev)) + ' ' + wUnit() + '. ' + E.left + ' days left.';
  else if (E.dev > -0.3) msg = 'On track. ' + E.left + ' days left until ' + new Date(E.deadline + 'T12:00:00').toLocaleDateString(undefined, { month:'short', day:'numeric' }) + '.';
  else { kind = 'warn'; msg = 'Behind schedule by ' + r1(toDisp(-E.dev)) + ' ' + wUnit() + '. Your daily limit was recalculated for the ' + Math.max(7, E.left) + ' days left.'; }
  const note = el('div', 'note ' + kind, msg); root.appendChild(note);
  c.warnings.forEach(w => root.appendChild(el('div', 'note warn', w)));
  const pb = el('div', 'pbar'); const pi = el('i'); pi.style.width = Math.round(E.progress * 100) + '%'; pb.appendChild(pi);
  root.append(pb, el('div', 'sm', Math.round(E.progress * 100) + '% of the way from ' + fmtW(pl.startKg) + ' to ' + fmtW(pl.targetKg)));
  root.appendChild(el('p', 'hint', 'Daily targets: protein ' + c.macros.protein + ' g \u00B7 carbs ' + c.macros.carbs + ' g \u00B7 fat ' + c.macros.fat + ' g \u00B7 pace ' + (c.weeklyKg >= 0 ? '+' : '') + r1(toDisp(c.weeklyKg)) + ' ' + wUnit() + '/week'));
  const b = el('button', 'ghost', 'Edit plan'); b.type = 'button'; b.onclick = openPlan; root.appendChild(b);
}

function weightChart(pts) {
  const W = 320, H = 170, L = 38, R = 10, T = 12, B = 24, pl = S.profile.plan;
  const t0 = Math.min(fromIso(pts[0].day), pl ? fromIso(pl.startDate) : Infinity), t1 = Math.max(fromIso(pts[pts.length - 1].day), fromIso(today()));
  const span = Math.max(1, t1 - t0);
  const vals = pts.map(p => toDisp(p.kg)); if (pl) vals.push(toDisp(pl.targetKg), toDisp(pl.startKg));
  let lo = Math.min(...vals), hi = Math.max(...vals); if (hi - lo < 2) { lo -= 1; hi += 1; } const pad2 = (hi - lo) * 0.12; lo -= pad2; hi += pad2;
  const X = d => L + (fromIso(typeof d === 'string' ? d : iso(d)) - t0) / span * (W - L - R), Y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  let s = '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="Weight over time">';
  for (let i = 0; i < 3; i++) { const v = lo + (hi - lo) * i / 2, y = Y(v); s += '<line class="gl" x1="' + L + '" x2="' + (W - R) + '" y1="' + y + '" y2="' + y + '"/><text x="' + (L - 4) + '" y="' + (y + 3) + '" text-anchor="end">' + r1(v) + '</text>'; }
  if (pl) {
    s += '<line class="tg" x1="' + L + '" x2="' + (W - R) + '" y1="' + Y(toDisp(pl.targetKg)) + '" y2="' + Y(toDisp(pl.targetKg)) + '"/>';
    const dl = fromIso(addDays(pl.startDate, pl.weeks * 7)), endT = Math.min(+dl, t1), frac = (endT - fromIso(pl.startDate)) / Math.max(1, dl - fromIso(pl.startDate));
    const ev = toDisp(pl.startKg + (pl.targetKg - pl.startKg) * frac);
    s += '<line class="pl" x1="' + X(pl.startDate) + '" y1="' + Y(toDisp(pl.startKg)) + '" x2="' + (L + (endT - t0) / span * (W - L - R)) + '" y2="' + Y(ev) + '"/>';
  }
  s += '<polyline class="ln" points="' + pts.map(p => X(p.day).toFixed(1) + ',' + Y(toDisp(p.kg)).toFixed(1)).join(' ') + '"/>';
  pts.forEach(p => { s += '<circle class="pt" r="3" cx="' + X(p.day).toFixed(1) + '" cy="' + Y(toDisp(p.kg)).toFixed(1) + '"/>'; });
  const lab = d => d.toLocaleDateString(undefined, { month:'short', day:'numeric' });
  s += '<text x="' + L + '" y="' + (H - 6) + '">' + lab(new Date(t0)) + '</text><text x="' + (W - R) + '" y="' + (H - 6) + '" text-anchor="end">' + lab(new Date(t1)) + '</text></svg>';
  return s;
}
function renderWeights() {
  const wd = $('wDay'); if (!wd.value) wd.value = today();
  $('wVal').placeholder = 'Weight (' + wUnit() + ')';
  const root = $('wBody'); root.innerHTML = '';
  const pts = Object.values(S.weights).filter(w => !w.deleted).sort((a, b) => a.day < b.day ? -1 : 1).map(w => ({ day:w.day, kg:w.weight_kg }));
  if (!pts.length) { root.appendChild(el('p', 'empty', 'No weigh-ins yet.')); return; }
  const wrap = el('div'); wrap.innerHTML = weightChart(pts); root.appendChild(wrap);
  const list = el('div', 'wlist');
  pts.slice(-5).reverse().forEach(p => {
    const r = el('div', 'wr'); r.append(el('span', '', new Date(p.day + 'T12:00:00').toLocaleDateString(undefined, { month:'short', day:'numeric', year:'numeric' })), el('span', '', fmtW(p.kg)));
    const x = el('button', 'x', '\u00D7'); x.type = 'button'; x.title = 'Delete weigh-in'; x.onclick = () => put('weights', p.day, { deleted:true }); r.appendChild(x); list.appendChild(r);
  });
  root.appendChild(list);
}
function dayStatus(day) {
  const t = D.get(day); if (!t || !t.meals.length) return 'none';
  if (!E) return 'ok';
  const L = E.c.limit; return t.kcal > L ? 'over' : t.kcal < L * 0.6 ? 'low' : 'ok';
}
function renderHeat() {
  const root = $('heat'); root.innerHTML = '';
  const grid = el('div', 'hgrid'), tk = today(), now = fromIso(tk);
  const start = new Date(now); start.setDate(start.getDate() - now.getDay() - (HEAT_WEEKS - 1) * 7);
  for (let i = 0; i < HEAT_WEEKS * 7; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i); const k = iso(d), st = dayStatus(k);
    const c = el('i', 'cell' + (st !== 'none' ? ' ' + st : '') + (d > now ? ' future' : '') + (k === tk ? ' today' : ''));
    const t = D.get(k); c.title = d.toDateString() + (t ? ' - ' + fmt(t.kcal) + ' kcal' : ''); grid.appendChild(c);
  }
  root.appendChild(grid);
  let n = 0, d = tk;
  for (let i = 0; i < 400; i++) {
    const st = dayStatus(d);
    if (st === 'ok') n++; else if (d === tk && st !== 'over') { /* today still in progress */ } else break;
    d = addDays(d, -1);
  }
  const best = (() => { let b = 0, run = 0; const keys = [...D.keys()].sort(); let prev = null;
    keys.forEach(k => { if (dayStatus(k) === 'ok') { run = prev && addDays(prev, 1) === k ? run + 1 : 1; prev = k; b = Math.max(b, run); } else { run = 0; prev = null; } }); return b; })();
  $('streak').textContent = n + ' day' + (n === 1 ? '' : 's') + ' on target in a row \u00B7 best ' + best;
}

/* ---------------- meal dialog ---------------- */
let md = null;
const qtyNow = () => num($('m_qty').value, 1) || 1;
function fieldsFromBase() {
  const q = qtyNow(), b = md.base;
  $('m_kcal').value = r0(b.kcal * q); $('m_p').value = r1(b.protein * q); $('m_c').value = r1(b.carbs * q); $('m_f').value = r1(b.fat * q);
  $('qLbl').textContent = q + '\u00D7';
  document.querySelectorAll('#qChips .chip').forEach(c => c.classList.toggle('on', Number(c.dataset.q) === q));
}
function baseFromFields() {
  const q = qtyNow();
  md.base = { kcal:num($('m_kcal').value) / q, protein:num($('m_p').value) / q, carbs:num($('m_c').value) / q, fat:num($('m_f').value) / q };
}
function openMeal(o) {
  const m = o.meal, q = m ? (m.qty || 1) : 1;
  md = { id:m ? m.id : null, thumb:o.thumb || (m && m.thumb) || '', source:o.source || (m && m.source) || 'manual', ts:m ? m.ts : null,
    base:m ? { kcal:m.kcal / q, protein:m.protein / q, carbs:m.carbs / q, fat:m.fat / q } : { kcal:o.kcal || 0, protein:o.protein || 0, carbs:o.carbs || 0, fat:o.fat || 0 } };
  $('mTitle').textContent = m ? 'Edit entry' : (o.info ? 'Review estimate' : 'Add meal');
  $('m_name').value = m ? m.name : (o.name || '');
  $('m_qty').value = q; fieldsFromBase();
  if (!m && !o.info) { $('m_kcal').value = ''; $('m_p').value = ''; $('m_c').value = ''; $('m_f').value = ''; }
  $('m_type').value = m ? m.meal_type : (o.type || $('cType').value || guessType());
  const when = m ? new Date(m.ts) : (viewDay === today() ? new Date() : new Date(viewDay + 'T12:00:00'));
  $('m_date').value = m ? m.day : viewDay; $('m_date').max = today();
  $('m_time').value = pad(when.getHours()) + ':' + pad(when.getMinutes());
  $('m_note').value = m ? m.note : '';
  const th = $('mThumb'); if (md.thumb.startsWith('data:image/')) { th.src = md.thumb; th.hidden = false; } else { th.hidden = true; th.removeAttribute('src'); }
  $('mInfo').textContent = o.info || '';
  $('m_del').hidden = !m;
  openDlg($('mealDlg'));
  if (!m) $('m_name').focus();
}
function saveMeal(ev) {
  ev.preventDefault();
  const name = $('m_name').value.trim(); if (!name) return;
  const day = $('m_date').value; if (!isDay(day)) return;
  const [hh, mm] = ($('m_time').value || '12:00').split(':').map(Number);
  const d = fromIso(day); d.setHours(hh || 0, mm || 0, 0, 0);
  const row = { id:md.id || uuid(), day, ts:d.getTime(), name, meal_type:$('m_type').value, kcal:r0(Math.max(0, num($('m_kcal').value))),
    protein:r1(Math.max(0, num($('m_p').value))), carbs:r1(Math.max(0, num($('m_c').value))), fat:r1(Math.max(0, num($('m_f').value))),
    qty:qtyNow(), note:$('m_note').value.trim(), source:md.source, thumb:md.thumb || '', deleted:false };
  put('meals', row.id, row);
  $('mealDlg').close();
  if (!md.id) { clearPhoto(); $('desc').value = ''; $('cType').value = guessType(); }
  viewDay = day > today() ? today() : day;
  toast('Saved ' + name + ' (' + fmt(row.kcal) + ' kcal)');
}

/* ---------------- plan dialog ---------------- */
let planUnits = 'metric';
function cmFromForm() { return planUnits === 'imperial' ? (num($('p_ft').value) * 12 + num($('p_in').value)) * 2.54 : num($('p_cm').value); }
function showUnits(u) {
  planUnits = u; document.querySelectorAll('.wu').forEach(s => { s.textContent = u === 'imperial' ? 'lb' : 'kg'; });
  $('hMetric').hidden = u === 'imperial'; $('hImp').hidden = u !== 'imperial';
}
function readPlan() {
  const k = v => planUnits === 'imperial' ? v / LB : v;
  const p = { sex:$('p_sex').value, age:num($('p_age').value), heightCm:cmFromForm(), startKg:k(num($('p_w').value)), targetKg:k(num($('p_tw').value)),
    weeks:Math.round(num($('p_weeks').value)), activity:$('p_act').value };
  let err = '';
  if (!(p.age >= 14 && p.age <= 100)) err = 'Enter an age between 14 and 100.';
  else if (!(p.heightCm >= 100 && p.heightCm <= 250)) err = 'Enter a valid height.';
  else if (!(p.startKg >= 30 && p.startKg <= 400)) err = 'Enter your current weight.';
  else if (!(p.targetKg >= 30 && p.targetKg <= 400)) err = 'Enter your target weight.';
  else if (!(p.weeks >= 1 && p.weeks <= 260)) err = 'Enter a timeframe between 1 and 260 weeks.';
  return { p, err };
}
function planPreview() {
  const box = $('p_prev'), { p, err } = readPlan(); box.innerHTML = ''; box.classList.remove('bad'); $('p_err').hidden = true;
  if (err) { box.textContent = 'Fill in the form to see your daily limit.'; return; }
  const c = calcPlan({ sex:p.sex, age:p.age, heightCm:p.heightCm, activity:p.activity, weightKg:p.startKg, targetKg:p.targetKg, days:p.weeks * 7 });
  const du = v => (planUnits === 'imperial' ? v * LB : v), unit = planUnits === 'imperial' ? 'lb' : 'kg';
  const a = el('div'); a.append('Daily limit: ', el('b', '', fmt(c.limit) + ' kcal'));
  const b = el('div', 'sm', 'Maintenance ' + fmt(c.tdee) + ' kcal \u00B7 pace ' + (c.weeklyKg >= 0 ? '+' : '') + r1(du(c.weeklyKg)) + ' ' + unit + '/week \u00B7 P ' + c.macros.protein + ' / C ' + c.macros.carbs + ' / F ' + c.macros.fat + ' g');
  box.append(a, b); c.warnings.forEach(w => box.appendChild(el('div', 'sm warnline', w))); if (c.warnings.length) box.classList.add('bad');
}
function openPlan() {
  const pl = S.profile.plan, u = S.profile.units || 'metric';
  $('p_units').value = u; showUnits(u);
  const disp = kg => r1(u === 'imperial' ? kg * LB : kg);
  $('p_sex').value = pl ? pl.sex : 'f'; $('p_age').value = pl ? pl.age : ''; $('p_act').value = pl ? pl.activity : 'light';
  if (pl) {
    const inch = pl.heightCm / 2.54; $('p_cm').value = r1(pl.heightCm); $('p_ft').value = Math.floor(inch / 12); $('p_in').value = Math.round(inch % 12) === 12 ? 11 : Math.round(inch % 12);
    $('p_w').value = disp(E ? E.cur : pl.startKg); $('p_tw').value = disp(pl.targetKg); $('p_weeks').value = pl.weeks;
  } else { ['p_cm', 'p_ft', 'p_in', 'p_w', 'p_tw', 'p_weeks'].forEach(i => { $(i).value = ''; }); }
  $('planIntro').textContent = pl ? 'Update your details. Saving restarts the timeline from today.' : 'Tell me where you are and where you want to be. I will work out a daily calorie limit.';
  $('planSignIn').hidden = !(sb && !user && !pl);
  planPreview(); openDlg($('planDlg'));
}
function savePlan(ev) {
  ev.preventDefault();
  const { p, err } = readPlan(); if (err) { const e = $('p_err'); e.textContent = err; e.hidden = false; return; }
  p.startDate = today(); p.heightCm = r1(p.heightCm); p.startKg = Math.round(p.startKg * 100) / 100; p.targetKg = Math.round(p.targetKg * 100) / 100;
  S.profile.plan = p;
  S.weights[today()] = Object.assign(S.weights[today()] || {}, { day:today(), weight_kg:p.startKg, deleted:false, u:Date.now(), _d:1 });
  touchProfile({ units:planUnits });
  $('planDlg').close(); toast('Plan saved. Daily limit: ' + fmt(effPlan().c.limit) + ' kcal');
}

/* ---------------- theme ---------------- */
function applyTheme() {
  const t = localStorage.getItem(LS_THEME) || 'auto';
  const dark = t === 'dark' || (t === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  const m = document.querySelector('meta[name=theme-color]'); if (m) m.content = dark ? '#1a1510' : '#f1e9d8';
}

/* ---------------- Supabase auth + sync ---------------- */
let sb = null, user = null, syncing = false, syncAgain = false, syncTimer, chan = null, syncState = 'off', syncErr = '';
if (CFG.SUPABASE_URL && CFG.SUPABASE_ANON_KEY && window.supabase) {
  try { sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, { auth:{ persistSession:true, autoRefreshToken:true } }); }
  catch (e) { console.error(e); sb = null; }
}
function setSync(s, err) {
  syncState = s; syncErr = err || '';
  const c = $('syncChip'), map = { off:'Local only', out:'Sign in to sync', ok:'Synced', busy:'Syncing\u2026', err:'Sync error', offline:'Offline' };
  c.textContent = map[s] || s; c.dataset.s = s === 'ok' ? 'ok' : s === 'busy' ? 'busy' : s === 'err' ? 'err' : '';
  c.title = err || (S.lastSync ? 'Last synced ' + new Date(S.lastSync).toLocaleTimeString() : 'Sync status');
  renderAccount();
}
function renderAccount() {
  $('acctOff').hidden = !!sb; $('authForm').hidden = !sb || !!user; $('acctOn').hidden = !user;
  if (user) { $('a_who').textContent = user.email || ''; $('a_status').textContent = syncState === 'ok' ? 'All changes are synced.' : syncState === 'err' ? 'Last sync failed: ' + syncErr : ''; }
}
function scheduleSync(ms) { if (!sb || !user) return; clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, ms); }
async function pullTable(t) {
  const { pk } = TABLES[t]; let cur = S.cur[t];
  for (;;) {
    const { data, error } = await sb.from(t).select('*').gte('updated_at', cur).order('updated_at', { ascending:true }).limit(500);
    if (error) throw error;
    if (!data.length) break;
    data.forEach(r => {
      const key = r[pk], loc = S[t][key]; if (loc && loc._d) return;
      const row = Object.assign({}, r); delete row.user_id; delete row.updated_at; row.u = Date.parse(r.updated_at) || Date.now(); S[t][key] = row;
    });
    cur = data[data.length - 1].updated_at;
    if (data.length < 500) break;
  }
  S.cur[t] = cur;
}
async function pullProfile() {
  const { data, error } = await sb.from('profiles').select('data,updated_at').maybeSingle();
  if (error) throw error;
  if (!data || data.updated_at === S.cur.profile) return;
  const remote = data.data || {};
  if (S.profile._d) S.profile = Object.assign({}, remote, S.profile);
  else S.profile = Object.assign({}, remote, { u:Date.parse(data.updated_at) || Date.now() });
  S.cur.profile = data.updated_at;
  if (S.profile.cloudKey && !getKey()) localStorage.setItem(LS_KEY, S.profile.cloudKey);
}
async function pushAll() {
  for (const t of Object.keys(TABLES)) {
    const dirty = Object.values(S[t]).filter(r => r._d);
    for (let i = 0; i < dirty.length; i += 100) {
      const batch = dirty.slice(i, i + 100), stamps = batch.map(r => r.u);
      const rows = batch.map(r => { const o = Object.assign({}, r); delete o.u; delete o._d; o.user_id = user.id; return o; });
      const { error } = await sb.from(t).upsert(rows, { onConflict:TABLES[t].conf });
      if (error) throw error;
      batch.forEach((r, j) => { if (r.u === stamps[j]) delete r._d; });
    }
  }
  if (S.profile._d) {
    const stamp = S.profile.u, data = Object.assign({}, S.profile); delete data.u; delete data._d;
    const { error } = await sb.from('profiles').upsert({ user_id:user.id, data }, { onConflict:'user_id' });
    if (error) throw error;
    if (S.profile.u === stamp) delete S.profile._d;
  }
}
async function syncNow() {
  if (!sb || !user) return;
  if (!navigator.onLine) { setSync('offline'); return; }
  if (syncing) { syncAgain = true; return; }
  syncing = true; setSync('busy');
  try {
    await pullProfile(); for (const t of Object.keys(TABLES)) await pullTable(t);
    await pushAll();
    S.lastSync = Date.now(); persist(); setSync('ok');
  } catch (e) { console.error(e); setSync('err', (e && e.message) || 'Unknown error'); }
  finally { syncing = false; if (syncAgain) { syncAgain = false; scheduleSync(500); } }
  render(); firstRunCheck();
}
function subscribeRealtime() {
  if (chan) { sb.removeChannel(chan); chan = null; }
  chan = sb.channel('cl-' + user.id);
  ['meals', 'weights', 'water', 'profiles'].forEach(t => chan.on('postgres_changes', { event:'*', schema:'public', table:t, filter:'user_id=eq.' + user.id }, () => scheduleSync(400)));
  chan.subscribe();
}
function onSignedIn() {
  if (S.uid && S.uid !== user.id) { S = blank(); }
  if (!S.uid) {
    S.uid = user.id;
    Object.values(S.meals).forEach(r => { r._d = 1; }); Object.values(S.weights).forEach(r => { r._d = 1; }); Object.values(S.water).forEach(r => { r._d = 1; });
    if (Object.keys(S.profile).some(k => k !== 'u' && k !== '_d')) S.profile._d = 1;
  }
  persist(); renderAccount(); render(); subscribeRealtime(); syncNow();
}
async function authSubmit(signUp) {
  const email = $('a_email').value.trim(), password = $('a_pw').value;
  if (!email || password.length < 6) { setMsg('a_msg', 'Enter your email and a password of at least 6 characters.', 'bad'); return; }
  setMsg('a_msg', signUp ? 'Creating account\u2026' : 'Signing in\u2026');
  const { data, error } = signUp ? await sb.auth.signUp({ email, password }) : await sb.auth.signInWithPassword({ email, password });
  if (error) { setMsg('a_msg', error.message, 'bad'); return; }
  if (signUp && !data.session) { setMsg('a_msg', 'Account created. Check your email to confirm it, then sign in.', 'good'); return; }
  setMsg('a_msg', ''); $('a_pw').value = '';
}

/* ---------------- export / import ---------------- */
function download(name, text, type) {
  const a = el('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
const stripMeta = r => { const o = Object.assign({}, r); delete o.u; delete o._d; return o; };
function exportJson() {
  const p = stripMeta(S.profile); delete p.cloudKey;
  const out = { app:'calorie-log', version:1, exported:new Date().toISOString(), profile:p,
    meals:Object.values(S.meals).filter(r => !r.deleted).map(stripMeta), weights:Object.values(S.weights).filter(r => !r.deleted).map(stripMeta), water:Object.values(S.water).filter(r => !r.deleted).map(stripMeta) };
  download('calorie-log-' + today() + '.json', JSON.stringify(out, null, 1), 'application/json'); setMsg('d_msg', 'Backup downloaded.', 'good');
}
function exportCsv() {
  const q = v => { let s = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const rows = [['date', 'time', 'meal', 'food', 'kcal', 'protein_g', 'carbs_g', 'fat_g', 'portion', 'note']];
  Object.values(S.meals).filter(m => !m.deleted).sort((a, b) => a.ts - b.ts).forEach(m => {
    const d = new Date(m.ts); rows.push([m.day, pad(d.getHours()) + ':' + pad(d.getMinutes()), m.meal_type, m.name, m.kcal, m.protein, m.carbs, m.fat, m.qty, m.note]);
  });
  download('calorie-log-meals-' + today() + '.csv', rows.map(r => r.map(q).join(',')).join('\n'), 'text/csv'); setMsg('d_msg', 'CSV downloaded (' + (rows.length - 1) + ' meals).', 'good');
}
const cs = (v, n) => String(v == null ? '' : v).slice(0, n);
const cn = v => { const n = Number(v); return isFinite(n) && n >= 0 && n < 100000 ? n : 0; };
function importJson(text) {
  let o; try { o = JSON.parse(text); } catch (e) { setMsg('d_msg', 'That file is not valid JSON.', 'bad'); return; }
  if (!o || o.app !== 'calorie-log' || !Array.isArray(o.meals)) { setMsg('d_msg', 'That does not look like a Calorie Log backup.', 'bad'); return; }
  const meals = [], weights = [], water = [];
  o.meals.forEach(m => {
    if (!m || !isDay(String(m.day))) return;
    const id = typeof m.id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(m.id) ? m.id.toLowerCase() : uuid();
    meals.push({ id, day:m.day, ts:Number(m.ts) || fromIso(m.day).getTime(), name:cs(m.name, 80) || 'Meal', meal_type:TYPES[m.meal_type] ? m.meal_type : 'snack', kcal:cn(m.kcal), protein:cn(m.protein), carbs:cn(m.carbs), fat:cn(m.fat),
      qty:cn(m.qty) || 1, note:cs(m.note, 200), source:cs(m.source, 20) || 'manual', thumb:/^data:image\/jpeg;base64,[A-Za-z0-9+/=]{0,30000}$/.test(m.thumb || '') ? m.thumb : '', deleted:false });
  });
  (o.weights || []).forEach(w => { if (w && isDay(String(w.day)) && cn(w.weight_kg) >= 20) weights.push({ day:w.day, weight_kg:cn(w.weight_kg), deleted:false }); });
  (o.water || []).forEach(w => { if (w && isDay(String(w.day))) water.push({ day:w.day, glasses:Math.min(40, Math.round(cn(w.glasses))), deleted:false }); });
  if (!confirm('Import ' + meals.length + ' meals, ' + weights.length + ' weigh-ins and ' + water.length + ' water days? Matching entries will be overwritten; nothing else is deleted.')) return;
  const now = Date.now();
  meals.forEach(m => { S.meals[m.id] = Object.assign(m, { u:now, _d:1 }); });
  weights.forEach(w => { S.weights[w.day] = Object.assign(w, { u:now, _d:1 }); });
  water.forEach(w => { S.water[w.day] = Object.assign(w, { u:now, _d:1 }); });
  if (o.profile && typeof o.profile === 'object' && !S.profile.plan && o.profile.plan) {
    const pf = o.profile, pl = pf.plan;
    if (pl && ACT[pl.activity] && isDay(String(pl.startDate)) && cn(pl.age) && cn(pl.heightCm) && cn(pl.startKg) && cn(pl.targetKg) && cn(pl.weeks)) {
      S.profile.plan = { sex:pl.sex === 'm' ? 'm' : 'f', age:cn(pl.age), heightCm:cn(pl.heightCm), startKg:cn(pl.startKg), targetKg:cn(pl.targetKg), weeks:Math.round(cn(pl.weeks)), activity:pl.activity, startDate:pl.startDate };
      S.profile.units = pf.units === 'imperial' ? 'imperial' : 'metric'; S.profile.u = now; S.profile._d = 1;
    }
  }
  changed(); setMsg('d_msg', 'Imported ' + meals.length + ' meals.', 'good');
}

/* ---------------- first run ---------------- */
let asked = false;
function firstRunCheck() {
  if (asked || S.profile.plan || $('planDlg').open || $('setDlg').open) return;
  if (sb && !user) return;
  asked = true; openPlan();
}

/* ---------------- settings dialog ---------------- */
function openSettings() {
  $('s_key').value = ''; $('s_key').placeholder = getKey() ? 'Key saved on this device (paste a new one to replace)' : 'Paste your key';
  $('s_keysync').checked = !!S.profile.cloudKey; $('s_keysync').disabled = !sb || !user;
  $('s_theme').value = localStorage.getItem(LS_THEME) || 'auto'; $('s_water').value = S.profile.waterGoal || 8; $('s_thumbs').value = S.profile.thumbs === '0' ? '0' : '1';
  setMsg('s_keymsg', ''); setMsg('d_msg', ''); renderAccount(); openDlg($('setDlg'));
}
async function saveKey() {
  const key = $('s_key').value.trim() || getKey();
  if (!key) { setMsg('s_keymsg', 'Paste your API key first.', 'bad'); return; }
  setMsg('s_keymsg', 'Testing\u2026'); $('s_keysave').disabled = true;
  const err = await testKey(key); $('s_keysave').disabled = false;
  if (err) { setMsg('s_keymsg', err, 'bad'); return; }
  localStorage.setItem(LS_KEY, key); $('s_key').value = ''; $('s_key').placeholder = 'Key saved on this device (paste a new one to replace)';
  if ($('s_keysync').checked && user) touchProfile({ cloudKey:key }); else if (S.profile.cloudKey) touchProfile({ cloudKey:'' });
  setMsg('s_keymsg', 'Key works and is saved.', 'good');
}

/* ---------------- wiring ---------------- */
function bind() {
  Object.entries(TYPES).forEach(([k, v]) => { $('cType').appendChild(new Option(v, k)); $('m_type').appendChild(new Option(v, k)); });
  $('cType').value = guessType();
  if (matchMedia('(pointer:coarse)').matches) $('btnCamera').hidden = false;

  document.querySelectorAll('.tabs button').forEach(b => b.onclick = () => {
    document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x === b));
    $('layout').dataset.tab = b.dataset.tab; window.scrollTo(0, 0);
  });
  $('dPrev').onclick = () => { viewDay = addDays(viewDay, -1); render(); };
  $('dNext').onclick = () => { if (viewDay < today()) { viewDay = addDays(viewDay, 1); render(); } };
  $('dLabel').onclick = () => { viewDay = today(); render(); }; $('dLabel').style.cursor = 'pointer';
  $('moreDays').onclick = () => { dayLimit += DAY_PAGE; render(); };
  $('wPlus').onclick = () => setWater(((S.water[viewDay] && !S.water[viewDay].deleted) ? S.water[viewDay].glasses : 0) + 1);
  $('wMinus').onclick = () => setWater(((S.water[viewDay] && !S.water[viewDay].deleted) ? S.water[viewDay].glasses : 0) - 1);

  $('btnCamera').onclick = () => $('fileCamera').click(); $('btnGallery').onclick = () => $('fileGallery').click();
  $('fileCamera').onchange = e => takePhoto(e.target.files[0]); $('fileGallery').onchange = e => takePhoto(e.target.files[0]);
  $('photoClear').onclick = clearPhoto;
  $('btnManual').onclick = () => openMeal({ name:$('desc').value.trim().slice(0, 80), type:$('cType').value });
  $('addForm').addEventListener('submit', async ev => {
    ev.preventDefault(); setErr('');
    const text = $('desc').value.trim();
    if (!text && !photo) { setErr('Add a photo or describe the meal first.'); return; }
    if (!getKey()) { toast('Add your Gemini API key first.', true); openSettings(); return; }
    const btn = $('btnEstimate'); btn.disabled = true; btn.textContent = 'Estimating\u2026';
    try {
      const r = await estimate(text, photo);
      openMeal({ name:r.name, kcal:r.kcal, protein:r.protein, carbs:r.carbs, fat:r.fat, type:$('cType').value, source:photo ? 'photo' : 'text',
        thumb:photo && S.profile.thumbs !== '0' ? photo.thumb : '', info:'Confidence: ' + r.confidence + '.' + (r.assumptions ? ' ' + r.assumptions : '') + ' Estimates can be off by 20-30%, so adjust the portion if needed.' });
    } catch (e) { if (e.nokey) { openSettings(); } else setErr(e.message); }
    finally { btn.disabled = false; btn.textContent = 'Estimate calories'; }
  });

  // meal dialog
  [0.5, 1, 1.5, 2].forEach(q => { const b = el('button', 'chip', q + '\u00D7'); b.type = 'button'; b.dataset.q = q; b.onclick = () => { $('m_qty').value = q; fieldsFromBase(); }; $('qChips').appendChild(b); });
  $('m_qty').oninput = fieldsFromBase;
  ['m_kcal', 'm_p', 'm_c', 'm_f'].forEach(i => $(i).addEventListener('input', baseFromFields));
  $('mealForm').addEventListener('submit', saveMeal);
  $('m_cancel').onclick = () => $('mealDlg').close();
  $('m_del').onclick = () => { if (md.id) { put('meals', md.id, { deleted:true }); $('mealDlg').close(); toast('Entry deleted.'); } };
  $('m_fav').onclick = () => {
    const name = $('m_name').value.trim(); if (!name) return;
    const favs = (S.profile.favs || []).filter(f => f.name.toLowerCase() !== name.toLowerCase());
    favs.unshift({ name, kcal:r0(num($('m_kcal').value)), protein:r1(num($('m_p').value)), carbs:r1(num($('m_c').value)), fat:r1(num($('m_f').value)), type:$('m_type').value });
    touchProfile({ favs:favs.slice(0, 30) }); toast('Added to favourites.');
  };

  // plan dialog
  $('btnPlan').onclick = openPlan; $('p_cancel').onclick = () => $('planDlg').close();
  $('planForm').addEventListener('submit', savePlan);
  $('planForm').addEventListener('input', planPreview);
  $('p_units').onchange = () => {
    const to = $('p_units').value, from = planUnits; if (to === from) return;
    const cm = cmFromForm(), conv = v => (v ? r1(to === 'imperial' ? v * LB : v / LB) : '');
    $('p_w').value = conv(num($('p_w').value)); $('p_tw').value = conv(num($('p_tw').value));
    showUnits(to);
    if (cm) { const inch = cm / 2.54; $('p_cm').value = r1(cm); $('p_ft').value = Math.floor(inch / 12); $('p_in').value = Math.min(11, Math.round(inch % 12)); }
    planPreview();
  };
  $('planSignIn').onclick = () => { $('planDlg').close(); openSettings(); };

  // weights
  $('wForm').addEventListener('submit', ev => {
    ev.preventDefault();
    const kg = toKg(num($('wVal').value)), day = $('wDay').value;
    if (!isDay(day) || !(kg >= 20 && kg <= 400)) { toast('Enter a valid weight.', true); return; }
    put('weights', day, { day, weight_kg:Math.round(kg * 100) / 100, deleted:false }); $('wVal').value = ''; toast('Weight logged.');
  });
  $('wDay').max = today();

  // settings
  $('btnSettings').onclick = openSettings; $('s_close').onclick = () => $('setDlg').close();
  $('syncChip').onclick = () => { if (!sb || !user) openSettings(); else { syncNow(); toast('Syncing\u2026'); } };
  $('s_keysave').onclick = saveKey;
  $('s_keyclear').onclick = () => { localStorage.removeItem(LS_KEY); if (S.profile.cloudKey) touchProfile({ cloudKey:'' }); $('s_key').placeholder = 'Paste your key'; setMsg('s_keymsg', 'Key removed.'); };
  $('s_theme').onchange = () => { localStorage.setItem(LS_THEME, $('s_theme').value); applyTheme(); };
  $('s_water').onchange = () => touchProfile({ waterGoal:Math.min(30, Math.max(1, Math.round(num($('s_water').value, 8)))) });
  $('s_thumbs').onchange = () => touchProfile({ thumbs:$('s_thumbs').value });
  $('s_keysync').onchange = () => { const k = getKey(); if (!user) return; if ($('s_keysync').checked) { if (k) touchProfile({ cloudKey:k }); else { $('s_keysync').checked = false; setMsg('s_keymsg', 'Save a key first.', 'bad'); } } else touchProfile({ cloudKey:'' }); };
  $('d_json').onclick = exportJson; $('d_csv').onclick = exportCsv; $('d_import').onclick = () => $('d_file').click();
  $('d_file').onchange = e => { const f = e.target.files[0]; if (!f) return; const r = new FileReader(); r.onload = () => importJson(String(r.result)); r.readAsText(f); e.target.value = ''; };

  // auth
  $('authForm').addEventListener('submit', ev => { ev.preventDefault(); authSubmit(false); });
  $('a_up').onclick = () => authSubmit(true);
  $('a_sync').onclick = () => { syncNow(); setMsg('a_msg', 'Syncing\u2026'); setTimeout(() => setMsg('a_msg', ''), 2500); };
  $('a_out').onclick = async () => { await sb.auth.signOut(); user = null; if (chan) { sb.removeChannel(chan); chan = null; } setSync('out'); };

  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyTheme);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) scheduleSync(200); });
  window.addEventListener('online', () => scheduleSync(300));
  window.addEventListener('offline', () => { if (user) setSync('offline'); });
  setInterval(() => scheduleSync(0), 120000);
}

/* ---------------- boot ---------------- */
async function boot() {
  applyTheme(); bind(); render();
  if (!sb) { setSync('off'); firstRunCheck(); return; }
  setSync('out');
  sb.auth.onAuthStateChange((ev, session) => {
    const had = !!user; user = session ? session.user : null;
    if (user && (!had || ev === 'SIGNED_IN')) { if (!had) setTimeout(onSignedIn, 0); }
    if (!user) setSync('out');
  });
  const { data } = await sb.auth.getSession();
  if (!data.session) firstRunCheck();
}
boot();
})();
