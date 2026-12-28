'use strict';
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const view = $('#view'), dlg = $('#dlg');

/* ---------- Storage on this device (IndexedDB, or memory if it is unavailable) ---------- */
let mem = null, dbp = null;
function open() {
  return dbp ||= new Promise(res => {
    const fail = () => { mem = new Map(); res(null); };
    try {
      const q = indexedDB.open('weight-tracker', 1);
      q.onupgradeneeded = () => q.result.createObjectStore('kv');
      q.onsuccess = () => res(q.result);
      q.onerror = fail;
    } catch { fail(); }
  });
}
async function kv(mode, fn) {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction('kv', mode), r = fn(t.objectStore('kv'));
    t.oncomplete = () => res(r.result);
    t.onerror = t.onabort = () => rej(t.error);
  });
}
async function getKV(k) { await open(); return mem ? mem.get(k) : kv('readonly', s => s.get(k)); }
async function setKV(k, v) { await open(); return mem ? void mem.set(k, v) : kv('readwrite', s => s.put(v, k)); }
async function delKV(k) { await open(); return mem ? void mem.delete(k) : kv('readwrite', s => s.delete(k)); }

/* ---------- Records ----------
   One record per day for weight and waist, with the date as its id. Meals have ids starting "meal-"
   and weekly check-ins have ids starting "check-".
   Workouts from FIT files have ids "run-" plus their start time, so each is added only once.
   One record is called "goal".
   Deleted records stay as markers so that deletions reach every device. */
let recs = {}, demo = false;
const DATE = /^\d{4}-\d\d-\d\d$/, MEAL = /^meal-[a-z0-9]{6,40}$/, CHECK = /^check-\d{4}-\d\d-\d\d$/, RUN = /^run-\d{9,11}$/;
const num = v => typeof v === 'number' && isFinite(v) ? v : null;
const WENT = { yes: 'Did it', partly: 'Partly', no: 'Not this time' };
function clean(r) {
  if (!r || typeof r.updatedAt !== 'string') return null;
  const o = { id: r.id, updatedAt: r.updatedAt };
  if (r.deleted) return DATE.test(r.id) || MEAL.test(r.id) || CHECK.test(r.id) || RUN.test(r.id) || r.id === 'goal' ? { ...o, deleted: true } : null;
  if (r.id === 'goal') return num(r.start) && num(r.goal) ? { ...o, start: r.start, goal: r.goal, ...(DATE.test(r.by) ? { by: r.by } : {}), ...(DATE.test(r.keep) ? { keep: r.keep } : {}) } : null;
  if (RUN.test(r.id)) return DATE.test(r.date) && num(r.sec) !== null ? { ...o, date: r.date, sport: num(r.sport) ?? 0, km: num(r.km) || 0, sec: r.sec, ...(num(r.hr) ? { hr: r.hr } : {}), ...(num(r.kj) ? { kj: r.kj } : {}) } : null;
  if (CHECK.test(r.id)) return typeof r.action === 'string' ? { ...o, action: r.action.slice(0, 140), ...(WENT[r.went] ? { went: r.went } : {}), ...(num(r.mins) !== null ? { mins: r.mins } : {}), ...(num(r.km) !== null ? { km: r.km } : {}), ...(num(r.vo2) ? { vo2: r.vo2 } : {}) } : null;
  if (MEAL.test(r.id)) return DATE.test(r.date) ? { ...o, date: r.date, name: String(r.name || 'Meal').slice(0, 80), p: num(r.p) || 0, f: num(r.f) || 0, c: num(r.c) || 0 } : null;
  if (!DATE.test(r.id) || !(num(r.kg) || num(r.waist))) return null;
  return { ...o, ...(num(r.kg) ? { kg: r.kg } : {}), ...(num(r.waist) ? { waist: r.waist } : {}) };
}
async function put(r) {
  const prev = recs[r.id]?.updatedAt || '';
  let now = new Date().toISOString();
  if (now <= prev) now = new Date(Date.parse(prev) + 1).toISOString();
  recs[r.id] = { ...r, updatedAt: now };
  if (demo) return;
  await setKV('recs', recs);
  syncSoon();
}
const daily = k => Object.values(recs).filter(r => DATE.test(r.id) && !r.deleted && r[k]).sort((a, b) => a.id < b.id ? -1 : 1);
const entries = () => daily('kg'), waists = () => daily('waist');
// A day's record can hold a weight, a waist or both. Changing one leaves the other alone.
async function setPart(date, key, value) {
  const r = recs[date] && !recs[date].deleted ? recs[date] : {}, n = { id: date };
  for (const k of ['kg', 'waist']) { const v = k === key ? value : r[k]; if (v) n[k] = v; }
  await put(n.kg || n.waist ? n : { id: date, deleted: true });
}
const meals = () => Object.values(recs).filter(r => MEAL.test(r.id) && !r.deleted).sort((a, b) => a.date + a.id < b.date + b.id ? -1 : 1);
const sum = ms => ms.reduce((t, m) => ({ p: t.p + m.p, f: t.f + m.f, c: t.c + m.c }), { p: 0, f: 0, c: 0 });
// Energy in kilojoules from the standard factors: protein 17, fat 37, carbohydrate 17 kJ per gram.
const kj = t => Math.round(17 * t.p + 37 * t.f + 17 * t.c);
const goalRec = () => recs.goal && !recs.goal.deleted ? recs.goal : null;

/* ---------- Dates, numbers ---------- */
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => iso(new Date());
const dayNo = s => Date.UTC(+s.slice(0, 4), s.slice(5, 7) - 1, +s.slice(8)) / 864e5;
const fmtDay = (n, o) => new Date(n * 864e5).toLocaleDateString('en-AU', { timeZone: 'UTC', ...o });
const fmt = (s, year) => s === today() ? 'Today' : fmtDay(dayNo(s), { weekday: 'short', day: 'numeric', month: 'short', ...(year || s.slice(0, 4) !== today().slice(0, 4) ? { year: 'numeric' } : {}) });
const k1 = x => (Math.round(x * 10) / 10).toFixed(1);
const parse = s => { const x = parseFloat(String(s).trim().replace(',', '.')); return isFinite(x) ? Math.round(x * 100) / 100 : null; };

/* ---------- Trend ----------
   Smoothed weight or waist: each reading moves the trend part of the way, more after a gap.
   Pace: straight-line fit through the last 28 days of readings. */
function withTrend(es) {
  let t = null, last = null;
  return es.map(e => {
    const d = dayNo(e.id);
    t = t === null ? e.kg : t + (1 - Math.pow(0.88, d - last)) * (e.kg - t);
    last = d;
    return { ...e, d, t };
  });
}
const waistTrend = () => withTrend(waists().map(e => ({ id: e.id, kg: e.waist })));
// Straight line through readings: change per day, and its standard error with at least "floor" of day-to-day scatter.
function fit(p, floor) {
  const n = p.length, mx = p.reduce((t, e) => t + e.d, 0) / n, my = p.reduce((t, e) => t + e.kg, 0) / n;
  let xy = 0, xx = 0, r2 = 0;
  for (const e of p) { xy += (e.d - mx) * (e.kg - my); xx += (e.d - mx) ** 2; }
  const b = xy / xx;
  for (const e of p) r2 += (e.kg - my - b * (e.d - mx)) ** 2;
  return { b, se: Math.max(floor, Math.sqrt(r2 / (n - 2))) / Math.sqrt(xx) };
}
function waistText() {
  const all = waistTrend(), now = dayNo(today()), p = all.filter(e => e.d > now - 56);
  if (!all.length) return '';
  if (p.length < 12 || p.at(-1).d - p[0].d < 27) return 'Your rate of change appears after four weeks, with at least 12 measurements.';
  const { b, se } = fit(p, .7), weeks = Math.round((p.at(-1).d - p[0].d + 1) / 7);
  return Math.abs(b) < 2 * se ? `No clear change over the past ${weeks} weeks.` : `${b < 0 ? 'Down' : 'Up'} about ${k1(Math.abs(b) * 28)} cm every four weeks, over the past ${weeks} weeks.`;
}
function pace(es) {
  if (!es.length) return null;
  const end = es.at(-1).d, p = es.filter(e => e.d > end - 28);
  if (p.length < 4 || end - p[0].d < 10) return null;
  const mx = p.reduce((s, e) => s + e.d, 0) / p.length, my = p.reduce((s, e) => s + e.kg, 0) / p.length;
  let a = 0, b = 0;
  for (const e of p) { a += (e.d - mx) * (e.kg - my); b += (e.d - mx) ** 2; }
  return a / b * 7;
}

