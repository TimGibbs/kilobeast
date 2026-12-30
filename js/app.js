// Screens, saving, sound and the week loop. Rules live in rules/, pictures in shared/scene.ts.
import * as K from '../rules/index.js';
import * as cupRules from '../rules/cup.js';
import * as CupView from '../shared/cup-view.js';
import { esc } from '../shared/cup-view.js';
import { AIM, ARENA, BACK, CHARGE, CRITICAL, POWER, RANCH, SAP, TOWN, moveStats, moveText, odds, stepText } from '../shared/icons.js';
import { distance, range } from '../shared/range.js';
import { Stage } from '../shared/scene.js';
const Cup = { ...cupRules }; // a copy, so that a browser test can set up a rare result
const $ = (id) => document.getElementById(id), body = document.body;
const money = (n) => n.toLocaleString('en-GB') + ' cr', wait = (ms) => new Promise(r => setTimeout(r, ms));
// The game is split into places, and each place into pages. The first page of a place is the one its tab opens, and the others are reached from there.
const PLACES = {
    ranch: { name: 'Ranch', icon: RANCH, pages: ['home', 'drills', 'school', 'beast', 'stores', 'buildings'] },
    town: { name: 'Town', icon: TOWN, pages: ['town', 'shop', 'trainer', 'hatchery', 'archive'] },
    arena: { name: 'Arena', icon: ARENA, pages: ['cups'] },
};
const PLACE_KEYS = Object.keys(PLACES), placeOf = (t) => PLACE_KEYS.find(p => PLACES[p].pages.includes(t)), frontOf = (p) => PLACES[p].pages[0];
const TITLES = { drills: 'Drills', school: 'Fight school', beast: 'Beast', stores: 'Stores', buildings: 'Buildings', shop: 'Shop', trainer: 'Trainer', hatchery: 'Hatchery', archive: 'Archive' };
const NEEDS_BEAST = ['drills', 'school', 'beast']; // the rest can be visited while the pasture is empty
// S is the game being played, and null on a title screen with no game. Code that only runs during a game says S!
let S = null, tab = 'home', fresh = [], busy = false, muted = false, partner = 'random';
/* ---------- saving: this browser at once, the player's private store when available ---------- */
const KEY = 'kilobeast-save-1';
let cloud = null, cloudReady = false, cloudTimer;
const readLocal = () => { try {
    const s = JSON.parse(localStorage.getItem(KEY));
    return s && K.catchUp(s);
}
catch {
    return null;
} };
function save() {
    if (!S)
        return;
    S.seq++;
    S.at = Date.now();
    const json = JSON.stringify(S);
    try {
        localStorage.setItem(KEY, json);
    }
    catch { }
    if (cloud && cloudReady) {
        clearTimeout(cloudTimer);
        cloudTimer = setTimeout(() => cloud.set({ v: 1, at: S.at, json: JSON.stringify(S) }).catch(() => { }), 1200);
    }
}
async function openCloud() {
    try {
        const host = window.claude;
        if (!host?.use)
            return;
        const [db, user] = await Promise.all([host.use('db'), host.use('user')]);
        if (!db || !user)
            return;
        cloud = db.doc('data/users/' + await user.id() + '/save');
        const snap = await cloud.get();
        if (snap.metadata?.fromCache)
            return;
        cloudReady = true;
        const local = S || readLocal();
        if (snap.exists) {
            const d = snap.data();
            if (!local || d.at > (local.at || 0)) {
                if (!S) {
                    try {
                        localStorage.setItem(KEY, d.json);
                    }
                    catch { }
                    drawTitle();
                }
            }
        }
        if (S)
            save();
    }
    catch { }
}
/* ---------- sound ---------- */
let ac = null;
const audio = () => { if (muted)
    return null; try {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    if (ac.state === 'suspended')
        ac.resume();
    return ac;
}
catch {
    return null;
} };
function tone(f, d = .12, type = 'square', vol = .05, to = f, at = 0) { const a = audio(); if (!a)
    return; const o = a.createOscillator(), g = a.createGain(), t = a.currentTime + at; o.type = type; o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + d); g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(.0001, t + d); o.connect(g).connect(a.destination); o.start(t); o.stop(t + d); }
const sfx = { tap: () => tone(520, .05, 'triangle', .05), good: () => [523, 659, 784].forEach((f, i) => tone(f, .14, 'triangle', .08, f, i * .08)), bad: () => tone(220, .3, 'triangle', .08, 120), win: () => [523, 659, 784, 1047, 784, 1047].forEach((f, i) => tone(f, .18, 'square', .04, f, i * .11)),
    hit: (big) => { tone(big ? 130 : 220, big ? .28 : .12, 'sawtooth', big ? .12 : .07, 40); if (big)
        tone(60, .3, 'sine', .2, 30); }, miss: () => tone(700, .12, 'sine', .04, 1100), block: () => tone(900, .09, 'square', .04, 500), wind: (big) => tone(big ? 150 : 260, big ? .5 : .2, 'sine', .04, big ? 420 : 500),
    cry: (b) => { const r = K.rngFrom(b.seed), base = 160 + r() * 520, n = 2 + Math.floor(r() * 3), ty = ['square', 'sawtooth', 'triangle'][Math.floor(r() * 3)]; for (let i = 0; i < n; i++)
        tone(base * (.7 + r() * .9), .1 + r() * .16, ty, .05, base * (.6 + r() * 1.1), i * .12); } };
/* ---------- small ui parts ---------- */
let modalDone = null;
const modal = (html, side) => { $('card').innerHTML = html; $('modal').hidden = false; $('modal').className = side ? 'aside' : ''; $('card').scrollTop = 0; const f = $('card').querySelector('input,[data-ok]'); if (f && !side)
    f.focus({ preventScroll: true }); };
