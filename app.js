{
const CFG = window.GOWN_CONFIG || {};
const EVENT = CFG.EVENT || 'DEMO';

// Regalia reference data
const GOWN_SIZES = ['XS', 'S', 'M', 'L', 'XL', 'XXL'];
const TRENCHER_SIZES = ['S', 'M', 'L', 'XL'];
const TRENCHER_CM = { S: '52cm or under', M: '53–55cm', L: '56–58cm', XL: '59cm or above' };
const GOWN_IMG = { Bachelor: 'img/gown-bachelor.jpg', Master: 'img/gown-master.jpg' };
const HOODS = [
  { course: 'Bachelor of Business', name: 'Pillar box red', img: 'img/hood-red.jpg', dot: '#d2122e' },
  { course: 'Bachelor of Information Technology', name: 'Royal blue', img: 'img/hood-blue.jpg', dot: '#1c6fd6' },
  { course: 'Master of Information Technology', name: 'Red with blue trim', img: 'img/hood-red-blue.jpg', dot: 'linear-gradient(90deg,#d2122e 50%,#1c6fd6 50%)' }
];
const CALL = {
  not_called: 'Not called yet',
  no_answer: 'No answer',
  promised: 'Promised to return',
  keeping: 'Took gown home',
  confirmed: 'Confirmed returned'
};
const STATUS = { none: 'To collect', out: 'Collected', ret: 'Returned' };

// Helpers
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const hoodOf = co => HOODS.find(h => String(co).startsWith(h.course)) || null;
const shortCourse = c => String(c).replace('Bachelor of Business', 'B. Business').replace('Bachelor of Information Technology', 'B. IT').replace('Master of Information Technology', 'M. IT');
const fmtPhone = p => { const d = String(p || '').replace(/\D/g, ''); return d.length === 10 && d[0] === '0' ? `${d.slice(0, 4)} ${d.slice(4, 7)} ${d.slice(7)}` : String(p || ''); };
const telHref = p => 'tel:' + String(p || '').replace(/[^\d+]/g, '');
const fmtTime = t => t ? new Date(t).toLocaleString('en-AU', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
const who = e => e ? String(e).split('@')[0] : '';
const isAway = s => s.attending === false;
const counts = s => !isAway(s) || s.status !== 'none';   // counted toward stock and totals
const regaliaText = s => { const h = hoodOf(s.course); return `${s.gown_type} ${s.gown_size} · Trencher ${s.trencher}${h ? ' · ' + h.name + ' hood' : ''}`; };
function hl(text, q) {
  text = String(text ?? '');
  if (!q) return esc(text);
  const i = norm(text).indexOf(q);
  if (i < 0) return esc(text);
  return esc(text.slice(0, i)) + '<mark>' + esc(text.slice(i, i + q.length)) + '</mark>' + esc(text.slice(i + q.length));
}
const matchQ = (s, q) => !q || norm(s.name).includes(q) || norm(s.sid).includes(q) || String(s.phone || '').replace(/\D/g, '').includes(q.replace(/\D/g, '') || '§') || q.split(/\s+/).every(w => norm(s.name).includes(w));
const byName = (a, b) => String(a.name).localeCompare(String(b.name), undefined, { numeric: true });

// State
let sb = null, me = null, chan = null, loaded = false;
let students = {}, stock = {}, activity = [];
let tab = 'desk', filter = 'all', course = 'all', selected = null;
let callFilter = 'out', attFilter = 'all', lastUndo = null;
const all = () => Object.values(students);
const stockKey = (item, size) => item + '|' + size;

// Status line
function setSync(cls, t) { $('sync').className = 'sync ' + cls; $('syncTxt').textContent = t; }
function showWarn(t) { $('warn').textContent = t || ''; $('warn').hidden = !t; }
let toastT;
function toast(msg, undo) {
  $('toastTxt').textContent = msg;
  $('undoBtn').hidden = !undo;
  lastUndo = undo || null;
  $('toast').classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => $('toast').classList.remove('show'), 6000);
}

// Writes: optimistic update, one write at a time per student, revert on failure
const queues = {};
function logActivity(sid, action, detail) {
  const row = { event: EVENT, by: me && me.email, sid, action, detail: detail || '' };
  sb.from('activity').insert(row).select().then(({ data, error }) => {
    if (error) return console.warn('activity log failed', error.message);
    const a = data && data[0];
    if (a && !activity.some(x => x.id === a.id)) { activity.unshift(a); if (tab === 'log') renderLog(); }
  });
}
function patchStudent(sid, patch, log) {
  const before = { ...students[sid] };
  students[sid] = { ...before, ...patch };
  renderAll();
  const run = async () => {
    setSync('', 'Saving…');
    const { data, error } = await sb.from('students')
      .update({ ...patch, updated_by: me && me.email, updated_at: new Date().toISOString() })
      .eq('event', EVENT).eq('sid', sid).select();
    if (error || !data || !data.length) {
      students[sid] = before;
      renderAll();
      setSync('bad', 'Not saved');
      showWarn('That change did not save' + (error ? ` (${error.message})` : '') + '. Check your connection and try again.');
      return false;
    }
    students[sid] = data[0];
    setSync('ok', 'Saved · live');
    showWarn('');
    if (log) logActivity(sid, log[0], log[1]);
    renderAll();
    return true;
  };
  queues[sid] = (queues[sid] || Promise.resolve()).then(run, run);
  return { before };
}
function undoPatch(sid, before, keys) {
  const p = {}; keys.forEach(k => { p[k] = before[k] ?? null; });
  return () => patchStudent(sid, p, ['Undo', keys.join(', ')]);
}

// Collection actions
function act(sid, kind) {
  const s = students[sid]; if (!s) return;
  const now = new Date().toISOString();
  const P = {
    collect: [{ status: 'out', collected_at: now, returned_at: null }, 'Collected', 'marked collected'],
    return: [{ status: 'ret', returned_at: now }, 'Returned', 'marked returned'],
    reset: [{ status: 'none', collected_at: null, returned_at: null }, 'Collection undone', 'reset to not collected'],
    unreturn: [{ status: 'out', returned_at: null }, 'Return undone', 'back to not returned']
  }[kind];
  const { before } = patchStudent(sid, P[0], [P[1], regaliaText(s)]);
  toast(`${s.name} ${P[2]}`, undoPatch(sid, before, Object.keys(P[0])));
  if (kind === 'collect' || kind === 'return') { $('q').value = ''; renderList(); if (innerWidth > 900) $('q').focus(); }
}
function setCall(sid, v) {
  const s = students[sid]; if (!s) return;
  const now = new Date().toISOString();
  const p = { call_status: v, call_at: now, call_by: me && me.email };
  if (v === 'confirmed' && s.status === 'out') Object.assign(p, { status: 'ret', returned_at: now });
  const { before } = patchStudent(sid, p, ['Call', CALL[v] + (p.status ? ' · marked returned' : '')]);
  toast(`${s.name}: ${CALL[v]}${p.status ? ' · marked returned' : ''}`, undoPatch(sid, before, Object.keys(p)));
}
function setAttending(sid, yes) {
  const s = students[sid]; if (!s) return;
  const { before } = patchStudent(sid, { attending: yes }, ['Attendance', yes ? 'Attending' : 'Not attending']);
  toast(`${s.name}: ${yes ? 'attending' : 'not attending'}`, undoPatch(sid, before, ['attending']));
}
const noteTimers = {};
function saveText(sid, field, v) {
  clearTimeout(noteTimers[sid + field]);
  noteTimers[sid + field] = setTimeout(() => patchStudent(sid, { [field]: v }, [field === 'note' ? 'Note' : 'Call note', v]), 800);
}
async function setStock(item, size, val) {
  const n = Math.max(0, parseInt(val, 10) || 0);
  const k = stockKey(item, size), before = stock[k];
  if (before && before.in_stock === n) return;
  stock[k] = { event: EVENT, item, size, in_stock: n };
  renderAll();
  setSync('', 'Saving…');
  const { data, error } = await sb.from('stock')
    .upsert({ event: EVENT, item, size, in_stock: n, updated_by: me && me.email, updated_at: new Date().toISOString() })
    .select();
  if (error || !data || !data.length) {
    if (before) stock[k] = before; else delete stock[k];
    renderAll(); setSync('bad', 'Not saved'); showWarn('Stock change did not save' + (error ? ` (${error.message})` : '') + '.');
    return;
  }
  stock[k] = data[0]; setSync('ok', 'Saved · live'); showWarn('');
  logActivity(null, 'Stock', `${item} ${size}: ${before ? before.in_stock : 0} → ${n}`);
  renderAll();
}

// Render guard: don't redraw a list while someone is typing in it
const pending = {};
function guarded(id, fn) {
  const el = $(id), a = document.activeElement;
  if (el && a && el.contains(a) && /INPUT|TEXTAREA/.test(a.tagName)) { pending[id] = fn; return; }
  fn();
}
document.addEventListener('focusout', () => setTimeout(() => {
  for (const id in pending) { const fn = pending[id]; delete pending[id]; guarded(id, fn); }
}, 0));

function statTiles(el, tiles, active) {
  el.style.setProperty('--n', tiles.length);
  el.innerHTML = tiles.map(t => `<button class="stat ${t.c || ''}${t.f ? '' : ' static'}${t.f && t.f === active ? ' on' : ''}" type="button" ${t.f ? `data-f="${t.f}"` : 'tabindex="-1"'}><b>${t.v}</b><span>${esc(t.l)}</span></button>`).join('');
}

// Desk
function deskStats() {
  let att = 0, none = 0, out = 0, ret = 0;
  for (const s of all()) {
    if (!isAway(s)) att++;
    if (s.status === 'out') out++; else if (s.status === 'ret') ret++; else if (!isAway(s)) none++;
  }
  return { att, none, out, ret, base: none + out + ret };
}
function renderStats() {
  const c = deskStats();
  $('sExp').textContent = c.att; $('sTodo').textContent = c.none; $('sColl').textContent = c.out + c.ret; $('sOut').textContent = c.out; $('sRet').textContent = c.ret;
  $('bRet').style.width = (c.base ? c.ret / c.base * 100 : 0) + '%';
  $('bOut').style.width = (c.base ? c.out / c.base * 100 : 0) + '%';
  document.querySelectorAll('#stats .stat').forEach(b => b.classList.toggle('on', b.dataset.f === filter));
}
function renderChips() {
  const list = all(), cs = [...new Set(list.map(s => s.course))].sort();
  const n = co => list.filter(s => s.course === co).length;
  $('courseChips').innerHTML = [['all', `All courses (${list.length})`], ...cs.map(c => [c, `${shortCourse(c)} (${n(c)})`])]
    .map(([v, l]) => `<button type="button" class="chip${course === v ? ' on' : ''}" data-c="${esc(v)}">${esc(l)}</button>`).join('');
}
function deskMatches() {
  const q = norm($('q').value.trim());
  const list = all().filter(s => {
    if (filter === 'none' && (s.status !== 'none' || isAway(s))) return false;
    if (filter === 'out' && s.status !== 'out') return false;
    if (filter === 'ret' && s.status !== 'ret') return false;
    if (filter === 'collected' && s.status === 'none') return false;
    if (course !== 'all' && s.course !== course) return false;
    return matchQ(s, q);
  });
  list.sort((a, b) => {
    if (q) {
      const as = norm(a.sid).startsWith(q) || norm(a.name).startsWith(q), bs = norm(b.sid).startsWith(q) || norm(b.name).startsWith(q);
      if (as !== bs) return as ? -1 : 1;
    }
    return byName(a, b);
  });
  return { list, q };
}
function pill(s) {
  if (s.status === 'none' && isAway(s)) return ['p-away', 'Not attending'];
  return [{ none: 'p-none', out: 'p-out', ret: 'p-ret' }[s.status] || 'p-none', s.status === 'out' ? 'Collected · out' : STATUS[s.status] || 'To collect'];
}
function renderList() {
  if (!loaded) { $('list').innerHTML = '<div class="empty">Loading graduates…</div>'; return; }
  const { list, q } = deskMatches();
  if (!list.length) {
    $('list').innerHTML = all().length
      ? `<div class="empty">No graduates match${q ? ` “${esc($('q').value.trim())}”` : ''}. Check the spelling, clear the filters, or add a walk-in.</div>`
      : `<div class="empty">No graduates found for event “${esc(EVENT)}”. Load the student list in Supabase.</div>`;
    return;
  }
  $('list').innerHTML = list.map(s => {
    const [c, l] = pill(s), h = hoodOf(s.course);
    return `<div class="row${s.sid === selected ? ' sel' : ''}" role="option" tabindex="0" data-id="${esc(s.sid)}">
      <div class="nm">${hl(s.name, q)}</div><span class="pill ${c}">${l}</span>
      <div class="meta">${hl(s.sid, q)} · ${h ? `<span class="hd" style="background:${h.dot}"></span>` : ''}${esc(shortCourse(s.course))} · ${esc(s.gown_type)} ${esc(s.gown_size)} · Trencher ${esc(s.trencher)}${s.walkin ? ' · walk-in' : ''}</div></div>`;
  }).join('');
}
function callSelect(s, cls) {
  return `<select class="dd cs-${s.call_status || 'not_called'} ${cls || ''}" data-call="${esc(s.sid)}" aria-label="Call status for ${esc(s.name)}">${Object.entries(CALL).map(([k, v]) => `<option value="${k}"${s.call_status === k ? ' selected' : ''}>${v}</option>`).join('')}</select>`;
}
function attSelect(s) {
  return `<select class="dd${isAway(s) ? ' att-no' : ''}" data-att="${esc(s.sid)}" aria-label="Attendance for ${esc(s.name)}"><option value="1"${isAway(s) ? '' : ' selected'}>Attending</option><option value="0"${isAway(s) ? ' selected' : ''}>Not attending</option></select>`;
}
function renderCard() {
  const card = $('card'), s = selected && students[selected];
  if (!s) {
    card.classList.remove('open');
    card.innerHTML = '<div class="placeholder"><img src="img/logo.png" alt="">Search for a graduate and pick them from the list to see their regalia.</div>';
    return;
  }
  const h = hoodOf(s.course), by = s.updated_by ? ` · by ${who(s.updated_by)}` : '';
  let box, main = '', minor = '';
  if (s.status === 'none') {
    box = `<div class="status s-none">Not collected yet</div>`;
    main = `<button class="btn big" data-act="collect" type="button">Mark as collected</button>`;
  } else if (s.status === 'out') {
    box = `<div class="status s-out">Collected · regalia still out<small>Collected ${esc(fmtTime(s.collected_at))}${esc(by)}</small></div>`;
    main = `<button class="btn big ret" data-act="return" type="button">Mark as returned</button>`;
    minor = `<button class="linkbtn" data-act="reset" type="button">Undo collection</button>`;
  } else {
    box = `<div class="status s-ret">Returned · all done<small>Collected ${esc(fmtTime(s.collected_at))} · Returned ${esc(fmtTime(s.returned_at))}${esc(by)}</small></div>`;
    minor = `<button class="linkbtn" data-act="unreturn" type="button">Undo return</button>`;
  }
  const showCall = s.status === 'out' || (s.call_status && s.call_status !== 'not_called');
  card.innerHTML = `
    <button class="btn ghost sm close" type="button" data-closecard>Close</button>
    <h3>${esc(s.name)}</h3>
    <div class="sid">${esc(s.sid)}${s.walkin ? ' <span class="tag">Walk-in</span>' : ''}${isAway(s) ? ' <span class="tag away">Not attending</span>' : ''}</div>
    ${box}${main}
    <div class="minor">${minor}</div>
    <div class="regalia">
      <div class="reg"><img src="${GOWN_IMG[s.gown_type] || GOWN_IMG.Bachelor}" alt="${esc(s.gown_type)} gown"><span>${esc(s.gown_type)} gown</span><b>${esc(s.gown_size)}</b></div>
      <div class="reg"><img src="img/trencher.jpg" alt="Trencher"><span>Trencher</span><b>${esc(s.trencher)}</b><small>${esc(TRENCHER_CM[s.trencher] || '')}</small></div>
      <div class="reg">${h ? `<img src="${h.img}" alt="${esc(h.name)} hood">` : '<img src="img/logo.png" alt="">'}<span>Hood</span><b class="sm">${h ? esc(h.name) : 'Not listed'}</b></div>
    </div>
    <dl class="kv">
      <dt>Course</dt><dd>${esc(s.course)}</dd>
      <dt>Phone</dt><dd>${s.phone ? `<a class="tel" href="${telHref(s.phone)}">${esc(fmtPhone(s.phone))}</a>` : '—'}</dd>
      <dt>Email</dt><dd>${esc(s.email) || '—'}</dd>
      <dt>Campus</dt><dd>${esc(s.campus) || '—'}</dd>
    </dl>
    <div class="field">
      <div class="inline">
        <div><label>Attendance</label>${attSelect(s)}</div>
        ${showCall ? `<div><label>Follow-up call</label>${callSelect(s)}</div>` : ''}
      </div>
      <label for="note">Notes</label>
      <textarea id="note" data-id="${esc(s.sid)}" placeholder="e.g. Swapped to L gown">${esc(s.note || '')}</textarea>
    </div>`;
}
function selectStudent(sid) {
  selected = sid; renderList(); renderCard();
  if (innerWidth <= 900) $('card').classList.add('open');
  else { const r = $('list').querySelector('.row.sel'); if (r) r.scrollIntoView({ block: 'nearest' }); $('card').scrollTop = 0; }
}
function renderDesk() {
  renderStats(); renderChips(); renderList();
  const a = document.activeElement;
  if (a && a.id === 'note' && a.dataset.id === selected) return;
  renderCard();
}

// Stock
function stockRows(item) {
  const sizes = item === 'trencher' ? TRENCHER_SIZES : item === 'hood' ? HOODS.map(h => h.name) : GOWN_SIZES;
  const extra = Object.values(stock).filter(r => r.item === item && !sizes.includes(r.size)).map(r => r.size);
  return [...sizes, ...extra].map(size => {
    const of = all().filter(s => counts(s) && (
      item === 'trencher' ? s.trencher === size :
      item === 'hood' ? (hoodOf(s.course) || {}).name === size :
      s.gown_type.toLowerCase() === item && s.gown_size === size));
    const r = { size, needed: of.length, toGo: 0, out: 0, ret: 0 };
    of.forEach(s => { if (s.status === 'out') r.out++; else if (s.status === 'ret') r.ret++; else r.toGo++; });
    r.inStock = (stock[stockKey(item, size)] || {}).in_stock || 0;
    r.bal = r.inStock - r.needed;
    return r;
  });
}
const STOCK_GROUPS = [
  { item: 'bachelor', title: 'Bachelor gowns', img: 'img/gown-bachelor.jpg' },
  { item: 'master', title: 'Master gowns', img: 'img/gown-master.jpg' },
  { item: 'trencher', title: 'Trenchers', img: 'img/trencher.jpg' },
  { item: 'hood', title: 'Hoods', img: 'img/hood-red-blue.jpg' }
];
function balTag(b) { return b < 0 ? `<span class="bal short">Short ${-b}</span>` : b > 0 ? `<span class="bal spare">Spare ${b}</span>` : '<span class="bal even">Exact</span>'; }
function shortCount() { return STOCK_GROUPS.reduce((n, g) => n + stockRows(g.item).filter(r => r.needed && r.bal < 0).length, 0); }
function renderStock() {
  const groups = STOCK_GROUPS.map(g => ({ ...g, rows: stockRows(g.item) }));
  const sum = (g, k) => g.rows.reduce((n, r) => n + r[k], 0);
  const short = shortCount();
  statTiles($('stockStats'), [
    ...groups.map(g => ({ v: sum(g, 'needed'), l: `${g.title} needed` })),
    { v: short, l: short === 1 ? 'Size short' : 'Sizes short', c: short ? 'x' : 'r' }
  ]);
  guarded('stockGrid', () => {
    $('stockGrid').innerHTML = groups.map(g => `
      <div class="panel">
        <div class="panel-h"><img src="${g.img}" alt=""><div><h3>${g.title}</h3><p>${sum(g, 'needed')} needed · ${sum(g, 'toGo')} to hand out · ${sum(g, 'out')} with graduates</p></div></div>
        <div class="scroll"><table>
          <thead><tr><th>${g.item === 'hood' ? 'Colour' : 'Size'}</th><th>Needed</th><th>To hand out</th><th>Out now</th><th>Returned</th><th>In stock</th><th>Balance</th></tr></thead>
          <tbody>${g.rows.map(r => `<tr>
            <td class="sz">${esc(r.size)}</td><td>${r.needed}</td><td>${r.toGo}</td><td>${r.out}</td><td>${r.ret}</td>
            <td><input class="qty" type="number" min="0" inputmode="numeric" value="${r.inStock}" data-item="${g.item}" data-size="${esc(r.size)}" aria-label="${esc(g.title)} ${esc(r.size)} in stock"></td>
            <td>${balTag(r.bal)}</td></tr>`).join('')}</tbody>
          <tfoot><tr><td>Total</td><td>${sum(g, 'needed')}</td><td>${sum(g, 'toGo')}</td><td>${sum(g, 'out')}</td><td>${sum(g, 'ret')}</td><td>${sum(g, 'inStock')}</td><td>${balTag(sum(g, 'inStock') - sum(g, 'needed'))}</td></tr></tfoot>
        </table></div>
      </div>`).join('');
  });
}

// Follow-up calls
function callPool(f) {
  return all().filter(s => {
    if (f === 'out') return s.status === 'out';
    if (f === 'confirmed') return s.call_status === 'confirmed';
    return s.status === 'out' && (s.call_status || 'not_called') === f;
  });
}
function callList() {
  const q = norm($('qCalls').value.trim());
  return callPool(callFilter).filter(s => matchQ(s, q)).sort((a, b) => String(a.collected_at || '').localeCompare(String(b.collected_at || '')) || byName(a, b));
}
function renderCalls() {
  const n = f => callPool(f).length;
  statTiles($('callStats'), [
    { v: n('out'), l: 'Still out', c: 'o', f: 'out' },
    { v: n('not_called'), l: 'Not called yet', c: 'c', f: 'not_called' },
    { v: n('no_answer'), l: 'No answer', f: 'no_answer' },
    { v: n('promised'), l: 'Promised to return', f: 'promised' },
    { v: n('keeping'), l: 'Took gown home', c: 'x', f: 'keeping' }
  ], callFilter);
  $('callChips').innerHTML = [['out', 'Everyone still out'], ...Object.entries(CALL)]
    .map(([k, v]) => `<button type="button" class="chip${callFilter === k ? ' on' : ''}" data-cf="${k}">${esc(v)} (${n(k)})</button>`).join('');
  guarded('callList', () => {
    const list = callList();
    $('callList').innerHTML = list.length ? `<div class="crow h"><div>Graduate</div><div>Contact</div><div>Holding</div><div>Call status</div></div>` + list.map(s => `
      <div class="crow">
        <div><div class="nm">${esc(s.name)}</div><div class="sub">${esc(s.sid)}${isAway(s) ? ' · <span style="color:var(--red)">Not attending</span>' : ''}</div></div>
        <div><a class="tel" href="${telHref(s.phone)}">${esc(fmtPhone(s.phone))}</a><div class="sub">${esc(s.email)}</div></div>
        <div><div>${esc(regaliaText(s))}</div><div class="sub">Collected ${esc(fmtTime(s.collected_at)) || '—'}</div></div>
        <div>${callSelect(s)}
          <input class="cnote" data-cnote="${esc(s.sid)}" value="${esc(s.call_note || '')}" placeholder="Call note, e.g. dropping off Friday" aria-label="Call note for ${esc(s.name)}">
          ${s.call_at && s.call_status !== 'not_called' ? `<div class="sub">Last update ${esc(fmtTime(s.call_at))}${s.call_by ? ' by ' + esc(who(s.call_by)) : ''}</div>` : ''}
        </div>
      </div>`).join('')
      : `<div class="empty">${callFilter === 'out' ? 'Nobody is holding regalia right now.' : 'No one in this group.'}</div>`;
  });
}

// Attendance
function attPool(f) {
  return all().filter(s => f === 'all' || (f === 'yes' && !isAway(s)) || (f === 'no' && isAway(s)) || (f === 'holding' && isAway(s) && s.status === 'out'));
}
function attList() { const q = norm($('qAtt').value.trim()); return attPool(attFilter).filter(s => matchQ(s, q)).sort(byName); }
function renderAtt() {
  const n = f => attPool(f).length;
  statTiles($('attStats'), [
    { v: n('all'), l: 'Total graduates', f: 'all' },
    { v: n('yes'), l: 'Attending', c: 'r', f: 'yes' },
    { v: n('no'), l: 'Not attending', c: 'x', f: 'no' },
    { v: n('holding'), l: 'Not attending · holding regalia', c: 'o', f: 'holding' }
  ], attFilter);
  $('attChips').innerHTML = [['all', 'Everyone'], ['yes', 'Attending'], ['no', 'Not attending'], ['holding', 'Not attending · holding regalia']]
    .map(([k, v]) => `<button type="button" class="chip${attFilter === k ? ' on' : ''}" data-af="${k}">${esc(v)} (${n(k)})</button>`).join('');
  guarded('attList', () => {
    const list = attList();
    $('attList').innerHTML = list.length ? `<div class="crow arow h"><div>Graduate</div><div>Course &amp; regalia</div><div>Collection</div><div>Attendance</div></div>` + list.map(s => {
      const [c, l] = pill({ ...s, attending: true });
      return `<div class="crow arow">
        <div><div class="nm">${esc(s.name)}</div><div class="sub">${esc(s.sid)}</div></div>
        <div><div>${esc(shortCourse(s.course))}</div><div class="sub">${esc(regaliaText(s))}</div></div>
        <div><span class="pill ${c}" style="display:inline-block">${l}</span></div>
        <div>${attSelect(s)}</div>
      </div>`;
    }).join('') : '<div class="empty">No one in this group.</div>';
  });
}

// Activity
function logList() {
  const q = norm($('qLog').value.trim());
  return activity.filter(a => {
    if (!q) return true;
    const s = a.sid && students[a.sid];
    return [a.by, a.sid, a.action, a.detail, s && s.name].some(v => norm(v).includes(q));
  });
}
function renderLog() {
  const list = logList().slice(0, 300);
  $('logList').innerHTML = list.length ? `<div class="crow lrow h"><div>When</div><div>Staff</div><div>Graduate</div><div>Change</div></div>` + list.map(a => {
    const s = a.sid && students[a.sid];
    return `<div class="crow lrow">
      <div class="sub">${esc(fmtTime(a.at))}</div>
      <div>${esc(who(a.by)) || '—'}</div>
      <div>${s ? `<span class="nm">${esc(s.name)}</span> <span class="sub">${esc(a.sid)}</span>` : (a.sid ? esc(a.sid) : '<span class="sub">—</span>')}</div>
      <div><b>${esc(a.action)}</b> <span class="sub">${esc(a.detail)}</span></div>
    </div>`;
  }).join('') : '<div class="empty">No activity yet. Changes made by staff appear here.</div>';
}

function renderBadges() {
  const out = all().filter(s => s.status === 'out').length, short = shortCount();
  $('nOut').textContent = out;
  $('nShort').textContent = short; $('nShort').hidden = !short;
}
function renderAll() {
  renderBadges();
  ({ desk: renderDesk, stock: renderStock, calls: renderCalls, att: renderAtt, log: renderLog })[tab]();
}
function showTab(t) {
  tab = t;
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  ['desk', 'stock', 'calls', 'att', 'log'].forEach(k => { $('v-' + k).hidden = k !== t; });
  if (t !== 'desk') $('card').classList.remove('open');
  document.body.classList.toggle('desk-mode', t === 'desk');
  renderAll();
  scrollTo({ top: 0 });
}

// CSV export per tab
function csvDownload(name, rows) {
  const cell = v => { const t = String(v ?? ''); return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
  const csv = '﻿' + rows.map(r => r.map(cell).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.download = `${EVENT.toLowerCase()}-${name}-${new Date().toISOString().slice(0, 10)}.csv`;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
const studentCols = ['Name', 'Student ID', 'Email', 'Phone', 'Course', 'Gown', 'Gown size', 'Trencher', 'Hood', 'Status', 'Collected', 'Returned', 'Attending', 'Call status', 'Last call', 'Called by', 'Call note', 'Notes', 'Walk-in'];
const studentRow = s => [s.name, s.sid, s.email, fmtPhone(s.phone), s.course, s.gown_type, s.gown_size, s.trencher, (hoodOf(s.course) || {}).name || '', STATUS[s.status], fmtTime(s.collected_at), fmtTime(s.returned_at), isAway(s) ? 'No' : 'Yes', CALL[s.call_status] || '', fmtTime(s.call_at), s.call_by || '', s.call_note || '', s.note || '', s.walkin ? 'Yes' : ''];
const EXPORTS = {
  desk: () => csvDownload('graduates', [studentCols, ...deskMatches().list.map(studentRow)]),
  calls: () => csvDownload('follow-up-calls', [studentCols, ...callList().map(studentRow)]),
  att: () => csvDownload('attendance', [studentCols, ...attList().map(studentRow)]),
  stock: () => csvDownload('stock', [['Item', 'Size', 'Needed', 'To hand out', 'Out now', 'Returned', 'In stock', 'Balance'],
    ...STOCK_GROUPS.flatMap(g => stockRows(g.item).map(r => [g.title, r.size, r.needed, r.toGo, r.out, r.ret, r.inStock, r.bal]))]),
  log: () => csvDownload('activity', [['When', 'Staff', 'Student ID', 'Name', 'Action', 'Detail'],
    ...logList().map(a => [fmtTime(a.at), a.by || '', a.sid || '', (students[a.sid] || {}).name || '', a.action, a.detail])])
};

// Events
$('tabs').addEventListener('click', e => { const b = e.target.closest('.tab'); if (b) showTab(b.dataset.tab); });
document.addEventListener('click', e => { const b = e.target.closest('[data-export]'); if (b) EXPORTS[b.dataset.export](); });
$('undoBtn').onclick = () => { const u = lastUndo; lastUndo = null; $('toast').classList.remove('show'); if (u) u(); };

$('q').addEventListener('input', renderList);
$('q').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); const { list } = deskMatches(); if (list[0]) selectStudent(list[0].sid); } });
document.addEventListener('keydown', e => {
  if (e.key === '/' && tab === 'desk' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) { e.preventDefault(); $('q').focus(); $('q').select(); }
  if (e.key === 'Escape') $('card').classList.remove('open');
});
$('list').addEventListener('click', e => { const r = e.target.closest('.row'); if (r) selectStudent(r.dataset.id); });
$('list').addEventListener('keydown', e => { const r = e.target.closest('.row'); if (r && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); selectStudent(r.dataset.id); } });
$('stats').addEventListener('click', e => { const b = e.target.closest('.stat'); if (b) { filter = filter === b.dataset.f ? 'all' : b.dataset.f; renderStats(); renderList(); } });
$('courseChips').addEventListener('click', e => { const b = e.target.closest('.chip'); if (b) { course = b.dataset.c; renderChips(); renderList(); } });
$('card').addEventListener('click', e => {
  const a = e.target.closest('[data-act]'); if (a) return act(selected, a.dataset.act);
  if (e.target.closest('[data-closecard]')) $('card').classList.remove('open');
});
$('card').addEventListener('input', e => { if (e.target.id === 'note') saveText(e.target.dataset.id, 'note', e.target.value); });