/* ---------- Home ---------- */
let measure = 'kg', range = 90, showAll = false, page = 'home';
function dial(g, now) {
  const W = 340, a = 12, b = W - 12, span = g.goal - g.start;
  const f = Math.max(0, Math.min(1, (now - g.start) / span)), x = a + f * (b - a);
  const kg = Math.abs(span), step = kg <= 14 ? 0.5 : kg <= 30 ? 1 : 2;
  let s = '';
  for (let i = 0, n = Math.floor(kg / step + 1e-6); i <= n; i++) {
    const p = a + i * step / kg * (b - a), big = i % (step === .5 ? 2 : 5) === 0;
    s += `<path d="M${p.toFixed(1)} 34V${big ? 20 : 26}" stroke="var(--${p <= x + .1 ? 'brand' : 'muted'})" stroke-width="${big ? 2 : 1.3}" opacity="${p <= x + .1 ? 1 : .55}"/>`;
  }
  return `<svg class="dial" viewBox="0 0 ${W} 58" role="img" aria-label="${Math.round(f * 100)} per cent of the way from ${k1(g.start)} to ${k1(g.goal)} kilograms">
   ${s}<path d="M${x} 38V10" stroke="var(--needle)" stroke-width="3" stroke-linecap="round"/><path d="M${x - 6} 4h12l-6 9z" fill="var(--needle)"/>
   <g font-size="13" fill="var(--muted)"><text x="${a - 8}" y="54">Start ${k1(g.start)}</text><text x="${b + 8}" y="54" text-anchor="end">Goal ${k1(g.goal)}</text></g></svg>`;
}
function home() {
  const es = withTrend(entries()), g = goalRec();
  $('#title').textContent = demo ? 'Sample data' : 'Weight';
  $('#back').hidden = !demo; $('#cog').hidden = demo; $('#add').hidden = false;
  if (!es.length) {
    view.innerHTML = `<section class="card"><h2>Start with today's weight</h2>
      <p>Weigh yourself at about the same time each day, such as in the morning before breakfast. The app draws a smooth trend through the daily ups and downs.</p>
      <button class="btn alt" id="demo">Look around with sample data</button></section>
      <section class="card"><h2>Already using this on another device?</h2><p>Connect Dropbox in Settings to bring your records here.</p><button class="text" id="toSet">Open Settings</button></section>${foodCard()}${runCard()}`;
    bindFood(); bindRuns();
    $('#demo').onclick = startDemo; $('#toSet').onclick = () => { location.hash = 'settings'; };
    return;
  }
  const l = es.at(-1), gap = dayNo(today()) - l.d, away = gap >= 7, p = away ? null : pace(es);
  const week = es.filter(e => e.d > dayNo(today()) - 7).length;
  let goalHtml;
  if (g?.keep) goalHtml = keepHtml(g, l.t);
  else if (g) {
    const down = g.goal < g.start, done = down ? l.t <= g.goal : l.t >= g.goal, moved = l.t - g.start;
    const left = Math.abs(l.t - g.goal);
    let line = done ? 'Your trend has reached your goal.' : `${Math.abs(moved) < .05 ? 'Your trend hasn\'t changed since you started' : `Your trend is ${moved < 0 ? 'down' : 'up'} ${k1(Math.abs(moved))} kg since you started`}, with ${k1(left)} kg to go.`;
    if (!done && p && Math.abs(p) >= .1 && (p < 0) === down) {
      const days = left / Math.abs(p) * 7;
      if (days < 730) line += ` At this pace you'd get there around ${fmtDay(l.d + days, { month: 'long', year: 'numeric' })}.`;
    }
    if (!done && g.by) {
      const wk = (dayNo(g.by) - dayNo(today())) / 7;
      if (wk <= 0) line += ` Your target date was ${fmt(g.by, true)}.`;
      else {
        const need = left / Math.max(wk, 1);
        line += ` Reaching it by ${fmt(g.by, true)} takes about ${need < .1 ? 'less than 0.1' : k1(need)} kg a week.`;
        if (down && need > 1.05) line += ' That is quicker than the 0.5 to 1 kg a week often suggested, so a later date may suit you better.';
      }
    }
    goalHtml = dial(g, l.t) + `<p class="pace">${line}</p>${done ? '<p class="small muted">Keeping weight off works best with its own plan. The app can watch a range of 2 kg either side of your goal and tell you early if your trend drifts out of it.</p><div class="btns"><button class="btn" id="keep">Keep it off</button><button class="btn alt" id="goal">Set a new goal</button></div>' : '<button class="text" id="goal">Change goal</button>'}`;
  } else goalHtml = '<p class="pace"></p><button class="btn alt" id="goal">Set a goal</button>';
  const paceTxt = away ? '' : p === null ? 'Your weekly pace appears after about 10 days of readings.' : Math.abs(p) < .1 ? 'Holding steady over the past four weeks.' : `${p < 0 ? 'Losing' : 'Gaining'} about ${k1(Math.abs(p))} kg a week.`;
  const fast = p !== null && p < -1.05 ? '<p class="note">This is quicker than the 0.5 to 1 kg a week often suggested. If it continues, or you aren\'t trying to lose this much, talk to your GP.</p>' : '';
  const list = [...es.map(e => ({ id: e.id, kg: e.kg })), ...waists().map(e => ({ id: e.id, waist: e.waist }))].sort((a, b) => a.id < b.id || (a.id === b.id && a.waist) ? 1 : -1), shown = showAll ? list : list.slice(0, 7);
  const back = `${away ? `<section class="card"><h2>Welcome back</h2><p style="margin:0">Your last weigh-in was ${gap} days ago. Record today's weight and carry on from there. There's nothing to catch up on.</p></section>` : ''}`;
  view.innerHTML = `<section class="card hero">
     <div class="now"><div><div class="muted small">${fmt(l.id)}</div><div class="big">${k1(l.kg)}<small>kg</small></div></div>
     <div class="side"><span class="muted small">Trend</span><b>${k1(l.t)} kg</b></div></div>
     ${goalHtml}${away ? '' : `<p class="note" style="color:var(--ink)">${paceTxt} ${week} weigh-in${week === 1 ? '' : 's'} in the past 7 days.</p>`}${fast}</section>${back}
   ${checkCard()}
   <section class="card"><div class="seg" role="group" aria-label="Chart shows">${Object.entries(SHOW).map(([k, m]) => `<button data-k="${k}" aria-pressed="${measure === k}">${m.name}</button>`).join('')}</div>
     <div class="seg" role="group" aria-label="Chart period">${[[30, '1 month'], [90, '3 months'], [365, '1 year'], [0, 'All']].map(([n, t]) => `<button data-r="${n}" aria-pressed="${n === range}">${t}</button>`).join('')}</div>
     <div class="read" id="read"></div><svg id="chart" height="220" role="img" aria-label="Weight over time"></svg>
     <div class="key" id="key"></div><p class="small" id="cnote" style="margin:8px 0 0"></p><button class="btn alt" id="addWaist2" style="margin-top:12px" ${measure === 'waist' ? '' : 'hidden'}>Add waist</button></section>
   ${threeCard(es, g, l.t)}
   ${foodCard()}
   ${runCard()}
   <section class="card"><h2>Weight and waist</h2><div class="btns"><button class="btn alt" id="addWaist">Add waist</button></div><ul>${shown.map(e => e.kg ? `<li><button class="row" data-id="${e.id}"><span>${fmt(e.id)}</span><span></span><b>${k1(e.kg)} kg</b></button></li>` : `<li><button class="row" data-waist="${e.id}"><span>${fmt(e.id)}</span><span class="muted small">Waist</span><b>${k1(e.waist)} cm</b></button></li>`).join('')}</ul>
     ${list.length > 7 ? `<button class="text" id="more">${showAll ? 'Show fewer' : `Show all ${list.length}`}</button>` : ''}</section>`;
  $('#goal').onclick = goalForm; bindFood(); bindRuns(); $('#check').onclick = checkForm; $('#addWaist').onclick = $('#addWaist2').onclick = () => waistForm();
  view.querySelectorAll('[data-waist]').forEach(b => b.onclick = () => waistForm(b.dataset.waist));
  if ($('#keep')) $('#keep').onclick = async () => { await put({ ...g, keep: today() }); home(); };
  view.querySelectorAll('[data-r]').forEach(b => b.onclick = () => { range = +b.dataset.r; view.querySelectorAll('[data-r]').forEach(x => x.setAttribute('aria-pressed', x === b)); chart(es, g); });
  view.querySelectorAll('[data-k]').forEach(b => b.onclick = () => { measure = b.dataset.k; $('#addWaist2').hidden = measure !== 'waist'; view.querySelectorAll('[data-k]').forEach(x => x.setAttribute('aria-pressed', x === b)); chart(es, g); });
  view.querySelectorAll('[data-id]').forEach(b => b.onclick = () => entryForm(b.dataset.id));
  if ($('#more')) $('#more').onclick = () => { const y = scrollY; showAll = !showAll; home(); scrollTo(0, y); };
  chart(es, g);
}

const SHOW = {
  kg: { name: 'Weight', unit: 'kg' },
  waist: { name: 'Waist', unit: 'cm', empty: 'Tap Add waist below to start' },
  km: { name: 'Running', unit: 'km', key: 'Kilometres run in each 7 days', empty: 'Add a run, or type your distance at the check-in' },
  vo2: { name: 'VO2 max', unit: 'mL/kg/min', key: 'VO2 max from your weekly check-ins', empty: 'Add your VO2 max at the weekly check-in' },
};
// Weight and waist show readings and their trend. The others are recorded less often, so their line joins the readings.
function chart(es, g) {
  const sel = SHOW[measure], waist = measure === 'waist', other = !waist && measure !== 'kg', unit = sel.unit;
  if (waist) { es = waistTrend(); g = null; }
  if (other) {
    const src = measure === 'km' ? runPoints() : checks().map(c => [c.id.slice(6), c[measure]]);
    es = src.filter(x => num(x[1]) !== null).map(([id, v]) => ({ id, d: dayNo(id), kg: v, t: v })); g = null;
  }
  $('#chart').setAttribute('aria-label', `${sel.name} over time`);
  $('#key').innerHTML = other ? '<span><i style="width:18px;height:3px;background:var(--series)"></i>' + sel.key + '</span>'
    : `<span><i style="width:18px;height:3px;background:var(--series)"></i>Trend</span><span><i style="width:7px;height:7px;border-radius:50%;background:var(--dot)"></i>${waist ? 'Measurements' : 'Weigh-ins'}</span>${g ? '<span><i style="width:18px;border-top:2px dashed var(--needle)"></i>Goal</span>' : ''}`;
  $('#cnote').textContent = waist ? waistText() : '';
  const el = $('#chart'), W = el.clientWidth || 320, H = 220, L = 34, R = 8, T = 10, B = 24;
  el.setAttribute('viewBox', `0 0 ${W} ${H}`);
  const none = t => { el.innerHTML = `<text x="${W / 2}" y="110" text-anchor="middle" font-size="14" fill="var(--muted)">${t}</text>`; $('#read').textContent = ''; el.onpointermove = el.onpointerdown = null; };
  if (!es.length) return none(sel.empty);
  const end = Math.max(es.at(-1).d, dayNo(today()));
  let from = range ? end - range : es[0].d;
  if (from > end - 7) from = end - 7;
  const p = es.filter(e => e.d >= from), read = $('#read');
  if (!p.length) return none(other || waist ? 'Nothing recorded in this period' : 'No weigh-ins in this period');
  const vals = p.flatMap(e => [e.kg, e.t]);
  let lo = Math.min(...vals), hi = Math.max(...vals);
  // Show the goal line when it is near the readings, or on the All view.
  if (g && (range === 0 || (g.goal > lo - 4 && g.goal < hi + 4))) { lo = Math.min(lo, g.goal); hi = Math.max(hi, g.goal); }
  if (hi - lo < 2) { const m = (hi + lo) / 2; lo = m - 1; hi = m + 1; }
  const st = [.5, 1, 2, 5, 10, 20, 50].find(s => (hi - lo) / s <= 5) || 100;
  lo = Math.max(0, Math.floor(lo / st) * st); hi = Math.ceil(hi / st) * st;
  const X = d => L + (d - from) / (end - from) * (W - L - R), Y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  let s = '';
  for (let v = lo; v <= hi + 1e-6; v += st) s += `<path d="M${L} ${Y(v)}H${W - R}" stroke="var(--line)"/><text x="${L - 7}" y="${Y(v) + 4}" text-anchor="end" font-size="12" fill="var(--muted)">${st < 1 ? v.toFixed(1) : v}</text>`;
  const long = end - from > 200;
  for (let i = 0; i < 4; i++) { const d = from + (end - from) * i / 3; s += `<text x="${X(d)}" y="${H - 5}" text-anchor="${i === 0 ? 'start' : i === 3 ? 'end' : 'middle'}" font-size="12" fill="var(--muted)">${fmtDay(Math.round(d), long ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' })}</text>`; }
  if (g && g.goal >= lo && g.goal <= hi) s += `<path d="M${L} ${Y(g.goal)}H${W - R}" stroke="var(--needle)" stroke-width="2" stroke-dasharray="6 5"/>`;
  s += p.map(e => `<circle cx="${X(e.d).toFixed(1)}" cy="${Y(e.kg).toFixed(1)}" r="${other ? 4 : p.length > 120 ? 1.6 : 2.6}" fill="var(--${other ? 'series' : 'dot'})"/>`).join('');
  s += `<path d="${p.map((e, i) => `${i ? 'L' : 'M'}${X(e.d).toFixed(1)} ${Y(e.t).toFixed(1)}`).join('')}" fill="none" stroke="var(--series)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><g id="cur"></g>`;
  el.innerHTML = s;
  const pick = e => {
    read.innerHTML = `<span class="muted">${fmt(e.id)}</span><span>${k1(e.kg)} ${unit}${other ? '' : `, trend ${k1(e.t)}`}</span>`;
    $('#cur').innerHTML = `<circle cx="${X(e.d)}" cy="${Y(e.t)}" r="6" fill="var(--needle)" stroke="var(--card)" stroke-width="2"/>`;
  };
  pick(p.at(-1));
  el.onpointerdown = el.onpointermove = ev => {
    const x = (ev.clientX - el.getBoundingClientRect().left) * W / el.getBoundingClientRect().width;
    pick(p.reduce((a, b) => Math.abs(X(b.d) - x) < Math.abs(X(a.d) - x) ? b : a));
  };
}