// The answer is the data-ok of the button pressed, or what was typed in the box it names. null means they went back.
const ask = (html, side) => new Promise(res => { modalDone = v => { modalDone = null; $('modal').hidden = true; res(v); }; modal(html, side); });
const tell = (t, p, ok = 'Continue', side) => ask(`<h2>${t}</h2>${p}<div class="row"><button class="btn" data-ok="1">${ok}</button></div>`, side);
// What came of a week of training. It sits to one side, so that the creature can be seen taking it in.
const results = (title, line, table) => { const seen = tell(title, `${line ? `<p>${line}</p>` : ''}${table}`, 'Continue', true); $('card').querySelector('[data-ok]').focus({ preventScroll: true }); return seen; };
let toastT;
const toast = (m) => { $('toast').textContent = m; $('toast').className = 'on'; clearTimeout(toastT); toastT = setTimeout(() => $('toast').className = '', 2800); };
const gauge = (n, v, hot) => `<div class="gauge${hot ? ' hot' : ''}">${n} ${Math.round(v)}<i><b style="width:${v}%"></b></i></div>`;
const statsOf = (g) => Object.entries(g);
// The game hints at what something does, and the wiki has the numbers (see "Words in the game" in the README).
const much = (v, words) => words[v >= 11 ? 0 : v >= 6 ? 1 : v >= 3 ? 2 : 3];
const gains = (g) => statsOf(g).map(([k, v]) => { const n = K.STAT_INFO[k][0]; return `<span class="${v > 0 ? 'up' : 'down'}">${v > 0 ? `${much(v, ['Great for', 'Good for', 'Some', 'Hardly any'])} ${n}` : `${n} slips`}</span>`; }).join(', ');
// What training did to each stat, with the numbers. `also` names stats to list even if they did not move.
const changes = (b, was, also = []) => {
    const l = K.STATS.filter(k => b.stats[k] !== was[k] || also.includes(k)), top = Math.max(...K.STATS.map(k => Math.max(b.stats[k], was[k])));
    return `<div class="results">${l.map(k => { const now = b.stats[k], d = now - was[k], low = Math.min(now, was[k]) / top * 100; return `<div class="result ${d > 0 ? 'up' : d < 0 ? 'down' : ''}"><span>${K.STAT_INFO[k][0]}</span><i><b style="width:${low}%"></b><u style="left:${low}%;width:${Math.abs(d) / top * 100}%"></u></i><strong>${d > 0 ? '+' + d : d < 0 ? '−' + -d : 'No change'}</strong><em><span class="sr">now </span>${now}</em></div>`; }).join('')}</div>`;
};
function mindChart(b, marks = []) {
    const T = K.temperature(b.composure), out = (d) => {
        let h = `<div class="grid"><span class="h"></span>${K.CHARGES.map(c => `<span class="h c">${c} charge</span>`).join('')}`;
        for (let band = 0; band < 4; band++) {
            h += `<span class="h">${range(band)}</span>`;
            for (let l = 0; l < 3; l++) {
                const c = K.cellOf(d, band, l), [q, g] = [0, 1].map(s => K.loadoutsOf(b).some((_, k) => K.loadout(b, k)[band][s])), p = K.odds(b.w, c, T, [true, true, true, true, !!q, !!g && l > 0]), a = p.indexOf(Math.max(...p));
                h += `<span class="cell${marks.includes(c) ? ' new' : ''}" style="background:var(--${K.ACTIONS[a]})">${K.ACTION_TEXT[K.ACTIONS[a]]}<small>${Math.round(p[a] * 100)}%</small></span>`;
            }
        }
        return h + '</div>';
    };
    return `<div class="mind"><h3>When the foe is calm</h3>${out(false)}<h3>When the foe is charged or swinging</h3>${out(true)}</div>`;
}
const favourites = (b) => { const T = K.temperature(b.composure), r = []; for (let c = 0; c < 24; c++) {
    const p = K.odds(b.w, c, T);
    r.push(p.indexOf(Math.max(...p)) + ':' + Math.round(Math.max(...p) * 12));
} return r; };
const changed = (a, b) => b.map((x, i) => x !== a[i] ? i : -1).filter(i => i >= 0);
/* ---------- loadouts ---------- */
// Two buttons to pick what it starts a bout with. The boxes show where each loadout has a hit. Used wherever a bout is about to start.
const loadouts = (b) => `<div class="acts" role="group" aria-label="Loadout" data-loadouts="${esc(b.id)}">${K.loadoutsOf(b).map((_, i) => {
    const l = K.loadout(b, i), on = i === (b.chosen || 0), at = (s) => range(l.flatMap((x, d) => x[s] ? [d] : []));
    return act(`loadout:${i}.${esc(b.id)}`, `Loadout ${i + 1}`, `<span class="reach">Quick ${at(0)}</span><span class="reach">Big ${at(1)}</span><span class="${on ? 'up' : ''}">${on ? 'Starts with this' : 'Tap to start with this'}</span>`, false, '', `aria-pressed="${on}"`);
}).join('')}</div>`;
// The chosen loadout. Every spot shows its move and what that move does from there, and opens a list of the others that fit.
function loadoutEditor(b) {
    const now = K.loadoutsOf(b)[b.chosen || 0], spot = (s) => { const any = K.movesFor(b, s).length, i = now[s], t = i === null ? null : K.techOf(b, i, s >> 1); return `<button class="spot" id="spot${s}" data-do="spot:${s}" aria-label="${s % 2 ? 'Big' : 'Quick'} move, ${K.BANDS[s >> 1].toLowerCase()} range: ${t ? `${t.name}, ${moveText(t)}` : any ? 'empty' : 'none known'}" ${any ? '' : 'disabled'}>${t ? `<b>${t.name}</b>${moveStats(t)}` : `<span class="none">${any ? 'Empty' : 'None known'}</span>`}</button>`; };
    return `<div class="loadout"><span></span><b>Quick</b><b>Big</b>${K.BANDS.map((_, d) => range(d) + spot(d * 2) + spot(d * 2 + 1)).join('')}</div>`;
}
/* ---------- ranch panel ---------- */
const nextCup = () => S.week + ((4 - S.week % 4) % 4), rankOf = (b) => K.RANKS[b.rank], cupFor = (w) => K.makeCup(S.beast.rank, K.examWeek(w), S.cupSeed + w, K.cupFormat(w));
const CUP_IS = { robin: 'a round robin', knockout: 'a knockout', groups: 'two groups and a final', swiss: 'a Swiss cup' };
function advice() {
    const b = S.beast, w = K.wear(b);
    if (K.cupWeek(S.week))
        return [`It is cup week. ${K.examWeek(S.week) ? 'This one is an exam: win all three bouts to go up a rank.' : `This one is ${CUP_IS[K.cupFormat(S.week)]}.`}`, 0];
    if (w)
        return [`${esc(b.name)} is worn out. Weeks like this ${w > 1 ? 'are cutting its life short' : 'shorten its life'}. Rest it.`, 1];
    if (b.stress > 45)
        return ['Stress is building up. A stressed beast slacks off in drills and panics in bouts.', 1];
    if (b.rank < 2 && b.taught < 4)
        return ['From rank C you only get three calls, and from rank B none at all. Start fight school early.', 0];
    if (b.left < 14)
        return [`${esc(b.name)} is slowing down. When its weeks run out it moves to the archive, where it can pass on what it knows.`, 0];
    return [`Next cup in ${nextCup() - S.week} week${nextCup() - S.week === 1 ? '' : 's'}${K.examWeek(nextCup()) ? ', and it is an exam for the next rank' : ''}. Look at who is entering before you plan.`, 0];
}
function draw() {
    if (!S)
        return;
    Stage.setRanch(S.ranch, S.champion);
    const b = S.beast, m = Math.floor((S.week - 1) / 4), mo = 'Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec'.split(',')[m % 12];
    if (!b && NEEDS_BEAST.includes(tab))
        tab = 'home';
    const place = placeOf(tab), title = TITLES[tab];
    Stage.visit(place, tab, b?.rank);
    $('when').textContent = `${mo}, week ${(S.week - 1) % 4 + 1}, year ${Math.floor(m / 12) + 1}`;
    $('cash').textContent = money(S.cash);
    $('mute').textContent = muted ? 'Sound off' : 'Sound on';
    $('strip').hidden = !b || place === 'town';
    if (b)
        $('strip').innerHTML = `<div class="who"><h2>${esc(b.name)}</h2><span class="stamp">Rank ${rankOf(b)}</span><span>${K.stage(b).name}, ${Math.max(0, b.left)} weeks left</span></div><div class="gauges">${gauge('Fatigue', b.fatigue, b.fatigue > 55)}${gauge('Stress', b.stress, b.stress > 45)}${gauge('Bond', b.bond)}${gauge('Composure', b.composure)}</div>`;
    $('tabs').innerHTML = PLACE_KEYS.map(p => `<button data-tab="${frontOf(p)}" aria-current="${p === place}">${PLACES[p].icon} ${PLACES[p].name}${p === 'arena' && b && K.cupWeek(S.week) ? '<i class="dot"></i><span class="sr">, cup week</span>' : ''}</button>`).join('');
    $('crumb').hidden = !title;
    $('crumb').innerHTML = title ? `<button data-tab="${frontOf(place)}" aria-label="Back to the ${place}">${BACK} Back</button><h2>${title}</h2>` : '';
    const top = $('page').dataset.tab === tab ? $('page').scrollTop : 0;
    $('page').dataset.tab = tab;
    $('page').innerHTML = PAGES[tab](b);
    $('page').scrollTop = top;
}
// Nobody can leave before the week is over.
function visit(t) {
    if (busy && placeOf(t) !== placeOf(tab))
        return toast('One moment. The week is not over yet.');
    sfx.tap();
    tab = t;
    draw();
    (document.querySelector('#crumb button') || document.querySelector('#tabs [aria-current=true]')).focus({ preventScroll: true });
}
const noDrills = (b, k) => { const { name } = K.BUILDINGS[k], { cost } = K.nextLevel(S, k), on = K.offers(S).includes(k); return `<p class="tip warn">${K.FAMILIES[b.fam].name}s need a ${name.toLowerCase()} for drills. Until there is one, ${esc(b.name)} can still rest, explore, study, go to fight school and enter cups.${on ? '' : ` ${wanting(S, k)}`}</p>${on ? `<button class="btn" data-do="build:${k}" ${K.canBuild(S, k) ? '' : 'disabled'}>Build the ${name.toLowerCase()} for ${money(cost)}</button>` : ''}`; };
// When the builder can next be asked, and what they will want to see.
const calls = (s) => { const v = K.nextVisit(s.week); return `The builder next calls in ${v.month}, ${v.weeks} week${v.weeks === 1 ? '' : 's'} from now`; };
const builderSays = (s) => ({
    open: `<b>The builder is here until the end of ${K.MONTHS[K.monthOf(s.week)]}.</b> ${K.offers(s).length ? 'They have time for one job.' : K.BUILDING_KEYS.some(k => K.nextLevel(s, k)) ? 'They have nothing to offer yet. They want to see you reach a higher rank first.' : 'They looked around, and there is nothing left to improve.'}`, done: `<b>The builder has done this visit's job.</b> ${calls(s)}.`,
    passing: `<b>The builder drove past without stopping.</b> They only call on ranches that have won a cup or an exam lately. ${calls(s)}.`,
    away: `<b>${calls(s)}.</b> ${K.inForm(s) ? 'Keep winning, and they will stop here.' : `They only stop at ranches that have won a cup or an exam lately.`} They take one job each visit.`,
})[K.builder(s)];
const wanting = (s, k) => { const n = K.nextLevel(s, k); return `It costs ${money(n.cost)}${s.best < n.rank ? `, and the builder wants to see you reach a higher rank first` : ''}. ${K.builder(s) === 'open' ? '' : `${calls(s)}${K.inForm(s) ? '' : ', if you have won a cup or an exam lately'}.`}`.trim(); };
const door = (t, name, text, cls = '') => `<button class="act ${cls}" data-tab="${t}"><b>${name}</b>${text}</button>`; // to another page
const act = (d, name, text, off, cls = '', extra = '') => `<button class="act ${cls}" data-do="${d}" ${off ? 'disabled' : ''} ${extra}><b>${name}</b>${text}</button>`;
const MOVE_KEY = `<p class="fine">${POWER} is power, ${AIM} is the chance to hit and ${CHARGE} is the charge it costs, all before stats. ${CRITICAL} is how often a hit is critical, and ${SAP} is the charge it saps from the foe.</p>`;
// What a move is like, with its numbers from the nearest distance it works at, or from `at`. Used for the moves it knows and the ones the trainer could teach.
const moveIs = (b, t, at = Math.min(...t.bands)) => `${moveStats(K.techOf(b, t.i, at))}<span>${range(t.bands)} ${[`${t.slot === 'q' ? 'Quick' : 'Big'}`, t.kind === 'F' ? 'Force' : 'Logic', K.TAG_TEXT[t.tag], stepText(t.step)].filter(Boolean).join(', ')}</span>`;
// The game only says that something is there to learn. What, and why not yet, is for the trainer to say, and the wiki has the numbers.
const ready = (b) => K.readyFor(b).length ? `<span class="up">${esc(b.name)} seems ready to pick up something new</span>` : `<span>Ask what ${esc(b.name)} should work on</span>`;
// What should not be missed on the pages where a player might stay for weeks: a cup, or a creature that needs a rest.
const tip = (always) => { const [t, w] = advice(), cup = K.cupWeek(S.week); return `${always || w || cup ? `<p class="tip${w ? ' warn' : ''}">${t}</p>` : ''}${cup ? '<button class="btn" data-tab="cups">Go to the arena</button>' : ''}`; };
const restAct = () => act('rest', 'Rest', '<span>Clears a lot of fatigue, and some stress</span>');
// The pages in NEEDS_BEAST are only drawn when there is one. The others must look for themselves.
const PAGES = {
    home() {
        const b = S.beast, keep = `${door('stores', 'Stores', '<span>Food, and the items you own</span>')}${door('buildings', 'Buildings', K.offers(S).length ? '<span class="up">The builder is here</span>' : '<span>What you have built, and the builder</span>', b ? 'wide' : '')}`;
        if (!b)
            return `<p class="tip">The pasture is empty, and no weeks go by until somebody moves in.</p><button class="btn" data-tab="hatchery">Go to the hatchery</button><div class="acts">${keep}</div>`;
        const rare = K.rareChance(S);
        return `${tip(true)}<h3>This week</h3>
    <div class="acts">${door('drills', 'Drills', '<span>Build up its stats</span>')}${door('school', 'Fight school', '<span>Teach it how to fight</span>')}${restAct()}${act('explore', 'Explore', `<span>${rare >= 1 ? 'It has caught the scent of something special' : rare >= .4 ? 'It feels due a rare find' : rare ? 'A little tiring. It might find something rare' : 'A little tiring. Money and supplies'}</span>`)}${K.readyFor(b).length ? door('trainer', 'Visit the trainer', ready(b), 'wide') : ''}</div>
    <h3>Any time</h3><div class="acts">${door('beast', 'Beast', '<span>Stats, moves and loadouts</span>')}${keep}</div>`;
    },
    drills(b) {
        const sl = K.slackChance(b), needs = K.missing(S.ranch, b), dr = (h) => K.DRILLS.filter(d => !!d.heavy === h).map(d => act('drill:' + d.id, d.name, `<span>${gains(K.drillPreview(b, d))}</span>`, !!needs)).join('');
        return `${tip()}
    ${needs ? noDrills(b, needs) : ''}
    <div><h3>Light drills</h3><p class="fine">A little tiring.${sl >= .25 ? ' It is in no mood to work.' : sl ? ' It might slack off.' : ''}</p></div><div class="acts">${dr(false)}</div>
    <div><h3>Heavy drills</h3><p class="fine">Tiring and stressful. Bigger gains, but one stat slips.</p></div><div class="acts">${dr(true)}</div>
    <div><h3>Need a break?</h3></div><div class="acts">${restAct()}</div>`;
    },
    school(b) {
        const arch = S.archive.map((a, i) => `<option value="${i}" ${+partner === i ? 'selected' : ''}>${esc(a.name)}, retired at rank ${rankOf(a)}</option>`).join('');
        return `${tip()}<p>${K.CONTROL[Math.min(5, b.rank)] === 'full' ? 'You still drive in cups, but not from rank C.' : K.CONTROL_TEXT[K.CONTROL[b.rank]]} This chart is what ${esc(b.name)} would do on its own. Higher composure makes it stick to the plan.</p>${mindChart(b, fresh)}
    <div><h3>Spar</h3><p class="fine">Takes a week. It comes out steadier, and a little sharper all round.</p></div>
    <label class="fine">Sparring partner<select id="partner"><option value="random">Someone at your rank</option><option value="cup" ${partner === 'cup' ? 'selected' : ''}>A stand-in for your next cup rival</option>${arch}</select></label>
    <div class="acts">${act('spar:drive', 'You drive', '<span>It copies the choices you make</span>')}${act('spar:watch', 'It drives', '<span>Watch, then praise or correct it</span>')}</div>
    <div><h3>Lessons</h3><p class="fine">Quick to teach, light on fatigue. They shift a whole habit at once.</p></div><div class="acts">${K.LESSONS.map(l => act('lesson:' + l.id, l.name, `<span>${l.text}</span>`)).join('')}</div>`;
    },
    cups() {
        const b = S.beast;
        if (!b)
            return '<p class="tip">You need a creature to enter a cup. Cups wait until somebody has moved in.</p><button class="btn" data-tab="hatchery">Go to the hatchery</button>';
        const w = nextCup(), c = cupFor(w), here = w === S.week, max = Math.max(...K.STATS.map(k => Math.max(b.stats[k], ...c.foes.map(f => f.stats[k]))));
        return `<h2>${c.exam ? 'Rank ' + rankOf(b) + ' exam' : 'Rank ' + rankOf(b) + ' open cup'}</h2>${c.exam ? '' : `<p><b>${K.CUPS[c.format].name}.</b> ${K.CUPS[c.format].text}</p>`}<p>${c.exam ? (b.rank === 5 ? 'Win all three bouts to become root champion.' : `Win all three bouts to reach rank ${K.RANKS[b.rank + 1]}.`) : `Second place, or any two wins, earns ${money(Math.round(K.PRIZE[b.rank] * K.RUNNER_UP))}.`} First prize ${money(K.PRIZE[b.rank])}. ${K.CONTROL_TEXT[K.CONTROL[b.rank]]}</p>
    ${here ? '<button class="btn" data-do="cup">Enter now</button>' : `<p class="tip">Starts in ${w - S.week} week${w - S.week === 1 ? '' : 's'}. A cup is tiring, so arrive rested.</p>`}
    <h3>Who is entering</h3>${c.foes.map(f => { const s = K.STYLES[f.style], best = K.STATS.slice().sort((x, y) => f.stats[y] - f.stats[x]); return `<div class="foe"><img alt="" src="${Stage.portrait(f)}"><div><b>${f.name}</b> (${K.kindName(f)}), kept by ${f.keeper}<p><b>${s[0]}.</b> ${s[1]} ${s[2]}</p><p class="fine">Strong ${K.STAT_INFO[best[0]][0]} (${f.stats[best[0]]}), weak ${K.STAT_INFO[best[5]][0]} (${f.stats[best[5]]})</p></div></div>`; }).join('')}
    <div><h3>${esc(b.name)} against the field</h3><p class="fine">The red mark is the entrants' average.</p></div>${statRows(b, max, k => c.foes.reduce((s, f) => s + f.stats[k], 0) / c.foes.length)}`;
    },
    beast(b) {
        const F = K.FAMILIES[b.fam], X = K.STRAINS[b.strain], N = K.NATURES[b.nature], using = K.loadoutsOf(b), here = b.chosen || 0, sub = K.subOf(b), pure = K.isPure(b);
        const move = (t) => {
            const on = using[here].includes(t.i), where = using.flatMap((l, k) => l.includes(t.i) ? [k + 1] : []);
            return act('equip:' + t.i, t.name, moveIs(b, t) + `<span class="${on ? 'up' : ''}">${where.length === using.length ? 'In both loadouts' : `${where.length ? `In loadout ${where[0]}` : 'Known'}${on ? '' : `. Tap to put it in loadout ${here + 1}`}`}</span>`, false, '', `aria-pressed="${on}"`);
        };
        return `<div><h3>${K.kindName(b)}</h3><p>Type ${F.name}: ${F.blurb.toLowerCase().replace(/\.$/, '').split('. ')[0]}. ${pure ? 'No subtype, so it starts calmer and grows true to type.' : `Subtype ${K.subName(sub)}: ${K.THEMES[sub] ? K.THEMES[sub].blurb.toLowerCase().replace(/\.$/, '') : K.FAMILIES[sub].blurb.toLowerCase().split('. ')[0].replace(/\.$/, '')}.`}</p></div><p class="fine">${b.parents ? 'Merged from' : 'Found in'} ${esc(b.file)}. ${X.name} strain. Generation ${b.gen}. ${N[0]}: ${N[1]}. ${count(b.wins, 'win')}, ${b.losses} lost, ${b.draws ? `${b.draws} drawn, ` : ''}${count(b.cups, 'cup')}.</p><div><h3>Stats</h3><p class="fine">The letter is how fast it grows, from A down to E. Most of that comes from its type, and the rest from its subtype.</p></div>${statRows(b, Math.max(260, ...Object.values(b.stats)), null, true)}
    <div><h3>Loadouts</h3><p class="fine">Each one has room for a quick and a big move at every distance. A move with more than one box filled can go in each of those distances. Pick one to change it and to start bouts with it. Both go into the arena, and it can switch between them there.</p></div>${loadouts(b)}<p class="fine">Tap a move to compare it with the others that fit there.</p>${MOVE_KEY}${loadoutEditor(b)}
    <div><h3>Techniques</h3><p class="fine">The moves it knows. It learns new ones from the trainer, and some grow out of a move it has used a lot.</p></div>
    <div class="acts">${b.techs.map(i => move(K.techOf(b, i))).join('')}${door('trainer', 'Visit the trainer', ready(b))}</div>
    <div class="row"><button class="btn" data-do="share">Save as a creature file</button><button class="btn alt" data-do="retire">Move to the archive</button></div><p class="fine">Send the file to a friend, or enter it in a <a href="../kilobeast-tournament/" target="_blank" rel="noopener">tournament</a>. ${esc(b.name)} stays here too.</p>`;
    },
    stores() {
        const b = S.beast, mine = K.ITEM_KEYS.filter(k => S.items[k]), extras = K.EXTRA_KEYS.filter(k => K.extrasOf(S, k)); // only what there is. The shop shows the rest
        return `<div><h3>Monthly food</h3><p class="fine">Served in the first week of every month.</p></div><div class="acts">${Object.entries(K.FOODS).map(([k, f]) => act('food:' + k, f.name, `<span>${f.text} ${money(f.cost)}</span>`, false, '', `aria-pressed="${S.food === k}"`)).join('')}</div>
    <div><h3>Items</h3><p class="fine">${b ? 'You can use one a week.' : 'They keep until you have a creature to use them on.'}${S.itemUsed ? ' Already used this week.' : ''}</p></div>${mine.length ? mine.map(k => { const it = K.ITEMS[k]; return `<div class="ware"><div><b>${it.name}</b><p class="fine">${it.text}. You have ${S.items[k]}.</p></div><button class="btn" data-do="use:${k}" aria-label="Use ${it.name.toLowerCase()}" ${!b || S.itemUsed || (it.max && (b.tapes || 0) >= it.max) ? 'disabled' : ''}>Use</button></div>`; }).join('') : '<p>None left. The shop has more.</p>'}
    <button class="btn alt" data-tab="shop">Visit the shop</button>
    ${extras.length ? `<div><h3>For merging</h3><p class="fine">Add one when you merge two archived beasts.</p></div>${extras.map(k => { const x = K.EXTRAS[k]; return `<div class="ware extra"><div><b>${x.name}</b><p class="fine">${x.text}.</p></div><span class="fine">You have ${K.extrasOf(S, k)}</span></div>`; }).join('')}` : ''}`;
    },
    buildings: () => ranchPage(S),
    town() {
        const b = S.beast, n = S.archive.length;
        return `<div class="acts">${door('shop', 'Shop', shopSign(S))}${door('trainer', 'Trainer', b ? ready(b) : '<span>Teaches new moves</span>')}${door('hatchery', 'Hatchery', b ? '<span>Where creatures come out of files</span>' : '<span class="up">Find out who lives in a file</span>')}${door('archive', 'Archive', `<span>${n ? `${count(n, 'creature')} living here` : 'Where retired creatures live'}</span>`)}</div><p class="fine">Looking around takes no time.</p>`;
    },
    shop: () => shopPage(S),
    trainer() {
        const b = S.beast, face = (says) => `<div class="foe" style="border:0;padding:0"><img alt="" src="${Stage.portrait(TRAINER)}"><div>${says}</div></div>`;
        if (!b)
            return `${face('<p>“Nobody with you today? Come back when there is somebody to teach.”</p>')}<button class="btn" data-tab="hatchery">Go to the hatchery</button>`;
        const n = esc(b.name), can = K.readyFor(b), cost = K.studyCost(S.ranch), poor = S.cash < cost;
        if (!can.length) {
            const [title, text] = trainerSays(b);
            return `${face(`<h3>${title}</h3><p>The trainer watches ${n} for a while.</p>`)}${text}`;
        }
        return `${face(`<h3>${n} is ready to learn</h3><p>“${can.length > 1 ? 'I could show it one of these.' : 'There is something I could show it.'}”</p>`)}<p>It takes ${K.STUDY_WEEKS} weeks and costs ${money(cost)}. ${poor ? `You only have ${money(S.cash)}.` : `You have ${money(S.cash)}.`}${K.cupWeek(S.week) || K.cupWeek(S.week + 1) ? ` ${n} would miss ${K.cupWeek(S.week) ? "this week's cup" : 'the cup next week'}.` : ''}</p>${MOVE_KEY}<div class="acts list">${can.map(t => { const from = K.before(b, t.i); return act(`study:${t.i}`, t.name, `${moveIs(b, t)}${from === null ? '' : `<span>Grows out of ${K.techOf(b, from).name}</span>`}`, poor); }).join('')}</div>`;
    },
    hatchery() {
        const b = S.beast, few = S.archive.length < 2;
        return `${b ? `<p class="tip">${esc(b.name)} has the pasture for now. Somebody new can move in once it retires to the archive.</p>` : '<p>Something is living in your files. Open one and find out what.</p>'}
    <button class="btn" data-do="pick" ${b ? 'disabled' : ''}>Open a file</button>
    <div class="acts">${act('note', 'Write a note', '<span>Something will live in it</span>', !!b)}${act('stray', 'Find me a stray', '<span>Somebody without a file to go to</span>', !!b)}${act('mergeUi', 'Merge two from the archive', `<span>${few ? 'You need two in the archive first' : 'The new one takes after both'}</span>`, !!b || few, 'wide')}</div>
    <p class="fine">Files are read on this device and never uploaded.</p>`;
    },
    archive() {
        const l = S.archive;
        return `<p>Retired creatures live here. They can spar with later ones, and two can be merged into a new one that keeps some of their stats and instincts.</p>${l.length ? l.map(a => `<div class="kept"><img alt="" src="${Stage.portrait(a)}"><div><b>${esc(a.name)}</b><p class="fine">${K.kindName(a)}, rank ${rankOf(a)}, generation ${a.gen}${a.guest ? `. Visiting${a.keeper ? ' from ' + esc(a.keeper) : ''}` : ''}</p></div><button class="btn alt" data-do="${a.guest ? 'sendHome' : 'share'}:${esc(a.id)}" aria-label="${a.guest ? 'Send home' : 'Save the file of'} ${esc(a.name)}">${a.guest ? 'Send home' : 'Save file'}</button></div>`).join('') : '<p class="tip">Nobody has moved in yet.</p>'}${l.length > 1 ? `<p class="fine">${S.beast ? `Once ${esc(S.beast.name)} retires, you can merge two at the hatchery.` : 'You can merge two at the hatchery.'}</p>` : ''}
    <div class="row"><button class="btn alt" data-do="bring">Bring in a creature file</button></div>`;
    },
};
// It can be read while the pasture is empty, so that a keeper can make room before opening the next file.
// It shows what has been built. What could be built next is for the builder to say when they call, and the wiki has the full list.
function ranchPage(s) {
    const level = (k, n) => K.BUILDINGS[k].levels.length > 1 && n ? ` <span class="fine">Level ${n}</span>` : '', built = K.BUILDING_KEYS.filter(k => K.levelOf(s.ranch, k)), offers = K.offers(s);
    const plot = (k) => { const B = K.BUILDINGS[k], n = K.levelOf(s.ranch, k); return `<div class="plot" data-built="${k}"><div><b>${B.name}</b>${level(k, n)}<p class="fine">${B.does(n)}.</p></div></div>`; };
    const offer = (k) => {
        const B = K.BUILDINGS[k], n = K.levelOf(s.ranch, k), cost = money(K.nextLevel(s, k).cost);
        return `<div class="plot"><div><b>${B.name}</b>${level(k, n && n + 1)}<p class="fine">${n ? '' : `${B.text} `}${B.does(n + 1)}.</p></div><button class="btn" data-do="build:${k}" ${K.canBuild(s, k) ? '' : 'disabled'} aria-label="${n ? 'Improve' : 'Build'} the ${B.name.toLowerCase()} for ${cost}">${cost}</button></div>`;
    };
    return `<p class="tip" id="builder">${builderSays(s)}</p>${offers.length ? `<div><h3>The builder's offers</h3><p class="fine">Building does not take a week. You have ${money(s.cash)}.</p></div>${offers.map(offer).join('')}` : ''}
    <div><h3>What you have built</h3><p class="fine">${built.length ? 'It all stays when a creature retires, and helps every one that comes after it.' : 'Nothing yet, apart from the barn. The builder brings ideas when they call, so have some money put by.'}${offers.length ? '' : ` You have ${money(s.cash)}.`} The best rank you have reached is ${K.RANKS[s.best]}. Your barn has room for ${K.SIZES[K.roomIn(s.ranch)].toLowerCase()} creatures and anything smaller.</p></div>${built.map(plot).join('')}`;
}
// The face of a type, or only its shadow while it is locked. No page lists the types: opening files is how to find them.
const sample = (fam) => ({ ...K.newBeast({ fam, strain: 'crisp', seed: 7 }), id: 'sample-' + fam });
const face = (k, open) => { const img = `<img alt="" src="${Stage.portrait(sample(k))}">`; return open ? img : `<span class="shadow">${img}</span>`; };
const progress = (s, k) => { const g = K.goalFor(k); const done = g.have(s) / g.need; return `${g.text}${g.need === 1 || !done ? '' : done < .35 ? ' You have made a start.' : done < .7 ? ' You are about halfway.' : ' You are nearly there.'}`; };
// The first time the builder can be asked in a month, say so. Asking again would only nag.
async function meetBuilder() {
    const s = S, k = `builder${Math.floor((s.week - 1) / 4)}`;
    if (!K.visiting(s.week) || s.seen.builder === k)
        return;
    const can = K.offers(s);
    if (K.builder(s) !== 'open') {
        if (K.builder(s) === 'passing') {
            s.seen.builder = k;
            save();
            toast('The builder drove past. They only stop at ranches with a recent win.');
        }
        return;
    }
    if (!can.length)
        return;
    s.seen.builder = k;
    save();
    const pay = can.filter(x => K.canBuild(s, x)).length;
    const v = await ask(`<h2>The builder is here</h2><p>They have heard about your win. They will take one job, any time before the end of ${K.MONTHS[K.monthOf(s.week)]}, and then not come back until ${K.nextVisit(s.week).month}.</p><p>${pay ? `You have ${money(s.cash)}, enough for ${pay} of their ${count(can.length, 'offer')}.` : `You have ${money(s.cash)}, which is not enough for any of their ${count(can.length, 'offer')} yet.`}</p><div class="row"><button class="btn" data-ok="1">See the offers</button><button class="btn alt" data-ok="">Not now</button></div>`);
    if (!v)
        return;
    tab = 'buildings';
    draw();
}
// Says so when something new has been earned. Safe to call at any quiet moment.
async function announce() {
    if (!S)
        return;
    await meetBuilder();
    const news = K.openEarned(S);
    if (!news.length)
        return;
    save();
    draw();
    sfx.win();
    await tell(news.length > 1 ? 'New types unlocked' : `${K.FAMILIES[news[0]].name} unlocked`, news.map(k => `<div class="foe" style="border:0;padding:0">${face(k, true)}<div><b>${K.FAMILIES[k].name}</b><p>${K.FAMILIES[k].blurb}</p><p class="fine">Lives in ${K.FAMILIES[k].from}.</p></div></div>`).join('') + `<p>${S.beast ? 'When your pasture is next free, open' : 'Open'} one of those files, and it will come out.</p>`);
}
const statRows = (b, max, avg, letters) => `<div style="display:grid;gap:6px">${K.STATS.map(k => `<div class="stat" title="${K.STAT_INFO[k][1]}"><span>${K.STAT_INFO[k][0]}${letters ? ` <b class="gr">${K.gradeLetter(b, k)}</b>` : ''}</span><i><b style="width:${b.stats[k] / max * 100}%"></b>${avg ? `<u style="left:${avg(k) / max * 100}%"></u>` : ''}</i><em>${b.stats[k]}</em></div>`).join('')}</div>`;
/* ---------- the shop ---------- */
// Visiting takes no time, so a visit can come before any week. The sign outside says what is worth a look.
const goods = (o) => 'item' in o ? K.ITEMS[o.item] : K.EXTRAS[o.extra], owned = (s, o) => 'item' in o ? s.items[o.item] || 0 : K.extrasOf(s, o.extra);
const shopSign = (s) => `<span>${K.specialLeft(s) ? `This month's special: ${goods(K.special(s)).name.toLowerCase()}` : `${K.seasonOf(s.week)} stock is in`}</span>`;
const TRAINER = K.newBeast({ fam: 'subwoof', sub: 'subwoof', strain: 'crisp', seed: 4 }), KEEPER = K.newBeast({ fam: 'pixmoth', sub: 'dogear', strain: 'crisp', seed: 12 });
function shopPage(s) {
    const o = K.special(s), left = K.specialLeft(s), month = K.MONTHS[K.monthOf(s.week)], news = K.rumour(s), x = news && K.EXTRAS[news];
    const ware = (o, k, off = false) => { const it = goods(o), n = owned(s, o); return `<div class="ware"><div><b>${it.name}</b><p class="fine">${it.text}.${'extra' in o ? ' For a merge.' : ''}${n ? ` You have ${n}.` : ''}</p></div>${off ? '<span class="fine">Sold</span>' : `<button class="btn" data-do="buy:${k}" ${s.cash < o.cost ? 'disabled' : ''} aria-label="Buy ${it.name.toLowerCase()} for ${money(o.cost)}${o.was ? `, down from ${money(o.was)}` : ''}">${o.was ? `<s>${o.was}</s> ` : ''}${money(o.cost)}</button>`}</div>`; };
    const shelf = (l) => l.map(k => ware({ item: k, cost: K.ITEMS[k].cost }, k)).join('');
    return `<div class="awning"></div><div class="foe" style="border:0;padding:0"><img alt="" src="${Stage.portrait(KEEPER)}"><div><p>“Come in, come in. Mind the cables.”</p><p>You have <b>${money(s.cash)}</b>.</p></div></div>
    <div class="special"><h3>${month} special</h3>${ware(o, 'special', !left)}<p class="fine">${left ? `Only one, and only until the end of ${month}.` : 'There will be another next month.'}</p></div>
    <div><h3>For ${K.seasonOf(s.week).toLowerCase()}</h3><p class="fine">Gone when the season is over.</p></div>${shelf(K.inShop(s.week))}
    <h3>Always here</h3>${shelf(K.EVERYDAY)}
    ${x ? `<p class="tip"><b>Shop talk.</b> “${K.an(x.name.toLowerCase()).replace(/^a/, 'A')}? I can't get those. ${x.text}, they say. ${K.hintToGet(x)}.”</p>` : ''}`;
}
/* ---------- the week loop ---------- */
// `report` shows what the week did. It waits until the week has been saved, so that closing the game on it cannot give a free week.
async function nextWeek(n = 1, report) {
    S.week += n;
    S.itemUsed = false;
    const b = S.beast;
    let fed = '';
    K.calm(b, S.ranch, n);
    if (b.left > 0 && ((S.week - 1) % 4 === 0 || (n > 1 && (S.week - 2) % 4 === 0))) {
        let f = S.food;
        if (S.cash < K.FOODS[f].cost)
            f = 'scraps';
        S.cash = Math.max(0, S.cash - K.FOODS[f].cost);
        const like = K.feed(b, f);
        if (like)
            S.seen['likes' + b.id] = f;
        fed = `${b.name} had ${K.FOODS[f].name.toLowerCase()}${like ? ' and loved it' : ''}.`;
    }
    save();
    if (report) {
        draw();
        await report();
    }
    if (b.left <= 0)
        return endLife();
    if (fed) {
        draw();
        await show('eat', 1.5);
        toast(fed);
    }
    curtain();
    draw();
    await announce();
}
// Why there is nothing to learn yet, in the trainer's words: a title and what to do about it.
function trainerSays(b) {
    const n = esc(b.name), { practise: t, train } = K.nextStep(b), idle = t && !K.loadoutsOf(b).some(l => l.includes(t.i));
    if (!t && !train)
        return ['Nothing left to teach', `<p>“${n} knows everything I do. Now it is up to the two of you.”</p>`];
    return ['Nothing new just yet', `${t ? `<p>“${t.name} is coming along, but it still has to think about it. Once it stops thinking, something will grow out of it.”</p><p class="fine">${idle ? `${t.name} is not in a loadout, so it never gets used. Put it in one, then` : `Use ${t.name} more in cups and spars, then`} come back.</p>` : ''}${train ? `<p>“${t ? 'And with' : 'With'} more ${K.STAT_INFO[train][0]}, there is something ${t ? 'else ' : ''}I could show it.”</p>` : ''}`];
}
const wearNote = (x) => x ? ` It is overworked, and that ${x > 1 ? 'cut its life short' : 'shortened its life'}.` : '';
// Acts something out over the whole screen, with a way to skip it. Everything else stays off the screen until curtain(),
// so that a week plays from start to finish without the panel coming and going.
async function show(kind, secs, name = '', move) {
    Stage.low = Stage.close = false;
    body.classList.remove('closing');
    body.classList.add('acting');
    if (name) {
        $('doing').innerHTML = `<b>${name}</b><button class="btn alt" data-do="skip">Skip</button>`;
        $('doing').hidden = false;
    }
    await Stage.perform(kind, secs, move);
    $('doing').hidden = true;
}
const curtain = () => { Stage.low = Stage.close = false; if (body.classList.replace('acting', 'closing'))
    setTimeout(() => body.classList.remove('closing'), 300); };
// Acts out the week, then settles it. fn returns a line to show in passing, or a report to stop and read.
async function week(name, kind, secs, fn) {
    if (busy)
        return;
    busy = true;
    body.classList.add('busy');
    await show(kind, secs, name);
    const m = fn();
    draw();
    if (typeof m === 'string')
        toast(m);
    await nextWeek(1, typeof m === 'string' ? undefined : () => { Stage.low = Stage.close = true; return results(...m); });
    busy = false;
    body.classList.remove('busy');
}
const DO = {
    skip() { Stage.skip(); },
    drill(id) {
        if (K.missing(S.ranch, S.beast))
            return;
        const d = K.DRILLS.find(x => x.id === id);
        return week(d.name, id, 3, () => {
            const b = S.beast, was = { ...b.stats }, r = K.doDrill(b, id, Math.random, K.loadsAt(S.ranch));
            Stage.react(r.res === 'great' ? 'cheer' : r.res === 'slack' ? 'no' : 'idle', 1.6);
            r.res === 'great' ? sfx.good() : r.res === 'slack' ? sfx.bad() : sfx.tap();
            return [d.name, `${r.res === 'great' ? 'A brilliant session!' : r.res === 'slack' ? 'It slacked off.' : 'A solid session.'}${wearNote(r.extra)}`, changes(b, was, Object.keys(d.gain))];
        });
    },
    rest() { return week('Rest', 'rest', 1.8, () => 'Slept all week.' + wearNote(K.doRest(S.beast, K.loadsAt(S.ranch)).extra)); },
    async explore() {
        if (busy)
            return;
        busy = true;
        body.classList.add('busy');
        await show('explore', 2.8, 'Explore');
        const extra = K.doExplore(S.beast, K.loadsAt(S.ranch)).extra, r = K.explore(S);
        save();
        draw();
        sfx.good();
        Stage.react('cheer', 1.4);
        if ('extra' in r) {
            const x = K.EXTRAS[r.extra];
            await tell(`${esc(S.beast.name)} found ${K.an(x.name.toLowerCase())}`, `<p>${x.text}. Add it the next time you merge two archived beasts. Until then it is in your stores.</p>${extra ? `<p>${wearNote(extra)}</p>` : ''}`);
        }
        else
            toast(('item' in r ? `Found: ${K.ITEMS[r.item].name.toLowerCase()}. It is in your stores.` : `Found ${money(r.cash)} down the back of a folder.`) + wearNote(extra));
        await nextWeek();
        busy = false;
        body.classList.remove('busy');
    },
    lesson(id) { const name = K.LESSONS.find(l => l.id === id).name; return week(name, 'lesson', 2.1, () => { const b = S.beast, was = { ...b.stats }, a = favourites(b), r = K.doLesson(b, id, K.loadsAt(S.ranch)); fresh = changed(a, favourites(b)); sfx.good(); return [name, `Lesson learned.${wearNote(r.extra)}`, changes(b, was)]; }); },
    async study(i) { if (busy || !K.canStudy(S.beast, +i) || S.cash < K.studyCost(S.ranch))
        return; busy = true; body.classList.add('busy'); const t = K.techOf(S.beast, +i); S.cash -= K.studyCost(S.ranch); await show('study', 5.4, t.name, t); tab = 'home'; draw(); const r = K.doStudy(S.beast, +i); Stage.react('cheer', 1.4); sfx.good(); toast(`Learned ${t.name}. ${r.set ? 'It is in both loadouts.' : 'Put it in a loadout on its Beast page to use it.'}` + wearNote(r.extra)); await nextWeek(K.STUDY_WEEKS); busy = false; body.classList.remove('busy'); },
    build(k) {
        const s = S_();
        if (busy || !s || !K.build(s, k))
            return;
        S = s;
        save();
        sfx.good();
        toast(`${K.BUILDINGS[k].name}: ${K.BUILDINGS[k].does(K.levelOf(s.ranch, k)).replace(/^[A-Z](?=[a-z ])/, c => c.toLowerCase())}.`);
        draw();
        Stage.showBuilding(k);
    },
    equip(i) {
        const b = S.beast, k = b.chosen || 0, t = K.techOf(b, +i), now = K.loadoutsOf(b)[k], open = K.spotsOf(t).filter(s => now[s] === null);
        if (now.includes(t.i))
            return;
        for (const s of open.length ? open : [K.spotOf(t)])
            K.setMove(b, k, s, t.i);
        save();
        draw();
    },
    async spot(v) {
        const b = S.beast, k = b.chosen || 0, s = +v, now = K.loadoutsOf(b)[k][s], pick = (ok, on, inside) => `<button class="act" data-ok="${ok}" aria-pressed="${on}">${inside}</button>`;
        const to = await ask(`<h2>${s % 2 ? 'Big' : 'Quick'} move, ${K.BANDS[s >> 1].toLowerCase()} range ${range(s >> 1)}</h2>${MOVE_KEY}<div class="acts list">${K.movesFor(b, s).map(i => { const t = K.techOf(b, i); return pick(`${i}`, i === now, `<b>${t.name}</b>${moveIs(b, t, s >> 1)}`); }).join('')}${pick('empty', now === null, '<b>Leave it empty</b><span>It will not try this hit from here</span>')}</div><div class="row"><button class="btn alt" data-ok="">Go back</button></div>`);
        if (to) {
            if (!K.setMove(b, k, s, to === 'empty' ? null : +to))
                toast('A loadout needs at least one move.');
            save();
            draw();
        }
        $('spot' + s).focus();
    },
    loadout(v) {
        const [i, id] = v.split('.'), b = [S.beast, ...S.archive].find(x => x?.id === id);
        if (!b)
            return;
        b.chosen = +i;
        if (!busy) {
            save();
            if (body.dataset.view === 'play')
                draw();
        }
        for (const e of document.querySelectorAll('[data-loadouts]'))
            if (e.dataset.loadouts === id) {
                const at = e.parentElement, had = e.contains(document.activeElement);
                e.outerHTML = loadouts(b);
                if (had)
                    at.querySelector(`[data-do="loadout:${v}"]`).focus();
            }
    },
    food(k) { S.food = k; save(); draw(); },
    buy(k) {
        if (busy || !K.buy(S, k))
            return;
        sfx.good();
        save();
        draw(); // the shelves are drawn again, so find the way back to the same button
        ($('page').querySelector(`[data-do="buy:${k}"]:not(:disabled)`) || $('crumb').querySelector('button')).focus({ preventScroll: true });
    },
    use(k) { const b = S.beast, it = K.ITEMS[k]; if (!b || !S.items[k] || S.itemUsed || busy)
        return; if (it.max) {
        if ((b.tapes || 0) >= it.max)
            return;
        b.tapes = (b.tapes || 0) + 1;
    } S.items[k]--; S.itemUsed = true; it.use(b); Stage.react('cheer', 1.2); sfx.good(); toast(it.text + '.'); save(); draw(); },
    mute() { muted = !muted; try {
        localStorage.setItem('kilobeast-mute', muted ? '1' : '');
    }
    catch { } $('mute').textContent = muted ? 'Sound off' : 'Sound on'; }, help,
    async retire() { if (busy)
        return; const v = await ask(`<h2>Move ${esc(S.beast.name)} to the archive?</h2><p>It stops training and competing for good. It can still spar, and you can merge it with another archived beast.</p><div class="row"><button class="btn" data-ok="1">Archive it</button><button class="btn alt" data-ok="">Keep raising it</button></div>`); if (v)
        endLife(true); },
    cup: runCup, spar: runSpar, pick() { bringOnly = false; $('filePick').value = ''; $('filePick').click(); }, bring() { bringOnly = true; $('filePick').value = ''; $('filePick').click(); }, share, sendHome, stray, note, cont() { S = readLocal(); tab = S?.beast ? 'home' : 'hatchery'; enter(); }, mergeUi,
    async fresh() { const v = await ask('<h2>Start over?</h2><p>Your archive, your buildings, your items and the types and subtypes you unlocked will all be gone.</p><div class="row"><button class="btn" data-ok="1">Start over</button><button class="btn alt" data-ok="">Go back</button></div>'); if (v) {
        S = null;
        try {
            localStorage.removeItem(KEY);
        }
        catch { }
        drawTitle();
    } },
};
function help() { return tell('How to play', `<p><b>Get about.</b> Your creature lives on the <b>Ranch</b>, where you spend its weeks. The <b>Town</b> has the shop, the trainer, the hatchery and the archive. Cups are held in the <b>Arena</b>.</p><p><b>Raise.</b> Each week you pick one thing: a drill, rest, exploring or fight school. A visit to the trainer takes two. After training you see what each stat gained or lost, and where it stands now. Fatigue and stress shorten its life, so rest before the bars turn red.</p><p><b>Teach.</b> In fight school you shape its instincts. Drive a spar and it copies you. Watch a spar and it takes praise and correction. Lessons shift a whole habit.</p><p><b>Learn.</b> The trainer teaches new moves. You will hear when your beast seems ready for one, and if it is not, the trainer can say what to work on. Some moves grow out of another, once it has used that one enough in cups and spars. A few carry it closer or farther away, often to where the next one works.</p><p><b>Equip.</b> A beast has two loadouts, on its Beast page. Each can hold a quick and a big move for every distance, and you choose which one it starts a bout with. When you are driving, switch with the button or the up arrow. On its own, a beast switches by itself.</p><p><b>Distance.</b> Four boxes show a move's range, and some moves have more than one. They go from far ${range(3)} on the left to touching ${range(0)} on the right. In a bout, the boxes under the clock show how far apart you are now. A hit only works when they match. On a move, the burst ${POWER} is its power, the target ${AIM} is the chance to hit and the bolt ${CHARGE} is the charge it costs. The blade ${CRITICAL} is how often a hit is critical, which does a lot more damage. Some moves also have a falling bolt ${SAP}: they sap that much charge from the foe. The hit buttons in a bout count both creatures' stats in the chance.</p><p><b>Compete.</b> A cup runs every fourth week, and every eighth week is an exam for the next rank. Open cups take turns: round robin, knockout, groups and a final, then Swiss. You drive at ranks E and D, get three calls at C, and nothing at B, A and S.</p><p><b>Pass it on.</b> Retired beasts live in the archive in town, and two can be merged at the hatchery. The new one inherits stats, a few techniques and instincts, and you choose its subtype. You can add an item too, and some items open new types and subtypes.</p><p><b>Explore.</b> A week of exploring brings back money, supplies or something rare for a merge. Other rare items are prizes in open cups.</p><p><b>Shop.</b> A visit takes no time, and what you buy goes to your stores. Look in every month: there is one special, and some things are only there for a season.</p><p><b>Grow.</b> The builder calls in ${K.VISITS.map(m => K.MONTHS[m]).join(' and ')}, if you have won a cup or an exam lately, and takes one job each time. Save your winnings for it. Buildings stay for every creature you raise. Large creatures need a bigger barn, and a few types need their own facility before they can do drills. Some types will not come out of their files at first. Open one and it will tell you what it wants.</p><p><b>Share.</b> Save a beast as a creature file from its Beast page. Friends can bring it into their archive, and anyone can host a tournament for creature files.</p><p><b>Type and subtype.</b> A beast's type comes from the kind of file. Its subtype is another creature or a theme. Together they set its starting stats, how fast each stat grows and which moves it can learn.</p><p>The game only hints at how much things do. The <a href="wiki/" target="_blank" rel="noopener">wiki</a> has every type, move and number in full.</p><p class="fine">In a bout: left and right arrows move, down covers, up switches loadout, Z is a quick hit, X is a big hit.</p>`, 'Got it'); }
/* ---------- bouts ---------- */
let bout = null, speed = 1, acc = 0, fightEnd = null, lastCtl = '';
// The choices being held down, by finger or key, oldest first. A quick tap on a hit is remembered for a moment too.
const held = new Map();
let tapped = null;
function floatText(i, t, cls) { const [x, y] = Stage.screenOf(i), b = document.createElement('b'); b.textContent = t; b.className = cls || ''; b.style.left = x + (Math.random() - .5) * 30 + 'px'; b.style.top = y + 'px'; $('floaters').append(b); setTimeout(() => b.remove(), 1000); }
function fight(foe, control, rank) {
    return new Promise(res => { bout = new K.Bout(S.beast, foe, { control }); speed = 1; acc = -1.2; held.clear(); tapped = null; lastCtl = ''; fightEnd = res; body.dataset.view = 'fight'; $('fight').hidden = false; $('feed').textContent = control === 'full' ? '' : K.CONTROL_TEXT[control]; Stage.startBout(bout, foe, rank); Stage.tick(0); Stage.snapCam(); drawControls(); drawBars(); sfx.cry(foe); });
}
function drawBars() {
    const [a, b] = bout.f, bar = (f, r) => `<div class="bar ${r}"><div><span>${esc(f.m.name)}</span><span>${f.hp}</span></div><i><b style="width:${f.hp / f.max * 100}%"></b></i><i class="c"><b style="width:${f.charge}%"></b></i></div>`;
    $('bars').innerHTML = bar(a, '') + `<div class="t">${Math.max(0, Math.ceil(K.BOUT - bout.t))}</div>` + bar(b, 'r') + distance(bout.gap);
}
// On a button for hits: the distances where it has one, and where it is standing.
const reach = (f, s) => range(f.slots.flatMap((sl, i) => sl[s] ? [i] : []), bout.band);
const speeds = () => `<div class="under">${bout.control === 'full' ? '<span class="keys">Arrows move, down covers, up switches, Z quick, X big</span>' : ''}${(bout.control === 'full' ? [1] : [1, 2, 4]).map(s => bout.control === 'full' ? '' : `<button data-sp="${s}" aria-pressed="${speed === s}">${s}x</button>`).join('')}${bout.control === 'full' ? '' : '<button data-sp="0">Skip to the result</button>'}</div>`;
function drawControls() {
    if (!bout)
        return;
    const f = bout.f[0], band = bout.band, [q, b] = f.slots[band], m = bout.mask(f), wall = bout.cornered(f) ? '<small>Wall behind</small>' : '';
    let html;
    if (bout.control === 'full') {
        const at = (t, a, n) => `<button data-hold="${a}" style="background:var(--${K.ACTIONS[a]})" ${t && f.charge >= t.cost ? '' : 'disabled'} class="${bout.input === a ? 'on' : ''}">${t ? t.name : n}${t ? odds(Math.round(bout.hitChance(f, t)), t.cost, t.step) : ''}${reach(f, a - 4)}</button>`;
        html = `<div class="pad"><button data-hold="1" style="background:var(--retreat)">Back off${wall}</button><button data-hold="0" style="background:var(--advance)">Move in</button><button data-hold="3" style="background:var(--cover)">Cover up</button>${at(q, 4, 'Quick hit')}${at(b, 5, 'Big hit')}</div>${bout.differ(f) ? `<div class="under"><button data-swap ${bout.canSwap(f) ? '' : 'disabled'}>Switch to loadout ${2 - f.kit}</button></div>` : ''}`;
    }
    else {
        const p = K.odds(f.m.w, bout.cell(f), f.T, m);
        html = `<div class="think" aria-label="What it is thinking">${p.map((v, i) => `<span style="width:${v * 100}%;background:var(--${K.ACTIONS[i]})">${v > .17 ? K.ACTION_TEXT[K.ACTIONS[i]] : ''}</span>`).join('')}</div>` + (bout.control === 'calls' ? `<div class="pad calls">${K.ACTIONS.map((a, i) => `<button data-call="${i}" style="background:var(--${a})" ${bout.calls ? '' : 'disabled'}>${K.ACTION_TEXT[a]}${i > 3 ? reach(f, i - 4) : i === 1 ? wall : ''}</button>`).join('')}</div>` : '');
        html += `<div class="under">${bout.control === 'calls' ? `${bout.calls} call${bout.calls === 1 ? '' : 's'} left. ` : ''}</div>`;
    }
    html += speeds();
    if (html !== lastCtl) {
        if (document.querySelector('#controls :active') && bout.control === 'full' && lastCtl) { /* keep the pressed button alive */
            const n = document.createElement('div');
            n.innerHTML = html;
            const A = $('controls').querySelectorAll('.pad button'), B = n.querySelectorAll('.pad button');
            A.forEach((x, i) => { if (x.innerHTML !== B[i].innerHTML)
                x.innerHTML = B[i].innerHTML; x.disabled = B[i].disabled; });
        }
        else {
            $('controls').innerHTML = html;
        }
        lastCtl = html;
    }
}
let uiT = 0;
// What the player wants now. A hit goes first, if it can be thrown. Otherwise it is whatever was pressed last and is still
// held, so a hit that cannot be thrown never stops the creature from walking.
function wanted(o) {
    if (tapped && o.t > tapped.until)
        tapped = null;
    const can = o.mask(o.f[0]), l = [...held.values()].reverse();
    return [...tapped ? [tapped.a] : [], ...l].find(a => a > 3 && can[a]) ?? l.find(a => a < 4) ?? null;
}
function stepFight(dt) {
    if (!bout)
        return;
    if (!bout.over) {
        acc += dt * (acc < 0 ? 1 : speed);
        let n = 0;
        while (acc >= K.DT && !bout.over && n++ < 12) {
            acc -= K.DT;
            if (bout.control === 'full')
                bout.input = wanted(bout);
            const hit = (bout.input ?? 0) > 3;
            bout.step();
            if (hit && bout.input === null)
                tapped = null;
        }
    }
    for (const e of bout.events.splice(0)) {
        Stage.boutEvent(e);
        if (e.e === 'wind') {
            sfx.wind(e.t.slot === 'b');
            $('feed').textContent = `${bout.f[e.i].m.name}: ${e.t.name}`;
        }
        if (e.e === 'hit') {
            const c = e;
            setTimeout(() => { if (!bout)
                return; floatText(1 - c.i, `${c.d}${c.crit ? '!' : ''}`, c.crit ? 'crit' : c.covered ? 'soft' : ''); c.covered ? sfx.block() : sfx.hit(c.t.slot === 'b'); }, c.t.band ? 170 : 80);
        }
        if (e.e === 'miss') {
            floatText(1 - e.i, 'Miss', 'soft');
            sfx.miss();
        }
        if (e.e === 'swap')
            floatText(e.i, `Loadout ${e.to + 1}`, 'soft');
        if (e.e === 'call')
            $('feed').textContent = e.ok ? 'It heard you.' : 'It ignored you.';
        if (e.e === 'end') {
            $('feed').textContent = e.how === 'KO' ? 'Knockout' : "Time's up";
            if (e.w === K.DRAW) {
                $('feed').textContent = "Time's up. It is a draw";
                sfx.tap();
            }
            else
                e.w === 0 ? sfx.win() : sfx.bad();
            const o = bout;
            setTimeout(() => finishFight(o), 2300);
        }
    }
    uiT += dt;
    if (uiT > .1) {
        uiT = 0;
        drawBars();
        drawControls();
    }
}
function finishFight(o) { if (bout !== o || !fightEnd)
    return; const done = fightEnd; fightEnd = null; bout = null; Stage.endBout(); $('fight').hidden = true; body.dataset.view = 'play'; $('floaters').innerHTML = ''; done(o); }
const vs = (f, line) => ask(`<div class="foe" style="border:0"><img alt="" src="${Stage.portrait(f)}"><div><h2>${esc(f.name)}</h2><p>${line}</p></div></div>${loadouts(S.beast)}<div class="row"><button class="btn" data-ok="1">Start the bout</button></div>`);
// Every cup is shown on the same screen as the tournament page. The rivals' own matches are played out too, and only
// yours are fought here. An exam is three set bouts, one a round.
const cupScreen = (html) => new Promise(res => { modalDone = () => { modalDone = null; $('cup').hidden = true; res(); }; $('cup').innerHTML = `<div>${html}</div>`; $('cup').hidden = false; $('cup').scrollTop = 0; $('cup').querySelector('[data-ok]').focus({ preventScroll: true }); });
function examCup(foes, official) {
    const matches = foes.map((_, i) => { const told = official[i]; return { no: i, round: i, a: 0, b: i + 1, from: [-1, -1], decide: true, winner: told ? told[told.length - 1] ? i + 1 : 0 : null, seed: 0, games: [], score: [0, 0], margin: 0 }; });
    return { format: 'exam', groups: null, matches, rounds: matches.map((m, i) => ({ name: `Bout ${i + 1}`, stage: 'league', list: [m] })), champion: official.length === 3 && official.every(w => !w[w.length - 1]) ? 0 : null };
}
async function runCup() {
    if (busy || !K.cupWeek(S.week))
        return;
    busy = true;
    const b = S.beast, week = S.week, cup = cupFor(week), all = [b, ...cup.foes], ctl = K.CONTROL[b.rank], official = [], margins = [], from = b.rank, title = cup.exam ? `Rank ${rankOf(b)} exam` : K.CUPS[cup.format].name;
    let wins = 0, draws = 0, bouts = 0, news = '', sofar = [], health = 0;
    const work = () => cup.exam ? examCup(cup.foes, official) : Cup.playCup({ beasts: all, seed: (S.cupSeed * 131 + week * 7919) >>> 0, format: cup.format, through: 1, official, margins }), board = (shown) => CupView.board({ cup: c, beasts: all, shown, me: 0, through: 1 });
    let c = work(), m;
    const mine = () => c.matches.find(x => (x.a === 0 || x.b === 0) && official[x.no] === undefined);
    while ((m = mine())) {
        const first = m.a === 0, f = all[first ? m.b : m.a], s = K.STYLES[f.style];
        await cupScreen(`<section class="sheet"><h2>${news || title}</h2><p>${bouts ? '' : cup.exam ? 'Win all three bouts to pass. ' : K.CUPS[cup.format].text + ' '}${bouts ? 'Next' : 'First'}, in ${CupView.where(c, m)}: <b>${esc(b.name)}</b> against <b>${esc(f.name)}</b>${sofar.length ? ' again. This match needs a winner' : ''}.</p><div class="foe" style="border:0;padding:0"><img alt="" src="${Stage.portrait(f)}"><div><b>${s[0]}.</b> ${s[1]} ${s[2]}</div></div>${loadouts(b)}<div class="row"><button class="btn" data-ok="1">Start the bout</button></div></section>${board(m.no)}`);
        const o = await fight(f, ctl, from), won = o.over.w === 0, drew = o.over.w === K.DRAW, left = Math.round(o.f[0].hp / o.f[0].max * 100) - Math.round(o.f[1].hp / o.f[1].max * 100);
        bouts++;
        K.practise(b, o.f[0].uses);
        drew ? (draws++, b.draws = (b.draws || 0) + 1) : won ? (wins++, b.wins++) : b.losses++;
        if (ctl === 'full')
            K.learnFromDemo(b, o.f[0].log, .4);
        sofar.push(drew ? K.DRAW : won === first ? 0 : 1);
        health += first ? left : -left;
        news = drew ? 'A draw' : won ? `${esc(b.name)} won` : `${esc(b.name)} lost`;
        if (drew && m.decide)
            continue;
        official[m.no] = sofar;
        margins[m.no] = health;
        sofar = [];
        health = 0;
        c = work();
    }
    const top = c.champion === 0, final = c.rounds[c.rounds.length - 1], last = final.list[0], second = !top && !cup.exam && (final.stage === 'knockout' ? last.a === 0 || last.b === 0 : Cup.tableOf(c, 0, c.matches.length)[1].id === 0), good = top || second || wins >= 2;
    const prize = top ? K.PRIZE[from] : good ? Math.round(K.PRIZE[from] * K.RUNNER_UP) : wins * 40, [tired, stress] = K.LOAD.cup;
    S.cash += prize;
    S.won = (S.won || 0) + wins;
    K.tire(b, Math.round(tired * Math.min(1, bouts / 3)), Math.round(stress * Math.min(1, bouts / 3)));
    if (top) {
        b.cups++;
        S.wonAt = S.week;
    }
    if (good)
        b.bond = K.clamp(b.bond + 4, 0, 100);
    if (!wins && !draws)
        K.tire(b, 0, 6);
    b.composure = K.clamp(b.composure + 1.5, 0, 100);
    let t = top ? 'Cup won' : cup.exam ? 'Not this time' : second ? 'Second place' : cup.format === 'knockout' ? 'Knocked out' : 'The cup is over', p = `<p>${count(wins, 'win')}${draws ? ` and ${count(draws, 'draw')}` : ''} from ${count(bouts, 'bout')}. You earned ${money(prize)}.</p>`;
    if (cup.exam && top) {
        if (from === 5) {
            S.champion++;
            t = 'Root champion';
            p = `<p>${esc(b.name)} has nobody left to beat, and it did it without a word from you.</p>` + p;
        }
        else {
            b.rank++;
            S.best = Math.max(S.best, b.rank);
            t = 'Promoted to rank ' + rankOf(b);
            p += `<p><b>${K.CONTROL_TEXT[K.CONTROL[b.rank]]}</b></p>`;
        }
    }
    else if (cup.exam)
        p += '<p>An exam needs all three wins. The next one is in eight weeks.</p>';
    const gift = top && !cup.exam && K.cupGift(S, cup.format, from);
    if (gift)
        p += `<p><b>There is ${K.an(K.EXTRAS[gift].name.toLowerCase())} in the trophy.</b> ${K.EXTRAS[gift].text}. Add it the next time you merge two archived beasts.</p>`;
    Stage.react(good ? 'cheer' : 'no', 3);
    if (top)
        sfx.win();
    K.passWeek(b);
    tab = 'home';
    draw();
    await cupScreen(`<section class="sheet"><h2>${t}</h2>${p}${cup.exam ? '' : CupView.winner(all[c.champion], 'The cup is won by')}<div class="row"><button class="btn" data-ok="1">Finish the week</button></div></section>${board(c.matches.length)}`);
    await nextWeek();
    busy = false;
}
async function runSpar(mode) {
    if (busy)
        return;
    busy = true;
    const b = S.beast;
    let foe;
    if (partner === 'cup')
        foe = K.pick(cupFor(nextCup()).foes, Math.random);
    else if (S.archive[+partner]) {
        foe = JSON.parse(JSON.stringify(S.archive[+partner]));
        foe.fatigue = foe.stress = 0;
    }
    else
        foe = K.rival(b.rank, Math.floor(Math.random() * 1e9));
    await vs(foe, mode === 'drive' ? 'You are driving. It will copy what you do, so fight the way you want it to fight.' : 'It is on its own. Watch what it does, then talk it over.');
    const before = favourites(b), o = await fight(foe, mode === 'drive' ? 'full' : 'none', b.rank), won = o.over.w === 0;
    K.practise(b, o.f[0].uses);
    if (mode === 'drive')
        K.learnFromDemo(b, o.f[0].log, 1);
    else
        await talk(b, o);
    const was = { ...b.stats }, r = K.endSpar(b, K.loadsAt(S.ranch));
    fresh = changed(before, favourites(b));
    tab = 'school';
    draw();
    Stage.react(won ? 'cheer' : 'idle', 1.5);
    await ask(`<h2>${fresh.length ? 'What it took from that' : 'Not much changed'}</h2><p>${fresh.length ? 'Outlined squares shifted.' : 'It already fights like that.'}${wearNote(r.extra)}</p>${changes(b, was)}${mindChart(b, fresh)}<div class="row"><button class="btn" data-ok="1">Finish the week</button></div>`);
    await nextWeek();
    busy = false;
}
async function talk(b, o) {
    const f = o.f[0], ms = K.moments(f);
    if (!ms.length)
        return;
    const picks = {};
    const line = (m) => { const p = K.cellParts(m.cell), a = ['move in', 'back off', 'build charge', 'cover up', 'go for a quick hit', 'go for a big hit'][m.a], r = []; if (m.dealt)
        r.push(`dealt ${m.dealt}`); if (m.miss)
        r.push('missed'); if (m.took)
        r.push(`took ${m.took}${m.blocked ? ' through cover' : ''}`); return `<b>${Math.floor(m.t)}s.</b> ${range(p.band)} ${K.CHARGES[p.lvl]} charge, foe ${p.danger ? 'charged' : 'calm'}. It chose to <b>${a}</b> and ${r.join(' and ')}.`; };
    $('card').onclick = e => { const t = e.target.closest('[data-rv]'); if (!t)
        return; const [i, v] = t.dataset.rv.split(':'); picks[i] = v; const c = t.parentElement; c.classList.add('done'); c.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', `${x === t}`)); sfx.tap(); };
    await ask(`<h2>${`It ${o.over.w === K.DRAW ? 'drew' : o.over.w === 0 ? 'won' : 'lost'}. Talk it over`}</h2><p>Praise a choice to make it more likely, or tell it what to do instead.</p>${ms.map((m, i) => `<div class="moment"><p>${line(m)}</p><div class="chips"><button class="ok" data-rv="${i}:good">Good choice</button>${K.ACTIONS.map((a, k) => k === m.a ? '' : `<button data-rv="${i}:${k}" style="background:var(--${a})">${K.ACTION_TEXT[a]}</button>`).join('')}</div></div>`).join('')}<div class="row"><button class="btn" data-ok="1">That's all</button></div>`);
    $('card').onclick = null;
    for (const i in picks)
        picks[i] === 'good' ? K.review(b, ms[+i], 'good') : K.review(b, ms[+i], 'bad', +picks[i]);
}
/* ---------- hatching, retiring, merging ---------- */
async function endLife(early) {
    busy = true;
    const b = S.beast;
    Stage.react('sleep', 60);
    sfx.cry(b);
    await tell(`${esc(b.name)} moves to the archive`, `<p>${early ? 'It takes one last lap of the pasture.' : 'It has slowed down, found a warm sector and settled in.'} ${b.age} weeks, rank ${rankOf(b)}, ${count(b.wins, 'win')}, ${count(b.cups, 'cup')}.</p><p>Nothing is lost. It can spar with whoever comes next, and two archived beasts can be merged.</p>`);
    S.archive.unshift(b);
    if (S.archive.length > ROOM) {
        const g = S.archive.map(a => !!a.guest).lastIndexOf(true);
        S.archive.splice(g > 0 ? g : S.archive.length - 1, 1);
    } // visitors leave before your own do
    S.beast = null;
    save();
    busy = false;
    tab = 'hatchery';
    enter();
}
function drawTitle() {
    Stage.visit('ranch');
    Stage.low = true;
    const home = S || readLocal();
    Stage.setRanch(home?.ranch || {}, home?.champion || 0);
    if (!(S && S.beast))
        Stage.setBeast(readLocal()?.beast || K.newBeast({ fam: K.pick(['subwoof', 'dogear', 'zipodillo', 'pixmoth', 'reeltail'], Math.random), strain: 'crisp', seed: Math.floor(Math.random() * 1e9) }));
    const alive = home?.beast;
    $('titleActions').innerHTML = home ? `<button class="btn" data-do="cont">${alive ? `Continue with ${esc(alive.name)}` : 'Back to town'}</button><button class="btn alt" data-do="fresh">Start over</button>` : '<button class="btn" data-do="pick">Open a file</button><button class="btn alt" data-do="stray">Find me a stray</button><button class="btn alt" data-do="note">Write a note</button>';
}
const ROOM = K.ARCHIVE_ROOM;
let bringOnly = false;
/* ---------- creature files: saving, bringing in, sending home ---------- */
async function share(id) {
    if (busy || !S)
        return;
    const b = id ? S.archive.find(a => a.id === id) : S.beast;
    if (!b)
        return;
    const n = esc(b.name);
    const v = await ask(`<h2>Save ${n} as a file</h2><p>The file holds its stats, its moves and everything you taught it. A friend can bring ${n} into their own archive, or you can enter it in a tournament, where it starts with the loadout you pick here.</p>${loadouts(b)}<label class="fine">Your name, shown next to ${n} (optional)<input type="text" id="keeperIn" maxlength="16" value="${esc(S.keeper || '')}" autocomplete="off"></label><div class="row"><button class="btn" data-ok="keeperIn">Save the file</button><button class="btn alt" data-ok="cancel">Go back</button></div>`);
    if (v === null)
        return;
    S.keeper = v.trim();
    save();
    try {
        const url = URL.createObjectURL(new Blob([await K.packCreature(b, S.keeper)], { type: 'application/octet-stream' })), a = document.createElement('a');
        a.href = url;
        a.download = K.fileNameFor(b.name, '.kilo');
        body.append(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
        sfx.good();
        toast(`Saved ${a.download}.`);
    }
    catch (e) {
        toast(e.message);
    }
}
async function sendHome(id) {
    if (busy)
        return;
    const b = S.archive.find(a => a.id === id && a.guest);
    if (!b)
        return;
    const v = await ask(`<h2>Send ${esc(b.name)} home?</h2><p>It leaves your archive. You can bring it back with the same file.</p><div class="row"><button class="btn" data-ok="1">Send it home</button><button class="btn alt" data-ok="">Let it stay</button></div>`);
    if (v) {
        S.archive.splice(S.archive.indexOf(b), 1);
        partner = 'random';
        save();
        draw();
    }
}
async function welcome(b) {
    const s = S || readLocal() || K.newGame(), card = JSON.stringify(K.toCard(b));
    if (s.archive.some(a => a.guest && JSON.stringify(K.toCard(a)) === card))
        return tell(`${esc(b.name)} is already here`, '<p>This exact creature is visiting your archive.</p>');
    if (s.archive.length >= ROOM)
        return tell('The archive is full', `<p>It holds ${ROOM}. Send a visitor home first, then bring ${esc(b.name)} in.</p>`);
    S = s;
    b.left = Math.max(0, b.span - b.age);
    S.archive.push(b);
    save();
    sfx.cry(b);
    if (body.dataset.view === 'play')
        draw();
    else {
        tab = 'archive';
        enter();
    }
    await ask(`<div class="foe" style="border:0"><img alt="" src="${Stage.portrait(b)}"><div><h2>${esc(b.name)} is visiting</h2><p>${K.kindName(b)}, rank ${rankOf(b)}${b.keeper ? ', raised by ' + esc(b.keeper) : ''}.</p></div></div><p>It is in your archive now. Your creatures can spar with it, and it can be merged with another archived beast.</p><div class="row"><button class="btn" data-ok="1">Continue</button></div>`);
}
// Its type is still locked. The file is not used up: it hatches the same creature once the type opens.
const shy = (k) => ask(`<div class="foe" style="border:0">${face(k, false)}<div><h2>${K.an(K.FAMILIES[k].name).replace(/^a/, 'A')} lives in here</h2><p>It can hear you, but it will not come out for you yet.</p></div></div><p><b>What it wants:</b> ${progress(S || readLocal() || K.newGame(), k)}</p><p>Keep the file. The same creature will be waiting in it. For now, try ${orList(K.FILE_FAMS.filter(f => K.isOpen(S || readLocal() || K.newGame(), f)).map(f => K.FAMILIES[f].from))}.</p><div class="row"><button class="btn" data-ok="1">Open another file</button><button class="btn alt" data-ok="">Go back</button></div>`);
// Whether a creature has room to move in. If not, it says so, and offers the bigger barn there and then.
async function roomFor(b, keep) {
    const s = S_() || K.newGame(), n = K.FAMILIES[b.fam].name;
    while (!K.fits(s.ranch, b)) {
        const next = K.nextLevel(s, 'barn'), can = K.canBuild(s, 'barn'), small = b.strain !== 'crisp' && K.sizeOf(b) > K.FAMILIES[b.fam].size;
        const v = await ask(`<div class="foe" style="border:0">${face(b.fam, true)}<div><h2>This ${n} is too big</h2><p>It is ${K.SIZES[K.sizeOf(b)].toLowerCase()}${small ? `, because the ${K.STRAINS[b.strain].name} strain makes it a size bigger` : ''}. Your barn has room for ${K.SIZES[K.roomIn(s.ranch)].toLowerCase()} creatures.</p></div></div><p>${can ? `The builder is here, and a bigger barn costs ${money(next.cost)}. You have ${money(s.cash)}.` : `It needs a bigger barn. ${wanting(s, 'barn')} You have ${money(s.cash)}.`} ${keep}</p><div class="row">${can ? `<button class="btn" data-ok="build">Build it for ${money(next.cost)}</button>` : ''}<button class="btn${can ? ' alt' : ''}" data-ok="">Go back</button></div>`);
        if (!v || !K.build(s, 'barn'))
            return false;
        S = s;
        save();
        Stage.setRanch(s.ranch, s.champion);
        sfx.good();
    }
    return true;
}
const orList = (l) => l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')}, or ${l[l.length - 1]}`;
async function fromFile(file, bring) {
    if (busy)
        return;
    busy = true;
    let again = null;
    try {
        const no = bring && K.screenFile(file, ['creature']);
        if (no) {
            await tell('That is not a creature file', `<p>${esc(no)}</p><p>Someone can make one from the Beast page of their own game.</p>`);
            return;
        }
        const n = 131072, a = new Uint8Array(await file.slice(0, n).arrayBuffer()), taken = S ? S.beast : readLocal()?.beast;
        let host, why = '';
        if (K.isCreatureFile(a)) {
            try {
                const o = await K.openCreature(a); /* the first part is enough: a real one is far smaller */
                host = o.beast;
                if (K.checkBeast(host).length)
                    why = 'It could not have been raised under the rules. ' + K.checkBeast(host)[0];
            }
            catch (e) {
                why = e.message;
            }
            if (bring || taken) {
                if (why)
                    await tell(host ? `${esc(host.name)} cannot come in` : 'Nobody could be brought in', `<p>${esc(why)}</p>`);
                else
                    await welcome(host);
                return;
            }
            const v = await ask(`<h2>${host ? `${esc(host.name)} is saved in this file` : 'This is a creature file'}</h2><p>${why ? esc(why) : `${K.kindName(host)}, rank ${rankOf(host)}${host.keeper ? ', raised by ' + esc(host.keeper) : ''}. You can bring it into your archive.`} ${why ? 'But a file is still a file.' : 'Or you can ignore all that. A file is still a file.'}</p><div class="row">${why ? '' : `<button class="btn" data-ok="1">Bring ${esc(host.name)} in</button>`}<button class="btn${why ? '' : ' alt'}" data-ok="2">Open it like any other file</button><button class="btn alt" data-ok="">Go back</button></div>`);
            if (!v)
                return;
            if (v === '1') {
                await welcome(host);
                return;
            }
        }
        else if (bring) {
            await tell('That is not a creature file', '<p>Creature files end in .kilo. Someone can make one from the Beast page of their own game.</p>');
            return;
        }
        if (taken)
            return toast('You already have a beast. Archive it first to open another file.');
        const m = new Uint8Array(await file.slice(Math.floor(file.size / 2), Math.floor(file.size / 2) + n).arrayBuffer()), all = new Uint8Array(a.length + m.length);
        all.set(a);
        all.set(m, a.length);
        const r = K.readBytes({ name: file.name, size: file.size, mime: file.type, modified: file.lastModified, bytes: all, now: Date.now(), host });
        if (!K.isOpen(S || readLocal() || K.newGame(), r.fam)) {
            again = await shy(r.fam);
            return;
        }
        if (!await roomFor(r, 'Keep the file. The same creature will be waiting in it.'))
            return;
        await hatch(K.newBeast({ ...r, file: file.name }), r.subWhy, r.strainWhy);
    }
    catch {
        toast('That file could not be read. Try another one.');
    }
    finally {
        busy = false;
        if (again)
            DO.pick();
    }
}
const dressed = (b) => K.subOf(b) === 'halloween' ? ` It came as ${K.COSTUME_TEXT[K.COSTUMES[b.fam]]}.` : '';
const STRAYS = [['pixmoth', 'holiday_final_FINAL.jpg'], ['dogear', 'untitled(14).txt'], ['subwoof', 'mixtape_side_b.mp3'], ['daemote', 'dont_open.exe'], ['tabulisk', 'budget_old.csv'], ['zipodillo', 'backup_of_backup.zip'], ['brackrab', 'index_copy.html'], ['reeltail', 'birthday_clip.mov'], ['polygoat', 'teapot_fixed_v3.stl'], ['fontelope', 'FreeFont-Bold(1).ttf'], ['hyperlynx', 'click_here.url'], ['loadstool', 'movie_night.mp4.part'], ['inboxer', 'RE_RE_FWD_lunch.eml'], ['cachalot', 'everything_2009.bak']];
async function stray() { if (busy)
    return; busy = true; const s = S || readLocal() || K.newGame(), [fam, file] = K.pick(STRAYS.filter(([fam]) => K.isOpen(s, fam) && K.fits(s.ranch, { fam, strain: 'crisp' }) && !K.missing(s.ranch, { fam })), Math.random), sd = Math.floor(Math.random() * 4e9); await hatch(K.newBeast({ fam, sub: Math.random() < .2 ? fam : K.pick(K.SUB_KEYS, Math.random), strain: K.pick(['crisp', 'dense', 'sparse', 'legacy', 'tiny', 'vast', 'crisp'].filter(strain => K.fits(s.ranch, { fam, strain })), Math.random), seed: sd, file })); busy = false; }
async function note() { if (busy)
    return; const v = await ask('<h2>Write a note</h2><p>Whatever you write, something will live in it. The same words always hatch the same beast.</p><input type="text" id="noteText" maxlength="400" placeholder="Dear whoever lives here"><div class="row"><button class="btn" data-ok="noteText">Save the note</button><button class="btn alt" data-ok="">Go back</button></div>'); if (v === '' || v == null)
    return; const by = new TextEncoder().encode(v); busy = true; await hatch(K.newBeast({ ...K.readBytes({ name: 'note.txt', size: by.length, mime: 'text/plain', bytes: by }), file: 'note.txt' })); busy = false; }
async function hatch(b, subWhy, strainWhy) {
    if (!S)
        S = readLocal() || K.newGame();
    if (S.beast)
        return;
    S.food = S.food || 'mix';
    Stage.setRanch(S.ranch, S.champion);
    body.dataset.view = 'hatch';
    Stage.visit('ranch');
    Stage.low = true;
    Stage.setBeast(b);
    Stage.react('cheer', 2.6);
    Stage.burst(0, 1.2, .5, 0xffe08a, 34, 7, .2);
    sfx.good();
    setTimeout(() => sfx.cry(b), 500);
    await wait(900);
    const F = K.FAMILIES[b.fam], X = K.STRAINS[b.strain], N = K.NATURES[b.nature];
    const nm = await ask(`<h2>${K.kindName(b)}</h2><p>${F.blurb}</p><p>${K.isPure(b) ? 'It has no subtype. Pure beasts start calmer and grow true to type.' : `Its subtype is <b>${K.subName(K.subOf(b))}</b>${subWhy ? `, because ${esc(subWhy)}` : ''}. That shapes its stats and lets it learn ${K.techCount(b) - 8} ${K.subName(K.subOf(b))} moves.${dressed(b)}`}</p><p>${b.parents ? `Generation ${b.gen}. It already fights a little like ${esc(b.parents[0])}.` : `${F.name}s live in ${F.from}. Its strain is ${X.name} because ${strainWhy || X.why}.`} ${N[0]}: ${N[1]}.</p><label class="fine">Name<input type="text" id="nameIn" maxlength="16" value="${esc(b.name)}" autocomplete="off"></label><div class="row"><button class="btn" data-ok="nameIn">Take it in</button></div>`, true);
    b.name = (nm || '').trim() || F.name;
    K.welcomeHatchling(b, S.ranch);
    const newType = K.openBy(S, b.fam), newSub = K.learnTheme(S, b);
    S.beast = b;
    S.cash = Math.max(S.cash, 500);
    tab = 'home';
    fresh = [];
    const first = !S.seen.help;
    S.seen.help = 1;
    save();
    Stage.low = false;
    body.dataset.view = 'play';
    draw();
    if (first)
        await help();
    if (newType)
        toast(`${F.name} unlocked. You can hatch them from files now.`);
    if (newSub)
        toast(`${K.subName(K.subOf(b))} unlocked. You can choose it in any merge now.`);
}
async function mergeUi() {
    if (busy)
        return;
    const s = S_(), l = s.archive, picked = (id) => $(id).value, opt = (sel) => l.map((a, i) => `<option value="${i}" ${i === sel ? 'selected' : ''}>${esc(a.name)}: ${K.kindName(a)}, rank ${rankOf(a)}</option>`).join('');
    const have = K.EXTRA_KEYS.filter(k => K.extrasOf(s, k)), extra = (v) => (v || undefined);
    const preview = () => {
        const a = l[+picked('ma')], c = l[+picked('mb')], { fam } = K.mergeChoice(s, a, c, extra(picked('mi'))), b = { fam, sub: picked('ms'), strain: c.strain }, k = K.missing(s.ranch, b); // it takes its strain from the second
        $('mp').innerHTML = `<b>${K.kindName(b)}.</b> ${K.SIZES[K.sizeOf(b)]}.${K.fits(s.ranch, b) ? '' : ' Too big for your barn as it is.'}${k ? ` It will need a ${K.BUILDINGS[k].name.toLowerCase()} before it can do drills.` : ''}`;
    };
    const subs = () => { const was = picked('ms'), { fam, subs } = K.mergeChoice(s, l[+picked('ma')], l[+picked('mb')], extra(picked('mi'))); $('ms').innerHTML = subs.map(k => `<option value="${k}" ${k === was ? 'selected' : ''}>${k === fam ? 'Pure ' + K.subName(k) : K.subName(k)}</option>`).join(''); preview(); };
    const wait4 = ask(`<h2>Merge two beasts</h2><p>The lead passes on its type, most of its instincts and a few techniques. The second passes on its strain. You choose the subtype from what the pair can offer. Both stay in the archive.</p><label class="fine">Lead<select id="ma">${opt(0)}</select></label><label class="fine">Second<select id="mb">${opt(1)}</select></label><label class="fine">Item<select id="mi"><option value="">${have.length ? 'Nothing' : 'You have none. The shopkeeper knows where to look'}</option>${have.map(k => `<option value="${k}">${K.EXTRAS[k].name}: ${K.EXTRAS[k].text.replace(/^./, c => c.toLowerCase())}</option>`).join('')}</select></label><label class="fine">Subtype<select id="ms"></select></label><p class="tip" id="mp" aria-live="polite"></p><div class="row"><button class="btn" data-ok="merge">Merge them</button><button class="btn alt" data-ok="">Go back</button></div>`);
    subs();
    $('ma').onchange = $('mb').onchange = $('mi').onchange = subs;
    $('ms').onchange = preview;
    const v = await wait4;
    if (!v)
        return;
    const [ai, ci, sub, item] = v;
    if (ai === ci)
        return toast('Pick two different beasts.');
    const a = l[+ai], c = l[+ci], k = extra(item), { fam, subs: allow } = K.mergeChoice(s, a, c, k);
    busy = true;
    if (await roomFor({ fam, strain: c.strain }, 'Nothing has been used up.')) {
        S = S_();
        const b = K.merge(a, c, '', sub, { fam, allow });
        if (k) {
            K.EXTRAS[k].apply?.(b);
            K.addExtra(S, k, -1);
        }
        await hatch(b);
    }
    busy = false;
}
const count = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const S_ = () => S || readLocal();
function enter() { if (!S)
    return; S.food = S.food || 'mix'; curtain(); Stage.setBeast(S.beast); body.dataset.view = 'play'; draw(); void announce(); }
/* ---------- input ---------- */
addEventListener('click', e => {
    const t = e.target.closest('button');
    if (!t || t.disabled)
        return;
    const d = t.dataset;
    if (d.ok !== undefined && modalDone) {
        sfx.tap();
        return modalDone(d.ok === 'cancel' ? null : d.ok === 'merge' ? ['ma', 'mb', 'ms', 'mi'].map(id => $(id).value) : $(d.ok) && d.ok.length > 1 ? $(d.ok).value : d.ok);
    }
    if (d.tab)
        return visit(d.tab);
    if (d.call) {
        bout && bout.call(+d.call);
        return;
    }
    if (d.sp !== undefined) {
        if (!bout)
            return;
        if (d.sp === '0') {
            if (!bout.over) {
                const ev = [];
                while (!bout.over) {
                    bout.step();
                    ev.push(...bout.events.splice(0));
                }
                bout.events.push(ev.pop());
            }
        }
        else
            speed = +d.sp;
        lastCtl = '';
        drawBars();
        return drawControls();
    }
    if (d.swap !== undefined)
        return swap();
    if (d.do) {
        const [f, a] = d.do.split(':');
        if (f !== 'mute')
            sfx.tap();
        DO[f](a);
    }
});
$('stage').addEventListener('click', e => {
    if (busy)
        return Stage.skip();
    if (!S || body.dataset.view !== 'play')
        return;
    const door = tab === 'town' && Stage.doorAt(e.clientX, e.clientY);
    if (door)
        visit(door);
    else if (S.beast) {
        sfx.cry(S.beast);
        Stage.react('cheer', .9);
    }
});
addEventListener('change', e => {
    const t = e.target;
    if (t.id === 'partner')
        partner = t.value;
    if (t.id === 'filePick' && t.files[0])
        fromFile(t.files[0], bringOnly);
});
const swap = () => { if (bout?.control === 'full' && bout.swap(bout.f[0])) {
    sfx.tap();
    drawControls();
} };
const KEYS = { ArrowLeft: 1, ArrowRight: 0, ArrowDown: 3, a: 1, d: 0, s: 3, z: 4, x: 5, j: 4, k: 5 };
// Each finger and key is followed on its own, so that lifting one does not let go of the others.
const press = (by, a) => { held.delete(by); held.set(by, a); if (a > 3 && bout?.control === 'full')
    tapped = { a, until: bout.t + .26 }; };
$('controls').addEventListener('pointerdown', e => { const t = e.target.closest('[data-hold]'); if (t && !t.disabled) {
    e.preventDefault();
    $('controls').setPointerCapture(e.pointerId);
    press(e.pointerId, +t.dataset.hold);
} });
for (const ev of ['pointerup', 'pointercancel'])
    addEventListener(ev, e => held.delete(e.pointerId));
addEventListener('blur', () => { held.clear(); tapped = null; });
addEventListener('keydown', e => { if (e.key === 'Enter' && modalDone && e.target.tagName === 'INPUT') {
    $('card').querySelector('[data-ok]').click();
    return;
} const k = KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key]; if (bout && k !== undefined) {
    e.preventDefault();
    if (!e.repeat)
        press(k + e.key.toLowerCase(), k);
} if (bout && ['ArrowUp', 'w', 'W'].includes(e.key)) {
    e.preventDefault();
    if (!e.repeat)
        swap();
} });
addEventListener('keyup', e => { const k = KEYS[e.key.length === 1 ? e.key.toLowerCase() : e.key]; if (k !== undefined)
    held.delete(k + e.key.toLowerCase()); });
let drag = 0;
addEventListener('dragenter', e => { e.preventDefault(); drag++; body.classList.add('dragging'); });
addEventListener('dragleave', () => { if (--drag <= 0)
    body.classList.remove('dragging'); });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); drag = 0; body.classList.remove('dragging'); const f = e.dataTransfer.files[0]; if (f)
    fromFile(f, false); });
/* ---------- start ---------- */
try {
    muted = !!localStorage.getItem('kilobeast-mute');
}
catch { }
try {
    Stage.init($('stage'));
    Stage.onFrame = stepFight;
    Stage.coach = TRAINER;
    $('loading').hidden = true;
}
catch (e) {
    $('loading').textContent = 'This game needs 3D graphics (WebGL), and this browser has them turned off.';
    throw e;
}
drawTitle();
openCloud();
const hot = window.claude?.hot;
hot?.snapshot?.(() => ({ in: body.dataset.view !== 'title' }));
const back = (data) => { const d = data; if (d && d.in && !S && readLocal())
    DO.cont(); };
hot?.ready ? hot.ready(back) : back(hot?.data);
const Game = { get S() { return S; }, set S(v) { S = v; }, get bout() { return bout; }, draw, enter, save, set tab(t) { tab = t; } };
Object.assign(window, { KB: K, Cup, Stage, Game });