// Dropdowns shared by card, calls and attendance
document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.call) setCall(t.dataset.call, t.value);
  else if (t.dataset.att) setAttending(t.dataset.att, t.value === '1');
  else if (t.dataset.item) setStock(t.dataset.item, t.dataset.size, t.value);
});
$('callList').addEventListener('input', e => { if (e.target.dataset.cnote) saveText(e.target.dataset.cnote, 'call_note', e.target.value); });
$('stockGrid').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.dataset.item) e.target.blur(); });

$('callStats').addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (b) { callFilter = b.dataset.f; renderCalls(); } });
$('callChips').addEventListener('click', e => { const b = e.target.closest('[data-cf]'); if (b) { callFilter = b.dataset.cf; renderCalls(); } });
$('qCalls').addEventListener('input', renderCalls);
$('attStats').addEventListener('click', e => { const b = e.target.closest('[data-f]'); if (b) { attFilter = b.dataset.f; renderAtt(); } });
$('attChips').addEventListener('click', e => { const b = e.target.closest('[data-af]'); if (b) { attFilter = b.dataset.af; renderAtt(); } });
$('qAtt').addEventListener('input', renderAtt);
$('qLog').addEventListener('input', renderLog);

$('copyCalls').onclick = async () => {
  const text = callList().map(s => `${s.name} (${s.sid}) – ${fmtPhone(s.phone)} – ${CALL[s.call_status] || CALL.not_called}`).join('\n');
  if (!text) return toast('No one to copy in this view');
  try { await navigator.clipboard.writeText(text); toast(`Copied ${text.split('\n').length} names and numbers`); }
  catch { toast('Copy was blocked by the browser. Use Export CSV instead.'); }
};