/* ---------- Keeping it off: a range of 2 kg either side of the goal ---------- */
const BAND = 2;
function keepHtml(g, t) {
  const lo = g.goal - BAND, hi = g.goal + BAND, a = 60, b = 280, x = Math.max(12, Math.min(328, a + (t - lo) / (hi - lo) * (b - a)));
  const txt = t > hi ? `Your trend is ${k1(t - g.goal)} kg above your goal. A small rise is easier to turn around early. Recording your meals for a few days can show what has changed, and your next check-in is a good time to choose one thing to do.`
    : t < lo ? `Your trend is ${k1(g.goal - t)} kg below your goal. If you aren't trying to lose more, talk to your GP.`
    : `Your trend is within your range of ${k1(lo)} to ${k1(hi)} kg.`;
  return `<svg class="dial" viewBox="0 0 340 58" role="img" aria-label="Trend ${k1(t)} kilograms, range ${k1(lo)} to ${k1(hi)}">
   <path d="M12 28H328" stroke="var(--line)" stroke-width="6" stroke-linecap="round"/><path d="M${a} 28H${b}" stroke="var(--brand)" stroke-width="6" stroke-linecap="round"/><path d="M170 20V36" stroke="var(--brand)" stroke-width="2"/>
   <path d="M${x} 38V10" stroke="var(--needle)" stroke-width="3" stroke-linecap="round"/><path d="M${x - 6} 4h12l-6 9z" fill="var(--needle)"/>
   <g font-size="13" fill="var(--muted)" text-anchor="middle"><text x="${a}" y="54">${k1(lo)}</text><text x="170" y="54">Goal ${k1(g.goal)}</text><text x="${b}" y="54">${k1(hi)}</text></g></svg>
   <p class="pace">${txt}</p><button class="text" id="goal">Change goal</button>`;
}

/* ---------- Weekly check-in: look at the trend, then choose one small action ---------- */
const checks = () => Object.values(recs).filter(r => CHECK.test(r.id) && !r.deleted).sort((a, b) => a.id < b.id ? -1 : 1);
const checkDay = c => dayNo(c.id.slice(6));
function checkCard() {
  const cs = checks(), c = cs.at(-1), due = !c || dayNo(today()) - checkDay(c) >= 7, past = cs.slice(0, -1).reverse().slice(0, 8);
  // How an action went is recorded at the following check-in.
  const old = past.map((x, i) => { const after = cs[cs.length - 1 - i]; return `<li>${fmt(x.id.slice(6))}: ${esc(x.action)}${after.went ? ` <span class="muted">(${WENT[after.went].toLowerCase()})</span>` : ''}</li>`; }).join('');
  return `<section class="card"><h2>${due ? 'Weekly check-in' : 'This week'}</h2>
    ${due ? `<p>${c ? 'See how your week went and choose your next small step.' : 'Choose one small thing to do this week. The app asks how it went in seven days.'}</p>` : `<p class="act">${esc(c.action)}</p><p class="small muted">Next check-in ${fmtDay(checkDay(c) + 7, { weekday: 'long', day: 'numeric', month: 'long' })}</p>`}
    ${c && !due ? ranText(c) : ''}
    <button class="btn alt" id="check">${due ? 'Start check-in' : 'Change'}</button>
    ${old ? `<details><summary>Past check-ins</summary><ul class="past">${old}</ul></details>` : ''}</section>`;
}
// Running uses roughly 4.2 kJ for each kilogram of body weight per kilometre, at almost any pace.
function ranText(c) {
  const l = withTrend(entries()).at(-1), bits = [];
  if (c.km) bits.push(`ran ${k1(c.km)} km${l ? `, roughly ${(Math.round(c.km * l.t * 4.2 / 100) * 100).toLocaleString('en-AU')} kJ` : ''}`);
  if (c.mins) bits.push(`other exercise ${c.mins} min`);
  return bits.length ? `<p class="small">Week to ${fmt(c.id.slice(6))}: ${bits.join('; ')}.</p>` : '';
}
function weekText() {
  const es = withTrend(entries()), l = es.at(-1), now = dayNo(today());
  if (!l || now - l.d >= 7) return 'You have no weigh-ins from the past week. That\'s fine, just start again from here.';
  const ref = es.filter(e => e.d <= l.d - 6).at(-1);
  if (!ref || l.d - ref.d > 14) return 'There aren\'t enough readings yet to show a change in your trend.';
  const ch = l.t - ref.t, n = l.d - ref.d;
  return Math.abs(ch) < .1 ? `Your trend has held steady over the past ${n} days.` : `Your trend is ${ch < 0 ? 'down' : 'up'} ${k1(Math.abs(ch))} kg over the past ${n} days.`;
}
const IDEAS = ['Walk for 20 minutes after dinner', 'Have protein at breakfast', 'Pack lunch on work days', 'Swap one drink for water each day'];
function checkForm() {
  const cs = checks(), last = cs.at(-1), editing = last && dayNo(today()) - checkDay(last) < 7, prev = editing ? cs.at(-2) : last, cur = editing ? last : null, wk = cur ? {} : pastWeek();
  const f = sheet(`<h2>${editing ? 'Change this week' : 'Weekly check-in'}</h2>
    <p>${weekText()}</p>
    ${prev ? `<fieldset><legend>How did this go? <span>${esc(prev.action)}</span></legend><div class="opts">${Object.entries(WENT).map(([k, t]) => `<label><input type="radio" name="went" value="${k}" ${cur?.went === k ? 'checked' : ''}><span>${t}</span></label>`).join('')}</div></fieldset>` : ''}
    <label class="f">One small thing to do this week<input name="action" maxlength="140" autocomplete="off" placeholder="What, and when" value="${cur ? esc(cur.action) : ''}"></label>
    <div class="btns">${prev && !cur ? '<button type="button" class="btn alt chip" data-a="prev">Same again</button>' : ''}${IDEAS.map((t, i) => `<button type="button" class="btn alt chip" data-a="${i}">${t}</button>`).join('')}</div>
    <p class="small muted" id="tip">Naming a time or place makes it easier to remember.</p>
    <p class="sub">From your Health app (optional)</p>
    <div class="three">${[['km', 'Run, past 7 days (km)'], ['mins', 'Other exercise (min)'], ['vo2', 'Latest VO2 max']].map(([k, t]) => `<label class="f"><span>${t}</span><input name="${k}" inputmode="decimal" autocomplete="off" value="${cur ? cur[k] ?? '' : wk[k] ?? ''}"></label>`).join('')}</div>
    ${wk.n ? `<p class="small muted">Filled in from ${wk.n} workout${wk.n === 1 ? '' : 's'}. Change it if any are missing.</p>` : ''}
    <p class="err" role="alert"></p>
    <div class="btns"><button class="btn" type="submit" style="flex:1">Save</button><button class="btn alt" type="button" data-close>Cancel</button></div>`, async el => {
    const action = el.action.value.trim(), went = el.went?.value;
    if (!action) return 'Choose or write one thing to do.';
    const health = {};
    for (const [k, lo, hi, msg] of [['km', 0, 500, 'Enter the distance in kilometres, such as 24.5.'], ['mins', 0, 5000, 'Enter other exercise as minutes, such as 60.'], ['vo2', 10, 95, 'Enter VO2 max as shown in your Health app, such as 42.']]) {
      const t = el[k].value.trim(), v = t ? parse(t) : null;
      if (t && (v === null || v < lo || v > hi)) return msg;
      if (t) health[k] = v;
    }
    await put({ id: cur ? cur.id : `check-${today()}`, action, ...(went ? { went } : {}), ...health });
    toast('Saved');
  });
  f.querySelectorAll('[data-a]').forEach(b => b.onclick = () => { f.elements.action.value = b.dataset.a === 'prev' ? prev.action : IDEAS[b.dataset.a]; });
  f.querySelectorAll('[name=went]').forEach(r => r.onchange = () => { f.querySelector('#tip').textContent = r.value === 'yes' ? 'Naming a time or place makes it easier to remember.' : 'If it didn\'t fit your week, try a smaller version or a different time.'; });
}
const checkCsv = () => ['date,action,how_last_action_went,run_km_past_7_days,other_exercise_minutes_past_7_days,vo2max', ...checks().map(c => [c.id.slice(6), cell(c.action), c.went || '', c.km ?? '', c.mins ?? '', c.vo2 ?? ''].join(','))].join('\n') + '\n';

/* ---------- Effort, energy and fitness: three separate measures ----------
   Energy: works backwards from weight. A straight line through the past 4 to 8 weeks of readings gives
   the rate of change, and each kilogram is counted as 32,200 kJ. The range is two standard errors either way,
   assuming at least 0.5 kg of day-to-day scatter. Food and workout records are not used. */
const KJ_KG = 32200;
function energy(es) {
  const now = dayNo(today()), p = es.filter(e => e.d > now - 56);
  if (p.length < 12 || p.at(-1).d - p[0].d < 27 || now - p.at(-1).d >= 7) return null;
  const { b, se } = fit(p, .5), err = 2 * se;
  return { lo: (-b - err) * KJ_KG, hi: (-b + err) * KJ_KG, weeks: Math.round((p.at(-1).d - p[0].d + 1) / 7) };
}
const kjr = x => (Math.round(Math.abs(x) / 50) * 50).toLocaleString('en-AU');
function energyText(es, g, t) {
  const e = energy(es);
  if (!e) {
    const now = dayNo(today()), first = es.find(x => x.d > now - 56), due = first ? first.d + 27 : 0;
    return `<p class="small muted">${due > now ? `Your estimated daily deficit appears around ${fmtDay(due, { day: 'numeric', month: 'long' })}, once you have four weeks of weigh-ins.` : 'Your estimated daily deficit needs at least 12 weigh-ins spread over four weeks, with one in the past week.'}</p>`;
  }
  const say = e.lo > 0 ? `A deficit of roughly <b>${kjr(e.lo)} to ${kjr(e.hi)} kJ a day</b>` : e.hi < 0 ? `A surplus of roughly <b>${kjr(e.hi)} to ${kjr(e.lo)} kJ a day</b>`
    : `Too close to call, somewhere between a <b>deficit of ${kjr(e.hi)}</b> and a <b>surplus of ${kjr(e.lo)} kJ a day</b>`;
  const days = g && !g.keep && g.by && g.goal < t ? dayNo(g.by) - dayNo(today()) : 0;
  return `<p>${say}, over the past ${e.weeks} weeks.${days > 0 ? ` Your goal needs about ${kjr((t - g.goal) * KJ_KG / days)}.` : ''}</p>
    <p class="small muted">Worked out from your weight, so it already includes your food and exercise.${es.at(-1).d - es[0].d < 70 ? ' The first weeks can look better than they are, because some of the loss is water.' : ''}</p>`;
}
const paceOf = r => r.sec / r.km;
const steady = () => workouts().filter(r => r.sport === 1 && r.hr && r.km >= 3);
const avgHr = rs => rs.reduce((t, r) => t + r.hr, 0) / rs.length;
// Heart rate now and earlier, using only runs within 15 seconds per kilometre of the same pace.
function fitness() {
  const now = dayNo(today()), rs = steady().filter(r => dayNo(r.date) > now - 84);
  let best = null;
  for (const c of rs) {
    const near = rs.filter(r => Math.abs(paceOf(r) - paceOf(c)) <= 15), a = near.filter(r => dayNo(r.date) > now - 28), b = near.filter(r => dayNo(r.date) <= now - 28);
    const score = Math.min(a.length, b.length) * 1000 + near.length;
    if (a.length >= 3 && b.length >= 3 && (!best || score > best.score)) best = { score, pace: paceOf(c), now: avgHr(a), was: avgHr(b), n: a.length, m: b.length };
  }
  return best;
}
function fitnessText() {
  const f = fitness();
  if (!f) return '<p class="small muted">Your heart rate at a similar pace appears once you have three similar runs in the past four weeks, and three from the two months before.</p>';
  const d = Math.round(f.now) - Math.round(f.was);
  return `<p>At around ${mmss(Math.round(f.pace / 5) * 5)} per km, your heart rate averaged <b>${Math.round(f.now)} bpm</b> over the past four weeks, ${Math.abs(d) < 2 ? 'about the same as' : `<b>${Math.abs(d)} ${d < 0 ? 'lower' : 'higher'}</b> than`} in the two months before.</p>
    <p class="small muted">From ${f.n} recent and ${f.m} earlier runs. Lower at the same pace suggests you're fitter. Heat, hills and tiredness push it up.</p>`;
}
function effortText() {
  const w = pastWeek(), now = dayNo(today()), runs = workouts().filter(r => r.sport === 1), bits = [];
  if (w.km !== '') bits.push(`<b>${k1(w.km)} km</b> run`);
  if (w.mins !== '') bits.push(`<b>${w.mins} min</b> of other exercise`);
  const before = runs.length && dayNo(runs[0].date) <= now - 35 ? runs.filter(r => dayNo(r.date) <= now - 7 && dayNo(r.date) > now - 35).reduce((t, r) => t + r.km, 0) / 4 : 0;
  return bits.length ? `<p>${bits.join(' and ')} in the past 7 days.${before ? ` You averaged ${k1(before)} km a week over the four weeks before.` : ''}</p>` : '<p class="small muted">No workouts in the past 7 days.</p>';
}
const threeCard = (es, g, t) => `<section class="card three-way"><h2>Effort, energy and fitness</h2><h3>Effort</h3>${effortText()}<h3>Energy</h3>${energyText(es, g, t)}<h3>Fitness</h3>${fitnessText()}</section>`;
// For one run: how its heart rate compares with earlier runs of a similar pace and length.
function similar(r) {
  if (r.sport !== 1 || !r.hr || r.km < 3) return '';
  const d = dayNo(r.date), rs = steady().filter(x => +x.id.slice(4) < +r.id.slice(4) && dayNo(x.date) > d - 84 && Math.abs(paceOf(x) - paceOf(r)) <= 15 && x.km / r.km > .6 && x.km / r.km < 1.7);
  if (!rs.length) return '<p class="small muted">No earlier runs of a similar pace and length to compare with yet.</p>';
  const k = Math.round(r.hr - avgHr(rs));
  return `<p class="small">Heart rate was ${Math.abs(k) < 2 ? 'about the same as' : `<b>${Math.abs(k)} bpm ${k < 0 ? 'lower' : 'higher'}</b> than`} ${rs.length === 1 ? 'your one earlier run' : `the average of your ${rs.length} earlier runs`} of a similar pace and length.</p>`;
}

/* ---------- Workouts from FIT files ---------- */
const SPORTS = { 1: 'Run', 2: 'Ride', 4: 'Gym', 5: 'Swim', 10: 'Training', 11: 'Walk', 15: 'Row', 17: 'Hike' };
const sportName = r => SPORTS[r.sport] || 'Workout';
const workouts = () => Object.values(recs).filter(r => RUN.test(r.id) && !r.deleted).sort((a, b) => +a.id.slice(4) - +b.id.slice(4));
const mmss = x => `${Math.floor(Math.round(x) / 60)}:${String(Math.round(x) % 60).padStart(2, '0')}`;

// Reads only the summary of each session. The route and second-by-second records are skipped and never kept.
function readFit(buf) {
  const v = new DataView(buf), bad = () => { throw new Error('That is not a FIT workout file'); };
  if (buf.byteLength < 14 || v.getUint32(8, true) !== 0x5449462E) bad();
  const end = Math.min(buf.byteLength, v.getUint8(0) + v.getUint32(4, true)), defs = {}, sessions = [];
  let p = v.getUint8(0), offset = null;
  const val = (at, size, le) => { // whole numbers only, with "no value" returned as null
    if (size === 1) { const x = v.getUint8(at); return x === 0xFF ? null : x; }
    if (size === 2) { const x = v.getUint16(at, le); return x === 0xFFFF ? null : x; }
    if (size === 4) { const x = v.getUint32(at, le); return x === 0xFFFFFFFF ? null : x; }
    return null;
  };
  while (p < end) {
    const h = v.getUint8(p++), type = h & 0x80 ? (h >> 5) & 3 : h & 15;
    if (!(h & 0x80) && h & 0x40) {
      const le = v.getUint8(p + 1) === 0, d = { le, num: v.getUint16(p + 2, le), fields: [], size: 0 };
      let n = v.getUint8(p + 4); p += 5;
      for (; n--; p += 3) { d.fields.push([v.getUint8(p), v.getUint8(p + 1), d.size]); d.size += v.getUint8(p + 1); }
      if (h & 0x20) for (n = v.getUint8(p++); n--; p += 3) d.size += v.getUint8(p + 1);
      defs[type] = d;
    } else {
      const d = defs[type]; if (!d) bad();
      if (d.num === 18 || d.num === 34) {
        const m = {}; for (const [id, size, at] of d.fields) m[id] = val(p + at, size, d.le);
        if (d.num === 18) sessions.push(m); else if (m[5] && m[253]) offset = m[5] - m[253];
      }
      p += d.size;
    }
  }
  const out = sessions.filter(m => m[2] && m[8]).map(m => {
    const t = m[2] + 631065600; // FIT time starts at the end of 1989
    return { id: `run-${t}`, date: offset === null ? iso(new Date(t * 1000)) : new Date((t + offset) * 1000).toISOString().slice(0, 10), sport: m[5] ?? 0,
      km: Math.round((m[9] || 0) / 100) / 1000, sec: Math.round(m[8] / 1000), ...(m[16] ? { hr: m[16] } : {}), ...(m[11] ? { kj: Math.round(m[11] * 4.184) } : {}) };
  });
  if (!out.length) throw new Error('No workout summary found in that file');
  return out;
}
async function addWorkouts(list, again) {
  let n = 0;
  // A workout you deleted stays deleted, unless you choose its file yourself.
  for (const w of list) if (!recs[w.id] || (again && recs[w.id].deleted)) { await put(w); n++; }
  return n;
}
async function pickFiles(files) {
  let n = 0, same = 0, bad = 0;
  for (const f of files) try { const k = await addWorkouts(readFit(await f.arrayBuffer()), true); k ? n += k : same++; } catch { bad++; }
  redraw();
  toast([n && `${n} workout${n === 1 ? '' : 's'} added`, same && `${same} already here`, bad && `${bad} couldn't be read`].filter(Boolean).join(', '));
}
let allRuns = false;
const runLine = r => r.sport === 1 && r.km ? `${r.km.toFixed(2)} km, ${mmss(r.sec / r.km)} per km` : `${r.km ? `${r.km.toFixed(1)} km, ` : ''}${Math.round(r.sec / 60)} min`;
function runCard() {
  const ws = workouts().reverse(), list = allRuns ? ws : ws.slice(0, 5);
  return `<section class="card"><h2>Workouts</h2>${ws.length ? `<ul>${list.map(r => `<li><button class="row meal" data-w="${r.id}"><span>${sportName(r)}, ${fmt(r.date)}<small>${runLine(r)}</small></span><b>${r.hr ? `${r.hr} bpm` : ''}</b></button></li>`).join('')}</ul>${ws.length > 5 ? `<button class="text" id="moreW">${allRuns ? 'Show fewer' : `Show all ${ws.length}`}</button>` : ''}` : '<p class="muted">Add workout files from HealthFit to see your distance, pace and heart rate.</p>'}
    <div class="btns" style="margin:10px 0 0"><label class="btn alt pick">Add workout files<input type="file" id="fit" multiple></label></div></section>`;
}
function bindRuns() {
  $('#fit').onchange = e => { if (e.target.files.length) pickFiles([...e.target.files]); };
  if ($('#moreW')) $('#moreW').onclick = () => { const y = scrollY; allRuns = !allRuns; home(); scrollTo(0, y); };
  view.querySelectorAll('[data-w]').forEach(b => b.onclick = () => {
    const r = recs[b.dataset.w], row = (k, t) => t ? `<li class="kv"><span class="muted">${k}</span><b>${t}</b></li>` : '';
    const f = sheet(`<h2>${sportName(r)}, ${fmt(r.date)}</h2><ul>${row('Distance', r.km && `${r.km.toFixed(2)} km`)}${row('Time', mmss(r.sec))}${row('Pace', r.sport === 1 && r.km && `${mmss(r.sec / r.km)} per km`)}${row('Average heart rate', r.hr && `${r.hr} bpm`)}${row('Energy', r.kj && `${r.kj.toLocaleString('en-AU')} kJ`)}</ul>
      ${similar(r)}<p class="err"></p><div class="btns"><button class="btn" type="button" data-close style="flex:1">Close</button></div><button class="text warn" type="button" id="del">Delete this workout</button>`, () => {});
    f.querySelector('#del').onclick = async () => { await put({ id: r.id, deleted: true }); closeSheet(); toast('Deleted'); };
  });
}
// Totals for the past 7 days, used to fill in the weekly check-in.
function pastWeek() {
  const ws = workouts().filter(r => dayNo(r.date) > dayNo(today()) - 7), runs = ws.filter(r => r.sport === 1), other = ws.filter(r => r.sport !== 1);
  return { n: ws.length, km: runs.length ? Math.round(runs.reduce((t, r) => t + r.km, 0) * 10) / 10 : '', mins: other.length ? Math.round(other.reduce((t, r) => t + r.sec, 0) / 60) : '' };
}
// Running chart: totals for each 7 days up to today, after any distances typed in earlier.
function runPoints() {
  const runs = workouts().filter(r => r.sport === 1), typed = checks().filter(c => num(c.km) !== null).map(c => [c.id.slice(6), c.km]);
  if (!runs.length) return typed;
  const now = dayNo(today()), first = Math.min(...runs.map(r => dayNo(r.date))), n = Math.floor((now - first) / 7) + 1, tot = Array(n).fill(0);
  for (const r of runs) tot[Math.max(0, Math.floor((now - dayNo(r.date)) / 7))] += r.km;
  const day = i => new Date((now - i * 7) * 864e5).toISOString().slice(0, 10);
  return [...typed.filter(([d]) => dayNo(d) <= now - n * 7), ...tot.map((k, i) => [day(i), Math.round(k * 10) / 10]).reverse()];
}