// Walk-ins
document.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => b.closest('dialog').close(); });
$('addBtn').onclick = () => {
  const cs = [...new Set([...all().map(s => s.course), ...HOODS.map(h => h.course)])].sort();
  $('aC').innerHTML = cs.map(c => `<option>${esc(c)}</option>`).join('');
  $('addForm').reset(); $('addErr').textContent = '';
  $('addDlg').showModal(); $('aN').focus();
};
$('aC').addEventListener('change', () => { $('aT').value = /^Master/.test($('aC').value) ? 'Master' : 'Bachelor'; });
$('addForm').addEventListener('submit', async e => {
  e.preventDefault();
  const sid = $('aI').value.trim().toUpperCase();
  if (!/^[A-Z0-9._-]{2,40}$/.test(sid)) { $('addErr').textContent = 'Student ID can only use letters, numbers, dots, dashes and underscores.'; return; }
  if (students[sid]) { $('addErr').textContent = `${sid} is already on the list.`; return; }
  const row = { event: EVENT, sid, name: $('aN').value.trim(), email: $('aE').value.trim(), phone: $('aP').value.trim(), campus: CFG.CAMPUS || '', course: $('aC').value, gown_type: $('aT').value, gown_size: $('aG').value, trencher: $('aM').value, walkin: true, updated_by: me && me.email };
  $('addErr').textContent = 'Saving…';
  const { data, error } = await sb.from('students').insert(row).select();
  if (error || !data || !data.length) { $('addErr').textContent = 'Could not add: ' + (error ? error.message : 'unknown error'); return; }
  students[sid] = data[0];
  logActivity(sid, 'Walk-in added', regaliaText(data[0]));
  $('addDlg').close(); $('q').value = '';
  selectStudent(sid); renderAll(); toast(`${row.name} added`);
});
addEventListener('resize', () => { if (innerWidth > 900) $('card').classList.remove('open'); });