/* ---------- Food diary ---------- */
let foodDay = null;
const g0 = x => String(Math.round(x));
const macros = t => `<div class="mac"><div><b>${g0(t.p)} g</b>Protein</div><div><b>${g0(t.f)} g</b>Fat</div><div><b>${g0(t.c)} g</b>Carbs</div><div><b>${kj(t).toLocaleString('en-AU')}</b>kJ</div></div>`;
function foodCard() {
  const ms = meals().filter(m => m.date === today());
  return `<section class="card"><h2>Food today</h2>${ms.length ? macros(sum(ms)) : '<p class="muted">No meals recorded today.</p>'}
    <div class="btns" style="margin:12px 0 0"><button class="btn alt" id="addMeal">Add meal</button><button class="btn alt" id="toFood">Food diary</button></div></section>`;
}
function bindFood() { $('#addMeal').onclick = () => mealForm(null, today()); $('#toFood').onclick = () => { foodDay = today(); location.hash = 'food'; }; }
function food() {
  foodDay ||= today();
  $('#title').textContent = 'Food diary'; $('#back').hidden = false; $('#cog').hidden = true; $('#add').hidden = false;
  const all = meals(), ms = all.filter(m => m.date === foodDay), n = dayNo(foodDay);
  const wk = all.filter(m => dayNo(m.date) > n - 7 && m.date <= foodDay), days = new Set(wk.map(m => m.date)).size;
  const avg = sum(wk); for (const k in avg) avg[k] /= days || 1;
  view.innerHTML = `<section class="card"><div class="day"><button class="ib" id="prev" aria-label="Previous day"><svg class="i" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg></button><h2>${fmt(foodDay)}</h2>
     <button class="ib" id="next" aria-label="Next day" ${foodDay >= today() ? 'disabled style="opacity:.3"' : ''}><svg class="i" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg></button></div>${macros(sum(ms))}</section>
   <section class="card"><h2>Meals</h2>${ms.length ? `<ul>${ms.map(m => `<li><button class="row meal" data-m="${m.id}"><span>${esc(m.name)}<small>Protein ${g0(m.p)} g, fat ${g0(m.f)} g, carbs ${g0(m.c)} g</small></span><b>${kj(m).toLocaleString('en-AU')} kJ</b></button></li>`).join('')}</ul>` : '<p class="muted">Nothing recorded for this day.</p>'}</section>
   ${days > 1 ? `<section class="card"><h2>Daily average, past 7 days</h2><p class="small muted">From the ${days} days with meals recorded</p>${macros(avg)}</section>` : ''}
   <p class="small muted">Energy is worked out from protein, fat and carbohydrate only, so alcohol and fibre aren't counted.</p>`;
  const go = k => { foodDay = new Date((n + k) * 864e5).toISOString().slice(0, 10); food(); };
  $('#prev').onclick = () => go(-1); $('#next').onclick = () => go(1);
  view.querySelectorAll('[data-m]').forEach(b => b.onclick = () => mealForm(b.dataset.m));
}
function mealForm(id, date) {
  const old = id && recs[id], seen = new Map();
  for (const m of meals().reverse()) if (!seen.has(m.name.toLowerCase()) && seen.size < 6) seen.set(m.name.toLowerCase(), m);
  const past = [...seen.values()], v = x => old ? String(old[x]) : '';
  const f = sheet(`<h2>${old ? 'Edit meal' : 'Add meal'}</h2>
    ${!old && past.length ? `<p class="small muted" style="margin:0 0 6px">Repeat a recent meal</p><div class="btns">${past.map((m, i) => `<button type="button" class="btn alt chip" data-p="${i}">${esc(m.name)}</button>`).join('')}</div>` : ''}
    <label class="f">Meal<input name="name" maxlength="80" autocomplete="off" value="${old ? esc(old.name) : ''}"></label>
    <div class="three">${[['p', 'Protein (g)'], ['f', 'Fat (g)'], ['c', 'Carbs (g)']].map(([k, t]) => `<label class="f">${t}<input name="${k}" inputmode="decimal" autocomplete="off" value="${v(k)}"></label>`).join('')}</div>
    <label class="f">Date<input type="date" name="date" max="${today()}" value="${old ? old.date : date || today()}"></label>
    <p class="err" role="alert"></p>
    <div class="btns"><button class="btn" type="submit" style="flex:1">Save</button><button class="btn alt" type="button" data-close>Cancel</button></div>
    ${old ? '<button class="text warn" type="button" id="del">Delete this meal</button>' : ''}`, async el => {
    const val = {};
    for (const k of ['p', 'f', 'c']) { const t = el[k].value.trim(); val[k] = t ? parse(t) : 0; if (val[k] === null || val[k] < 0 || val[k] > 1000) return 'Enter grams as numbers, such as 32.'; }
    if (!el.name.value.trim()) return 'Give the meal a name, such as Breakfast.';
    if (!(val.p + val.f + val.c)) return 'Enter at least one of protein, fat or carbs.';
    if (!DATE.test(el.date.value) || el.date.value > today()) return 'Choose today or an earlier date.';
    // Ids start with the time, so meals list in the order they were added.
    await put({ id: id || `meal-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8).padEnd(6, '0')}`, date: el.date.value, name: el.name.value.trim(), ...val });
    toast('Saved');
  });
  f.querySelectorAll('[data-p]').forEach(b => b.onclick = () => { const m = past[b.dataset.p]; for (const k of ['name', 'p', 'f', 'c']) f.elements[k].value = m[k]; });
  if (old) f.querySelector('#del').onclick = async () => { await put({ id, deleted: true }); closeSheet(); toast('Deleted'); };
}

/* ---------- Forms ---------- */
function sheet(html, submit) {
  dlg.innerHTML = `<form novalidate>${html}</form>`;
  const f = dlg.firstChild;
  f.onsubmit = async e => {
    e.preventDefault();
    const msg = await submit(f.elements);
    if (msg) f.querySelector('.err').textContent = msg; else closeSheet();
  };
  f.querySelector('[data-close]').onclick = closeSheet;
  dlg.showModal();
  return f;
}
function closeSheet() { dlg.close(); redraw(); }
dlg.onclick = e => { if (e.target === dlg) closeSheet(); };