// Data loading + live updates
async function loadAll() {
  const [st, sk, ac] = await Promise.all([
    sb.from('students').select('*').eq('event', EVENT).limit(5000),
    sb.from('stock').select('*').eq('event', EVENT).limit(500),
    sb.from('activity').select('*').eq('event', EVENT).order('at', { ascending: false }).limit(500)
  ]);
  const err = st.error || sk.error || ac.error;
  if (err) { setSync('bad', 'Offline'); showWarn(`Could not load data (${err.message}).`); return; }
  students = Object.fromEntries(st.data.map(r => [r.sid, r]));
  stock = Object.fromEntries(sk.data.map(r => [stockKey(r.item, r.size), r]));
  activity = ac.data;
  loaded = true; setSync('ok', 'Saved · live'); showWarn(''); renderAll();
}
function subscribe() {
  if (chan) sb.removeChannel(chan);
  const f = { schema: 'public', filter: 'event=eq.' + EVENT };
  chan = sb.channel('gowns-' + EVENT)
    .on('postgres_changes', { ...f, event: '*', table: 'students' }, p => {
      if (p.eventType === 'DELETE') { if (p.old && p.old.sid) delete students[p.old.sid]; }
      else if (p.new && p.new.sid) students[p.new.sid] = p.new;
      renderAll();
    })
    .on('postgres_changes', { ...f, event: '*', table: 'stock' }, p => { if (p.new && p.new.item) stock[stockKey(p.new.item, p.new.size)] = p.new; renderAll(); })
    .on('postgres_changes', { ...f, event: 'INSERT', table: 'activity' }, p => { if (p.new && !activity.some(a => a.id === p.new.id)) activity.unshift(p.new); if (tab === 'log') renderLog(); })
    .subscribe(status => {
      if (status === 'SUBSCRIBED') setSync('ok', 'Saved · live');
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') setSync('bad', 'Reconnecting…');
    });
}
// Phones drop the live connection when locked; reload on return
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && me) loadAll(); });
addEventListener('online', () => { if (me) { loadAll(); subscribe(); } });
addEventListener('offline', () => { setSync('bad', 'Offline'); showWarn('You are offline. Changes will not save until you reconnect.'); });