function entryForm(id) {
  const old = id && recs[id], last = entries().at(-1), lastW = waists().at(-1);
  const f = sheet(`<h2>${old ? 'Edit weigh-in' : 'Record weight'}</h2>
    <div class="step"><button type="button" data-s="-0.1" aria-label="Less">−</button><input name="kg" inputmode="decimal" autocomplete="off" aria-label="Weight in kilograms" value="${old ? k1(old.kg) : last ? k1(last.kg) : ''}" placeholder="kg"><button type="button" data-s="0.1" aria-label="More">+</button></div>
    <label class="f">Date<input type="date" name="date" value="${id || today()}" max="${today()}"></label>
    ${old ? '' : `<label class="f">Waist in cm (optional)<input name="waist" inputmode="decimal" autocomplete="off" placeholder="${lastW ? `Last time ${k1(lastW.waist)}` : ''}"></label>`}
    <p class="err" role="alert"></p>
    <div class="btns"><button class="btn" type="submit" style="flex:1">Save</button><button class="btn alt" type="button" data-close>Cancel</button></div>
    ${old ? '<button class="text warn" type="button" id="del">Delete this weigh-in</button>' : ''}`, async el => {
    const kg = parse(el.kg.value), date = el.date.value, w = el.waist?.value.trim(), waist = w ? parse(w) : null;
    if (!(kg >= 25 && kg <= 400)) return 'Enter a weight in kilograms, such as 82.4.';
    if (!DATE.test(date) || date > today()) return 'Choose today or an earlier date.';
    if (w && !(waist >= 40 && waist <= 250)) return 'Enter the waist in centimetres, or leave it empty.';
    const day = recs[date] && !recs[date].deleted ? recs[date] : {}, there = day.kg;
    if (there && there !== kg && date !== id && !confirm(`You already have ${k1(recs[date].kg)} kg for ${fmt(date)}. Replace it?`)) return 'Choose another date, or replace the existing weigh-in.';
    if (waist && day.waist && day.waist !== waist && !confirm(`You already have a waist of ${k1(day.waist)} cm for ${fmt(date)}. Replace it?`)) return 'Clear the waist box to keep the existing measurement.';
    await setPart(date, 'kg', kg);
    if (waist) await setPart(date, 'waist', waist); // an empty box leaves any earlier waist alone
    if (id && id !== date) await setPart(id, 'kg', null);
    toast('Saved');
  });
  const inp = f.elements.kg;
  f.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { inp.value = k1((parse(inp.value) ?? 80) + +b.dataset.s); });
  inp.onfocus = () => setTimeout(() => inp.select(), 0);
  if (old) f.querySelector('#del').onclick = async () => { await setPart(id, 'kg', null); closeSheet(); toast('Deleted'); };
}
function waistForm(id) {
  const old = id && recs[id]?.waist, last = waists().at(-1);
  const f = sheet(`<h2>${old ? 'Edit waist' : 'Add waist'}</h2>
    <label class="f">Waist in cm<input name="waist" inputmode="decimal" autocomplete="off" value="${old ? k1(old) : ''}" placeholder="${last ? `Last time ${k1(last.waist)}` : ''}"></label>
    <label class="f">Date<input type="date" name="date" value="${id || today()}" max="${today()}"></label>
    <p class="small muted">Measure at the same spot each time, such as level with your navel, after breathing out.</p>
    <p class="err" role="alert"></p>
    <div class="btns"><button class="btn" type="submit" style="flex:1">Save</button><button class="btn alt" type="button" data-close>Cancel</button></div>
    ${old ? '<button class="text warn" type="button" id="del">Delete this measurement</button>' : ''}`, async el => {
    const waist = parse(el.waist.value), date = el.date.value;
    if (!(waist >= 40 && waist <= 250)) return 'Enter your waist in centimetres, such as 98.5.';
    if (!DATE.test(date) || date > today()) return 'Choose today or an earlier date.';
    const there = recs[date] && !recs[date].deleted && recs[date].waist;
    if (there && there !== waist && date !== id && !confirm(`You already have a waist of ${k1(there)} cm for ${fmt(date)}. Replace it?`)) return 'Choose another date, or replace the existing measurement.';
    await setPart(date, 'waist', waist);
    if (id && id !== date) await setPart(id, 'waist', null);
    toast('Saved');
  });
  if (old) f.querySelector('#del').onclick = async () => { await setPart(id, 'waist', null); closeSheet(); toast('Deleted'); };
}
function goalForm() {
  const g = goalRec(), first = entries()[0];
  const f = sheet(`<h2>Your goal</h2>
    <label class="f">Starting weight (kg)<input name="start" inputmode="decimal" autocomplete="off" value="${k1(g ? g.start : first.kg)}"></label>
    <label class="f">Goal weight (kg)<input name="goal" inputmode="decimal" autocomplete="off" value="${g ? k1(g.goal) : ''}"></label>
    <label class="f">Target date (optional)<input type="date" name="by" min="${today()}" value="${g?.by || ''}"></label>
    <p class="err" role="alert"></p>
    <div class="btns"><button class="btn" type="submit" style="flex:1">Save goal</button><button class="btn alt" type="button" data-close>Cancel</button></div>
    ${g ? '<button class="text warn" type="button" id="del">Remove goal</button>' : ''}`, async el => {
    const start = parse(el.start.value), goal = parse(el.goal.value);
    if (![start, goal].every(x => x >= 25 && x <= 400)) return 'Enter both weights in kilograms.';
    if (Math.abs(start - goal) < .5) return 'Choose a goal at least 0.5 kg from your starting weight.';
    const by = el.by.value;
    if (by && (!DATE.test(by) || (by <= today() && by !== g?.by))) return 'Choose a target date in the future, or leave it empty.';
    await put({ id: 'goal', start, goal, ...(by ? { by } : {}), ...(g?.keep && g.goal === goal ? { keep: g.keep } : {}) });
  });
  if (g) f.querySelector('#del').onclick = async () => { await put({ id: 'goal', deleted: true }); closeSheet(); };
}
function toast(t) { const e = $('#toast'); e.textContent = t; e.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { e.hidden = true; }, 3000); }

/* ---------- Sample data (never saved) ---------- */
function startDemo() {
  demo = true; recs = {};
  const end = dayNo(today()); let r = 7; const rnd = () => (r = r * 16807 % 2147483647) / 2147483647;
  for (let i = 150; i >= 0; i--) {
    if (rnd() < .22 && i % 14) continue;
    const s = new Date((end - i) * 864e5).toISOString().slice(0, 10), x = 150 - i;
    recs[s] = { id: s, updatedAt: '', kg: Math.round((92.5 - x * .052 + Math.sin(x / 11) * .2 + (rnd() - .5) * 1.7) * 10) / 10, ...(i % 14 === 0 || rnd() < .8 ? { waist: Math.round((103 - x * .045 + (rnd() - .5) * 2.4) * 2) / 2 } : {}) };
  }
  recs.goal = { id: 'goal', updatedAt: '', start: 92.5, goal: 82, by: new Date((end + 170) * 864e5).toISOString().slice(0, 10) };
  [[3, 'Walk for 20 minutes after dinner', 'partly', 45, 26.4, 42.6], [10, 'Pack lunch on work days', 'yes', 60, 22.1, 42.3], [17, 'Have protein at breakfast', 'yes', 30, 24.8, 42.4], [24, 'Pack lunch on work days', 'no', 40, 14.2, 41.9], [31, 'Swap one drink for water each day', 'yes', 45, 21.5, 41.8], [38, 'Have protein at breakfast', null, 30, 18.6, 41.4]].forEach(([n, action, went, mins, km, vo2]) => { const id = 'check-' + new Date((end - n) * 864e5).toISOString().slice(0, 10); recs[id] = { id, updatedAt: '', action, mins, km, vo2, ...(went ? { went } : {}) }; });
  for (let i = 1; i < 75; i += i % 3 ? 2 : 3) { const x = (end - i) * 86400 - 3600, km = Math.round((5 + rnd() * 4) * 100) / 100; recs['run-' + x] = { id: 'run-' + x, updatedAt: '', date: new Date((end - i) * 864e5).toISOString().slice(0, 10), sport: 1, km, sec: Math.round(km * (330 - (75 - i) * .2 + rnd() * 12)), hr: Math.round(140 + i * .09 + rnd() * 6), kj: Math.round(km * 355) }; }
  const menu = [['Porridge and yoghurt', 24, 12, 58], ['Chicken salad wrap', 36, 16, 44], ['Salmon, rice and greens', 42, 22, 55], ['Apple and almonds', 6, 15, 24]];
  for (let i = 0; i < 7; i++) menu.forEach(([name, p, f, c], j) => { if (i || j < 2) { const id = `meal-sample${i}${j}`; recs[id] = { id, updatedAt: '', date: new Date((end - i) * 864e5).toISOString().slice(0, 10), name, p: p + i % 3, f, c: c - i }; } });
  home(); scrollTo(0, 0);
}
async function endDemo() { demo = false; recs = await getKV('recs') || {}; home(); }