// Sign in
function showApp(on) { $('login').hidden = on; $('app').hidden = !on; if (!on) document.body.classList.remove('desk-mode'); }
async function startSession(session) {
  me = session && session.user;
  if (!me) { showApp(false); return; }
  $('meTxt').textContent = me.email || '';
  showApp(true); document.body.classList.toggle('desk-mode', tab === 'desk'); renderAll();
  await loadAll(); subscribe();
}
$('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  $('loginErr').textContent = 'Signing in…';
  const { data, error } = await sb.auth.signInWithPassword({ email: $('lEmail').value.trim(), password: $('lPass').value });
  if (error) { $('loginErr').textContent = /invalid/i.test(error.message) ? 'Wrong email or password.' : error.message; return; }
  $('loginErr').textContent = ''; $('lPass').value = '';
  startSession(data.session);
});
$('outBtn').onclick = async () => {
  await sb.auth.signOut();
  if (chan) { sb.removeChannel(chan); chan = null; }
  me = null; students = {}; stock = {}; activity = []; loaded = false; selected = null;
  showApp(false);
};

// Boot
$('eventName').textContent = CFG.EVENT_NAME || '';
if (CFG.EVENT_NAME) $('loginEvent').textContent = CFG.EVENT_NAME;
(async () => {
  const missing = !CFG.SUPABASE_URL || !CFG.SUPABASE_KEY || /PASTE/.test(CFG.SUPABASE_URL + CFG.SUPABASE_KEY);
  if (!window.supabase || missing) {
    showApp(false); $('loginForm').hidden = true;
    $('loginErr').textContent = !window.supabase ? 'Could not load the sign-in service. Check your connection and refresh.' : 'Setup not finished: add the Supabase URL and key to config.js.';
    return;
  }
  sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_KEY);
  const { data } = await sb.auth.getSession();
  startSession(data.session);
  sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT') { me = null; showApp(false); } });
})();
}