/* ---------- Dropbox: sign-in with PKCE, so no password or secret is held here ---------- */
const API = 'https://api.dropboxapi.com/2/', CONTENT = 'https://content.dropboxapi.com/2/', TOKEN = 'https://api.dropboxapi.com/oauth2/token';
const MAIN = { k: '', key: DROPBOX_APP_KEY };
const redirectUri = () => location.origin + location.pathname;
const standalone = () => navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
const b64 = u => btoa(String.fromCharCode(...u)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const connected = async (c = MAIN) => !!(await getKV(c.k + 'tokens'))?.refresh;

async function authUrl(redirect, c = MAIN) {
  // An unfinished sign-in is reused, so a code still works if the page reloads before it is pasted.
  let a = await getKV(c.k + 'auth');
  if (!a || a.redirect !== redirect) {
    a = { redirect, verifier: b64(crypto.getRandomValues(new Uint8Array(48))), state: b64(crypto.getRandomValues(new Uint8Array(12))) };
    await setKV(c.k + 'auth', a);
  }
  const ch = b64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(a.verifier))));
  const q = new URLSearchParams({ client_id: c.key, response_type: 'code', code_challenge: ch, code_challenge_method: 'S256', token_access_type: 'offline', state: a.state });
  if (redirect) q.set('redirect_uri', redirectUri());
  return `https://www.dropbox.com/oauth2/authorize?${q}`;
}
async function tokenReq(p, c = MAIN) {
  const r = await fetch(TOKEN, { method: 'POST', body: new URLSearchParams({ client_id: c.key, ...p }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error_description || `Dropbox sign-in failed (${r.status})`);
  const t = { access: j.access_token, refresh: j.refresh_token || (await getKV(c.k + 'tokens'))?.refresh, expires: Date.now() + (j.expires_in || 14400) * 1000 - 60000 };
  await setKV(c.k + 'tokens', t);
  return t;
}
async function finishSignIn(code, state, c = MAIN) {
  const a = await getKV(c.k + 'auth');
  if (!a || (a.redirect && state !== a.state)) throw new Error('That sign-in has expired. Please start again.');
  await tokenReq({ code: code.trim(), grant_type: 'authorization_code', code_verifier: a.verifier, ...(a.redirect ? { redirect_uri: redirectUri() } : {}) }, c);
  await delKV(c.k + 'auth');
}
async function dbx(url, headers, body, c = MAIN) {
  let t = await getKV(c.k + 'tokens');
  if (!t?.refresh) throw new Error('Not connected to Dropbox');
  const refresh = () => tokenReq({ grant_type: 'refresh_token', refresh_token: t.refresh }, c);
  if (Date.now() > t.expires) t = await refresh();
  const go = () => fetch(url, { method: 'POST', headers: { Authorization: `Bearer ${t.access}`, ...headers }, body });
  let r = await go();
  if (r.status === 401) { t = await refresh(); r = await go(); }
  if (r.status === 429 || r.status >= 500) { await new Promise(s => setTimeout(s, 2000)); r = await go(); }
  if (r.ok) return r;
  const x = await r.text();
  let m = x; try { m = JSON.parse(x).error_summary || x; } catch { /* plain text */ }
  throw Object.assign(new Error(`Dropbox: ${m || r.status}`), { status: r.status, summary: m });
}
async function download(path) {
  try {
    const r = await dbx(CONTENT + 'files/download', { 'Dropbox-API-Arg': JSON.stringify({ path }) });
    const text = await r.text();
    let rev = null; try { rev = JSON.parse(r.headers.get('Dropbox-API-Result')).rev; } catch { /* hidden header */ }
    if (!rev) rev = (await (await dbx(API + 'files/get_metadata', { 'Content-Type': 'application/json' }, JSON.stringify({ path }))).json()).rev;
    return { text, rev };
  } catch (e) { if (e.status === 409 && /not_found/.test(e.summary)) return null; throw e; }
}
const upload = (path, text, mode) => dbx(CONTENT + 'files/upload', { 'Content-Type': 'application/octet-stream', 'Dropbox-API-Arg': JSON.stringify({ path, mode, mute: true }) }, text);

const csv = () => {
  const trend = new Map(withTrend(entries()).map(e => [e.id, e.t.toFixed(2)])), wt = new Map(waistTrend().map(e => [e.id, e.t.toFixed(2)])), days = new Set([...entries(), ...waists()].map(r => r.id));
  return ['date,weight_kg,trend_kg,waist_cm,waist_trend_cm', ...[...days].sort().map(d => [d, recs[d].kg ?? '', trend.get(d) ?? '', recs[d].waist ?? '', wt.get(d) ?? ''].join(','))].join('\n') + '\n';
};

// Names that a spreadsheet could read as a formula get a leading apostrophe.
const cell = t => `"${(/^[=+@-]/.test(t) ? "'" : '') + t.replace(/"/g, '""')}"`;
const mealCsv = () => ['date,meal,protein_g,fat_g,carbohydrate_g,energy_kj', ...meals().map(m => [m.date, cell(m.name), m.p, m.f, m.c, kj(m)].join(','))].join('\n') + '\n';

const runCsv = () => ['date,activity,distance_km,minutes,average_heart_rate,energy_kj', ...workouts().map(r => [r.date, sportName(r), r.km || '', (r.sec / 60).toFixed(1), r.hr ?? '', r.kj ?? ''].join(','))].join('\n') + '\n';

/* Workouts sent by the iPhone Shortcut land in this folder, inside the app's own Dropbox folder.
   Once a workout is in the app and synced, its copy here is deleted. The original stays in HealthFit's iCloud folder. */
const INBOX = '/workouts';
let feeding = null;
// A second call while one is running waits for the same answer.
function feed() { return feeding ||= readInbox().finally(() => { feeding = null; }); }
async function readInbox() {
  if (demo || !navigator.onLine || !(await connected())) return { offline: !demo };
  let added = 0, same = 0, gone = 0, bad = 0;
  {
    const json = { 'Content-Type': 'application/json' }, files = [], skip = new Set(await getKV('feed_seen') || []), done = [];
    try {
      let j = await (await dbx(API + 'files/list_folder', json, JSON.stringify({ path: INBOX }))).json();
      for (;;) { files.push(...j.entries); if (!j.has_more) break; j = await (await dbx(API + 'files/list_folder/continue', json, JSON.stringify({ cursor: j.cursor }))).json(); }
    } catch (e) { if (!/not_found/.test(e.summary || '')) throw e; } // the folder appears with the first workout
    const fit = files.filter(f => f['.tag'] === 'file' && /\.fit$/i.test(f.name));
    bad = fit.filter(f => skip.has(f.id + f.rev)).length;
    for (const f of fit.filter(f => !skip.has(f.id + f.rev)).slice(0, 100)) {
      const buf = await (await dbx(CONTENT + 'files/download', { 'Dropbox-API-Arg': JSON.stringify({ path: f.id }) })).arrayBuffer();
      if (demo) return { added };
      let list;
      try { list = readFit(buf); } catch (e) { console.warn(f.name, e.message); bad++; skip.add(f.id + f.rev); continue; } // left in place
      const n = await addWorkouts(list); n ? added += n : list.some(w => recs[w.id].deleted) ? gone++ : same++;
      done.push(f.id);
    }
    if (bad) await setKV('feed_seen', [...skip]);
    if (added) { toast(`${added} workout${added === 1 ? '' : 's'} added`); if (!dlg.open) redraw(); await sync(); }
    for (const path of done) await dbx(API + 'files/delete_v2', json, JSON.stringify({ path })).catch(e => { if (!/not_found/.test(e.summary || '')) throw e; });
    if (files.length) await setKV('feed_last', Date.now());
  }
  return { added, same, gone, bad };
}

/* Sync: for each record the more recent change wins. */
let running = false, again = false, timer;
function pill(t, err) { const p = $('#pill'); p.hidden = !t; p.textContent = t || ''; p.className = 'pill' + (err ? ' err' : ''); }
function syncSoon(ms = 1500) { clearTimeout(timer); timer = setTimeout(() => sync().catch(() => {}), ms); }
async function sync() {
  if (demo || !(await connected())) return;
  if (!navigator.onLine) return pill('Offline');
  if (running) { again = true; return; }
  running = true; pill('Syncing');
  try {
    for (let i = 0; ; i++) {
      const got = await download('/weights.json');
      const remote = {};
      if (got) {
        const list = JSON.parse(got.text).records;
        if (!Array.isArray(list)) throw new Error('weights.json in Dropbox is not in the expected format');
        for (const x of list) { const r = clean(x); if (r) remote[r.id] = r; }
      }
      if (demo) return;
      let changed = false;
      for (const r of Object.values(remote)) if (!recs[r.id] || r.updatedAt > recs[r.id].updatedAt) { recs[r.id] = r; changed = true; }
      if (changed) { await setKV('recs', recs); if (!dlg.open) redraw(); }
      const stale = !got || Object.values(recs).some(r => !remote[r.id] || r.updatedAt > remote[r.id].updatedAt);
      if (stale) {
        try {
          await upload('/weights.json', JSON.stringify({ format: 'weight-tracker', version: 1, records: Object.values(recs) }, null, 1), got ? { '.tag': 'update', update: got.rev } : { '.tag': 'add' });
        } catch (e) { if (e.status === 409 && i < 3) continue; throw e; } // another device saved first: merge again
        await upload('/weights.csv', csv(), { '.tag': 'overwrite' });
        if (Object.keys(recs).some(k => MEAL.test(k))) await upload('/meals.csv', mealCsv(), { '.tag': 'overwrite' });
        if (Object.keys(recs).some(k => RUN.test(k))) await upload('/workouts.csv', runCsv(), { '.tag': 'overwrite' });
        if (Object.keys(recs).some(k => CHECK.test(k))) await upload('/checkins.csv', checkCsv(), { '.tag': 'overwrite' });
      }
      break;
    }
    await setKV('lastSync', Date.now());
    pill('Synced');
  } catch (e) {
    console.error(e);
    pill(navigator.onLine ? 'Sync failed' : 'Offline', navigator.onLine); $('#pill').title = e.message;
    throw e;
  } finally { running = false; if (again) { again = false; syncSoon(300); } }
}
$('#pill').onclick = () => sync().catch(e => toast(e.message));

/* ---------- Settings ---------- */
async function settings() {
  $('#title').textContent = 'Settings'; $('#back').hidden = false; $('#cog').hidden = true; $('#add').hidden = true;
  const on = await connected(), last = await getKV('lastSync'), auth = await getKV('auth'), n = entries().length;
  let d;
  if (!MAIN.key) d = `<p>This copy of the app needs a Dropbox app key before it can sync. The README on GitHub has the steps.</p>
    <p class="small muted">The redirect address for Dropbox is <code>${esc(redirectUri())}</code></p>
    <form id="keyF"><label class="f">Dropbox app key<input name="key" autocapitalize="none" autocomplete="off" spellcheck="false"></label><button class="btn">Save key</button></form>`;
  else if (!on) d = `<p>Your records are saved on this device. Connect Dropbox to back them up and use them on other devices.</p>
    <div class="btns"><a class="btn" id="con" href="#" rel="noopener">Connect Dropbox</a></div>
    <form id="codeF" ${standalone() && auth ? '' : 'hidden'}><label class="f">Code from Dropbox<input name="code" autocapitalize="none" autocomplete="off" spellcheck="false"></label>
    <p class="small muted">Tap Connect Dropbox and allow access. Dropbox then shows a code. Copy it and paste it here.</p><button class="btn">Finish connecting</button></form>`;
  else d = `<p>Connected. ${last ? `Last synced ${new Date(last).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}.` : ''}</p>
    <p class="small muted">Your records are in the app's folder in Dropbox, under Apps. The CSV files there open in R or Excel.</p>
    <div class="btns"><button class="btn" id="now">Sync now</button><button class="btn alt" id="dis">Disconnect</button></div>`;
  const fl = await getKV('feed_last');
  const h = on ? `<section class="card"><h2>Automatic workouts</h2><p>An iPhone Shortcut can send your HealthFit workouts here.${fl ? ` Workouts last arrived ${new Date(fl).toLocaleString('en-AU', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}.` : ''}</p>
    <div class="btns"><button class="btn alt" id="fnow">Check for workouts</button><button class="btn alt" id="toCut">Set up the Shortcut</button></div></section>` : '';
  view.innerHTML = `<section class="card"><h2>Dropbox</h2>${d}</section>${h}
   <section class="card"><h2>Your data</h2><p>${n} weigh-in${n === 1 ? '' : 's'} and ${meals().length} meal${meals().length === 1 ? '' : 's'} on this device.</p><div class="btns"><button class="btn alt" id="dl" ${n ? '' : 'disabled'}>Weights as CSV</button><button class="btn alt" id="dlm" ${meals().length ? '' : 'disabled'}>Meals as CSV</button></div>
   <button class="text warn" id="wipe">Remove everything from this device</button></section>
   <section class="card"><h2>On your iPhone</h2><p>Open this page in Safari, tap Share, then Add to Home Screen.</p><p class="small muted">Version ${VERSION}. No advertising, no tracking.</p></section>`;
  const bind = (s, ev, fn) => { const e = $(s); if (e) e[ev] = fn; };
  bind('#keyF', 'onsubmit', async e => { e.preventDefault(); const k = e.target.elements.key.value.trim(); if (!/^[a-z0-9]{8,}$/i.test(k)) return toast('That does not look like an app key'); MAIN.key = k; await setKV('appKey', k); settings(); });
  // The link is prepared before the tap, because iPhone only opens a link that is ready.
  const link = (id, form, c) => {
    const st = standalone(), a = $(id); if (!a) return;
    authUrl(!st, c).then(u => { a.href = u; if (st) a.target = '_blank'; }).catch(e => toast(e.message));
    a.onclick = e => { if (a.getAttribute('href') === '#') { e.preventDefault(); return; } if (st) $(form).hidden = false; };
  };
  link('#con', '#codeF', MAIN);
  bind('#fnow', 'onclick', async () => { await checkNow(); settings(); });
  bind('#toCut', 'onclick', () => { location.hash = 'shortcut'; });
  bind('#codeF', 'onsubmit', async e => { e.preventDefault(); try { await finishSignIn(e.target.elements.code.value); toast('Dropbox connected'); await sync().catch(() => {}); settings(); } catch (x) { toast(x.message); } });
  bind('#now', 'onclick', async () => { try { await sync(); toast('Synced'); } catch (e) { toast(e.message); } settings(); });
  bind('#dis', 'onclick', async () => {
    if (!confirm('Stop syncing on this device? Your records stay here and in Dropbox.')) return;
    try { await dbx(API + 'auth/token/revoke', {}); } catch { /* already signed out */ }
    await delKV('tokens'); await delKV('lastSync'); pill(''); settings();
  });
  const save = (text, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' })); a.download = `${name}-${today()}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); };
  bind('#dl', 'onclick', () => save(csv(), 'weights')); bind('#dlm', 'onclick', () => save(mealCsv(), 'meals'));
  bind('#wipe', 'onclick', async () => {
    if (!confirm(on ? 'Remove all records from this device and disconnect Dropbox? Anything already synced stays in Dropbox.' : 'Remove all records from this device? They are not in Dropbox, so this can\'t be undone.')) return;
    clearTimeout(timer);
    for (const k of ['recs', 'tokens', 'auth', 'lastSync', 'feed_seen', 'feed_last']) await delKV(k);
    recs = {}; pill(''); location.hash = '';
  });
}

async function checkNow() {
  try {
    const r = await feed(), l = workouts().at(-1), have = l ? ` Your latest here is ${sportName(l).toLowerCase()}, ${fmt(l.date).toLowerCase() === 'today' ? 'today' : fmt(l.date)}${l.km ? `, ${l.km.toFixed(2)} km` : ''}.` : ' There are none in the app yet.';
    if (r.offline) toast("You're offline, or Dropbox isn't connected");
    else if (!r.added) toast(r.gone ? 'That workout arrived, but you deleted it in the app before. To bring it back, use Add workout files.' : r.same ? `The workout that arrived was already here.${have}` : r.bad ? `${r.bad} file${r.bad === 1 ? '' : 's'} in the workouts folder couldn't be read` : `Nothing waiting in Dropbox.${have}`);
  }
  catch (e) { toast(/missing_scope/.test(e.message) ? 'Dropbox needs one more permission. See the end of the setup page.' : e.message); }
}

/* ---------- Setting up the iPhone Shortcut ---------- */
async function shortcut() {
  $('#title').textContent = 'Set up the Shortcut'; $('#back').hidden = false; $('#cog').hidden = true; $('#add').hidden = true;
  const key = (await getKV('tokens'))?.refresh;
  if (!key) { view.innerHTML = '<section class="card"><p style="margin:0">Connect Dropbox in Settings first, then come back here.</p></section>'; return; }
  const text = {
    token: TOKEN, k1: 'grant_type', v1: 'refresh_token', k2: 'refresh_token', v2: key, k3: 'client_id', v3: MAIN.key, dict: 'access_token', ext: 'fit',
    up: `${CONTENT}files/upload?arg=${encodeURIComponent(JSON.stringify({ path: INBOX + '/workout.fit', mode: 'add', autorename: true, mute: true }))}`,
    h1: 'Authorization', b: 'Bearer ', h2: 'Content-Type', o: 'application/octet-stream',
  };
  const c = (id, label) => `<button class="copy" data-c="${id}"><span>${label || esc(text[id].trim())}</span><b>Copy</b></button>`;
  const pair = (k, v, label) => `<div class="pair"><span class="small muted">Key</span>${c(k)}<span class="small muted">Text</span>${c(v, label)}</div>`;
  const step = (n, title, body) => `<section class="card"><h2>${n}. ${title}</h2>${body}</section>`;
  view.innerHTML = `<section class="card"><p>You do this once, and it takes about 15 minutes. Go back and forth between this page and Apple's Shortcuts app, copying each piece as you need it.</p>
      <p class="small" style="margin:0"><b>Keep the finished Shortcut to yourself.</b> It holds a private key that can read and change the records in this app's Dropbox folder.</p></section>
    ${step(1, 'Sign in to Dropbox', `<p>In Shortcuts, tap <b>+</b> and name the Shortcut <b>Send workouts</b>. Add the action <b>Get Contents of URL</b> and paste this as the URL:</p>${c('token')}
      <p>Tap the arrow to show more. Set <b>Method</b> to <b>POST</b> and <b>Request Body</b> to <b>Form</b>. Then tap <b>Add new field</b>, <b>Text</b>, three times:</p>${pair('k1', 'v1')}${pair('k2', 'v2', 'Your private key')}${pair('k3', 'v3')}`)}
    ${step(2, 'Pick out the pass', `<p>Add <b>Get Dictionary Value</b>. It should read "Get Value for Key in Contents of URL". Paste this as the key:</p>${c('dict')}`)}
    ${step(3, 'Find your workouts', '<p style="margin:0">Add <b>Get Contents of Folder</b>. Tap <b>Folder</b> and choose the iCloud Drive folder that holds your <b>.fit</b> files.</p>')}
    ${step(4, 'Keep only recent ones', `<p>Add <b>Filter Files</b>. It should filter <b>Folder Contents</b>. Tap <b>Add Filter</b> twice and set:</p><ul class="dots"><li><b>File Extension</b> is</li></ul>${c('ext')}<ul class="dots"><li><b>Creation Date</b> is in the last <b>3 days</b></li></ul>`)}
    ${step(5, 'Go through them one by one', '<p style="margin:0">Add <b>Repeat with Each</b>. It should repeat with each item in <b>Files</b>.</p>')}
    ${step(6, 'Send each one', `<p>Add a second <b>Get Contents of URL</b> and drag it between <b>Repeat</b> and <b>End Repeat</b>. Clear its URL box and paste this:</p>${c('up')}
      <p>Show more, and set <b>Method</b> to <b>POST</b>. Under <b>Headers</b>, add two:</p>${pair('h1', 'b', 'Bearer, with a space after it')}
      <p>Straight after "Bearer" and its space, insert the variable <b>Dictionary Value</b> from the bar above the keyboard.</p>${pair('h2', 'o')}
      <p style="margin:0">Set <b>Request Body</b> to <b>File</b>, and choose <b>Repeat Item</b> as the file.</p>`)}
    ${step(7, 'Try it', '<p>Tap the play button and allow each request. Then come back here:</p><button class="btn" id="chk">Check for workouts</button>')}
    ${step(8, 'Make it run by itself', '<p style="margin:0">In Shortcuts, open the <b>Automation</b> tab and tap <b>+</b>. Choose <b>Time of Day</b>, pick a time after you usually exercise, and set it to <b>Daily</b> and <b>Run Immediately</b>. Then choose <b>Send workouts</b>.</p>')}
    <section class="card"><h2>If it doesn't work</h2><ul class="dots"><li>The app says Dropbox needs one more permission: in the Dropbox App Console, open your weight tracker app, tick <code>files.metadata.read</code> under Permissions and click Submit. Then disconnect and reconnect Dropbox in Settings, and copy your private key into step 1 again.</li>
      <li>To cut off the Shortcut, disconnect Dropbox in Settings. That also stops this device syncing until you reconnect, and the new key needs copying into step 1.</li></ul></section>`;
  view.querySelectorAll('[data-c]').forEach(b => b.onclick = async () => {
    try { await navigator.clipboard.writeText(text[b.dataset.c]); } catch { return toast("Couldn't copy. Try again."); }
    const t = b.querySelector('b'); t.textContent = 'Copied'; setTimeout(() => { t.textContent = 'Copy'; }, 1800);
  });
  $('#chk').onclick = checkNow;
}

/* ---------- Start ---------- */
function redraw() { if (page === 'home') home(); else if (page === 'food') food(); }
function route() {
  page = { '#settings': 'settings', '#food': 'food', '#shortcut': 'shortcut' }[location.hash] || 'home';
  $('#addBtn').textContent = page === 'food' ? 'Add meal' : 'Record weight';
  page === 'settings' ? settings() : page === 'shortcut' ? shortcut() : redraw(); scrollTo(0, 0);
}
$('#cog').onclick = () => { location.hash = 'settings'; };
$('#back').onclick = () => demo && page === 'home' ? endDemo() : (location.hash = page === 'shortcut' ? 'settings' : '');
$('#addBtn').onclick = () => page === 'food' ? mealForm(null, foodDay) : entryForm();
addEventListener('hashchange', route);
addEventListener('online', () => { syncSoon(300); feed().catch(() => {}); });
addEventListener('resize', () => { if (page === 'home' && !dlg.open && innerWidth !== route.w) { route.w = innerWidth; home(); } });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (!dlg.open) redraw(); syncSoon(300); feed().catch(() => {}); } });
(async () => {
  route.w = innerWidth;
  MAIN.key = DROPBOX_APP_KEY || await getKV('appKey') || '';
  recs = await getKV('recs') || {};
  const q = new URLSearchParams(location.search);
  if (q.has('code') || q.has('error')) {
    history.replaceState(null, '', location.pathname + '#settings');
    try { if (q.has('error')) throw new Error(q.get('error_description') || 'Dropbox was not connected'); { await finishSignIn(q.get('code'), q.get('state')); toast('Dropbox connected'); } }
    catch (e) { toast(e.message); }
  }
  route();
  await sync().catch(() => {});
  await feed().catch(e => console.error(e));
  if (page === 'settings' && !document.activeElement?.matches('input')) settings();
  try { navigator.storage?.persist?.(); } catch { /* optional */ }
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
