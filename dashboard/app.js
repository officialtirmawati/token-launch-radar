// Launch Radar's dashboard. Reads window.RADAR (written beside dashboard/ by main.ts) and renders
// the ranked board, a filterable table, a per-protocol detail view with the model's own inputs and
// the protocol's farm plan, the live-token view and the model's own explanation. No network: every
// byte it shows is in data.js. State lives in the URL hash: #detail/<slug> opens a protocol,
// #filter/<category> filters the board to one category.
(function () {
  'use strict';
  var DATA = window.RADAR;
  var app = document.getElementById('board');
  if (!DATA || !app) return;
  var state = { q: '', category: 'all', chain: 'all', watch: false, sort: 'rank', dir: 1, tab: 'board', selected: null, page: 0 };
  var PER_PAGE = 50;

  function esc(s) {
    return String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function fmtUsdFull(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function fmtAge(d) {
    if (d === null || d === undefined) return 'unknown';
    if (d >= 365) return (d / 365).toFixed(1) + 'y';
    return Math.round(d) + 'd';
  }
  function fmtMult(n) { return 'x' + n.toFixed(2); }
  function fmtNum(n) { return n.toLocaleString('en-US'); }

  // The model, recomputed in the page from the row's own figures: the page's code and the board's
  // data are visibly the same arithmetic. fitted and odds come from the row; growth, maturity and
  // breadth are recomputed from change_7d, age_days and chains.
  function impliedOf(row) {
    var m = DATA.model;
    var growth = Math.min(m.growth_cap, Math.max(m.growth_floor, row.change_7d === null ? 0 : row.change_7d));
    var growthMult = 1 + (growth / 100) * m.growth_weight;
    var age = row.age_days === null ? m.unknown_age_days : row.age_days;
    var maturity = m.maturity_floor + (Math.min(Math.max(age, 0), m.maturity_days) / m.maturity_days) * m.maturity_range;
    var breadth = 1 + m.breadth_step * Math.min(Math.max(row.chains.length - 1, 0), m.breadth_max_chains);
    return Math.max(1, Math.round(row.fitted_value_usd * row.launch_odds * growthMult * maturity * breadth));
  }

  function bySlug(slug) {
    for (var i = 0; i < DATA.rows.length; i++) if (DATA.rows[i].slug === slug) return DATA.rows[i];
    return null;
  }
  function isWatch(r) { return DATA.watchlist.indexOf(r.slug) >= 0; }
  function categories() {
    var seen = {}, out = [];
    DATA.rows.forEach(function (r) { var c = r.category || 'Uncategorized'; if (!seen[c]) { seen[c] = 1; out.push(c); } });
    return out.sort();
  }
  function chains() {
    var count = {};
    DATA.rows.forEach(function (r) { r.chains.forEach(function (c) { count[c] = (count[c] || 0) + 1; }); });
    return Object.keys(count).sort(function (a, b) { return count[b] - count[a]; }).slice(0, 14);
  }
  function filtered() {
    var q = state.q.trim().toLowerCase();
    return DATA.rows.filter(function (r) {
      if (state.watch && !isWatch(r)) return false;
      if (state.category !== 'all' && (r.category || 'Uncategorized') !== state.category) return false;
      if (state.chain !== 'all' && r.chains.indexOf(state.chain) < 0) return false;
      if (q && (r.name + ' ' + r.slug + ' ' + (r.category || '')).toLowerCase().indexOf(q) < 0) return false;
      return true;
    });
  }
  function sorted(rows) {
    var key = state.sort, dir = state.dir;
    return rows.slice().sort(function (a, b) {
      var d = 0;
      if (key === 'rank') d = a.rank - b.rank;
      else if (key === 'tvl') d = a.tvl_usd - b.tvl_usd;
      else if (key === 'growth') d = (a.change_7d || 0) - (b.change_7d || 0);
      else if (key === 'age') d = (a.age_days === null ? -1 : a.age_days) - (b.age_days === null ? -1 : b.age_days);
      else if (key === 'odds') d = a.launch_odds - b.launch_odds;
      else if (key === 'implied') d = a.implied_value_usd - b.implied_value_usd;
      return d * dir || (a.slug < b.slug ? -1 : 1);
    });
  }

  function setHash() {
    var h = '';
    if (state.selected) h = '#detail/' + state.selected;
    else if (state.category !== 'all') h = '#filter/' + encodeURIComponent(state.category);
    if (('' + location.hash) !== h) history.replaceState(null, '', h || location.pathname + location.search);
  }
  function readHash() {
    var h = location.hash || '';
    var m = h.match(/^#detail\/([\w.-]+)$/);
    if (m && bySlug(m[1])) { state.selected = m[1]; state.tab = 'board'; return; }
    var f = h.match(/^#filter\/(.+)$/);
    if (f) { var c = decodeURIComponent(f[1]); if (categories().indexOf(c) >= 0) state.category = c; }
  }

  function headerHtml() {
    var top = DATA.rows[0];
    return '<header class="top"><div class="brand"><div class="radar-dot" aria-hidden="true"></div>' +
      '<div><h1>LAUNCH <span>RADAR</span></h1><p>Pre-token protocols, ranked by what a launch would be worth.</p></div></div>' +
      '<div class="meta">Snapshot <b>' + esc(DATA.as_of) + '</b> · DefiLlama protocols<br>' +
      'Model <b>' + esc(DATA.model_version) + '</b> · fit on ' + fmtNum(DATA.fit.n) + ' live-token protocols</div></header>' +
      '<div class="stats">' +
      '<div class="stat"><div class="k">Ranked</div><div class="v">' + fmtNum(DATA.board_size) + '</div><div class="s">launch candidates</div></div>' +
      '<div class="stat"><div class="k">Watchlist</div><div class="v">' + fmtNum(DATA.watchlist_size) + '</div><div class="s">on the floor, all covered</div></div>' +
      '<div class="stat"><div class="k">Total implied value</div><div class="v">' + fmtUsd(DATA.total_implied_usd) + '</div><div class="s">across the board</div></div>' +
      '<div class="stat"><div class="k">Top protocol</div><div class="v">' + fmtUsd(top.implied_value_usd) + '</div><div class="s">' + esc(top.name) + ' · rank 1</div></div>' +
      '<div class="stat"><div class="k">Live tokens set aside</div><div class="v">' + fmtNum(DATA.live_size) + '</div><div class="s">shown at market value</div></div>' +
      '</div>';
  }

  function tabsHtml() {
    function tab(id, label) {
      return '<button role="tab" data-tab="' + id + '" aria-selected="' + (state.tab === id) + '">' + label + '</button>';
    }
    return '<div class="tabs" role="tablist">' + tab('board', 'Board') + tab('live', 'Live tokens') + tab('model', 'How the model works') + '</div>';
  }

  function controlsHtml() {
    var cats = categories().map(function (c) {
      return '<option value="' + esc(c) + '"' + (state.category === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
    var chs = chains().map(function (c) {
      return '<option value="' + esc(c) + '"' + (state.chain === c ? ' selected' : '') + '>' + esc(c) + '</option>';
    }).join('');
    return '<div class="controls">' +
      '<input type="search" id="q" placeholder="Search name, slug or category…" value="' + esc(state.q) + '" aria-label="Search">' +
      '<select id="cat" aria-label="Category"><option value="all">All categories</option>' + cats + '</select>' +
      '<select id="chain" aria-label="Chain"><option value="all">All chains</option>' + chs + '</select>' +
      '<label class="chk"><input type="checkbox" id="watch"' + (state.watch ? ' checked' : '') + '> Watchlist only</label>' +
      '<select id="sort" aria-label="Sort by">' +
      '<option value="rank"' + (state.sort === 'rank' ? ' selected' : '') + '>Sort: rank</option>' +
      '<option value="tvl"' + (state.sort === 'tvl' ? ' selected' : '') + '>Sort: TVL</option>' +
      '<option value="growth"' + (state.sort === 'growth' ? ' selected' : '') + '>Sort: 7-day growth</option>' +
      '<option value="age"' + (state.sort === 'age' ? ' selected' : '') + '>Sort: age</option>' +
      '<option value="odds"' + (state.sort === 'odds' ? ' selected' : '') + '>Sort: launch odds</option>' +
      '</select></div>';
  }

  function sortArrow(key) { return state.sort === key ? (state.dir === 1 ? ' ▲' : ' ▼') : ''; }

  function tableHtml(rows, total) {
    var pages = Math.max(1, Math.ceil(rows.length / PER_PAGE));
    if (state.page >= pages) state.page = pages - 1;
    var slice = rows.slice(state.page * PER_PAGE, state.page * PER_PAGE + PER_PAGE);
    var h = '<p class="resultline">Showing <b>' + fmtNum(slice.length) + '</b> of <b>' + fmtNum(rows.length) + '</b> ranked protocols' +
      (state.category !== 'all' ? ' in <b>' + esc(state.category) + '</b>' : '') +
      (state.watch ? ' on the <b>watchlist</b>' : '') + ' · page ' + (state.page + 1) + ' of ' + pages + '</p>';
    h += '<table class="board"><thead><tr>' +
      '<th class="sortable" data-sort="rank">Rank' + sortArrow('rank') + '</th><th>Protocol</th>' +
      '<th>Category</th><th>Chains</th>' +
      '<th class="num sortable" data-sort="tvl">TVL' + sortArrow('tvl') + '</th>' +
      '<th class="num sortable hide-sm" data-sort="growth">7d' + sortArrow('growth') + '</th>' +
      '<th class="num hide-sm" data-sort="age">Age' + sortArrow('age') + '</th>' +
      '<th class="num sortable hide-sm" data-sort="odds">Odds' + sortArrow('odds') + '</th>' +
      '<th class="num">Implied value</th><th>Verdict</th></tr></thead><tbody>';
    if (!slice.length) h += '<tr><td colspan="10"><div class="empty">No protocol matches this filter.</div></td></tr>';
    slice.forEach(function (r) {
      h += '<tr data-slug="' + esc(r.slug) + '"' + (state.selected === r.slug ? ' class="sel"' : '') + '>' +
        '<td class="rank">#' + r.rank + '</td>' +
        '<td><span class="name">' + esc(r.name) + '</span>' + (isWatch(r) ? '<span class="badge watch">WATCHLIST</span>' : '') +
        '<br><span class="slug">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category || '—') + '</td>' +
        '<td>' + esc(r.chains.slice(0, 2).join(', ')) + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '') + '</td>' +
        '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td class="num hide-sm ' + ((r.change_7d || 0) >= 0 ? 'pos' : 'neg') + '">' + fmtPct(r.change_7d) + '</td>' +
        '<td class="num hide-sm">' + fmtAge(r.age_days) + '</td>' +
        '<td class="num hide-sm">' + Math.round(r.launch_odds * 100) + '%</td>' +
        '<td class="num"><b>' + fmtUsd(r.implied_value_usd) + '</b></td>' +
        '<td><span class="verdict ' + r.verdict + '">' + r.verdict + '</span></td></tr>';
    });
    h += '</tbody></table>';
    h += '<div class="pager"><button id="prev" ' + (state.page === 0 ? 'disabled' : '') + '>← Previous</button>' +
      '<span>Page ' + (state.page + 1) + ' of ' + pages + '</span>' +
      '<button id="next" ' + (state.page >= pages - 1 ? 'disabled' : '') + '>Next →</button></div>';
    return h;
  }

  function detailHtml(r) {
    var recomputed = impliedOf(r);
    var match = recomputed === r.implied_value_usd;
    var live = DATA.live.slice().sort(function (a, b) {
      return Math.abs(Math.log(a.tvl_usd) - Math.log(r.tvl_usd)) - Math.abs(Math.log(b.tvl_usd) - Math.log(r.tvl_usd));
    }).slice(0, 3);
    var verdictText = r.verdict === 'FARM'
      ? 'Worth farming at this size: the plan costs about ' + fmtUsdFull(r.gas_usd) + ' of gas against the position.'
      : r.verdict === 'THIN'
        ? 'Farmable, but thin: gas takes a visible share of the position, so keep the capital at the plan’s size or larger.'
        : 'Not worth farming at this size: gas costs more than the position can carry — farm it only with larger capital or on a cheaper chain.';
    var h = '<section class="detail" id="detail"><button class="back" id="back">← Back to the board</button>' +
      '<h2>' + esc(r.name) + '</h2><div class="sub">Rank #' + r.rank + ' · ' + esc(r.slug) + ' · ' + esc(r.category || 'Uncategorized') +
      ' · ' + esc(r.chains.join(', ')) + (isWatch(r) ? ' · <span class="badge watch">WATCHLIST</span>' : '') + '</div>' +
      '<div class="kv">' +
      '<div class="cell"><div class="k">Implied value</div><div class="v">' + fmtUsd(r.implied_value_usd) + '</div><div class="s">if it launched at the fitted value</div></div>' +
      '<div class="cell"><div class="k">TVL</div><div class="v">' + fmtUsd(r.tvl_usd) + '</div><div class="s">7d ' + fmtPct(r.change_7d) + '</div></div>' +
      '<div class="cell"><div class="k">Launch odds</div><div class="v">' + Math.round(r.launch_odds * 100) + '%</div><div class="s">cohort rate, age × category</div></div>' +
      '<div class="cell"><div class="k">Age with no token</div><div class="v">' + fmtAge(r.age_days) + '</div><div class="s">listed ' + esc(r.listed_at || 'unknown') + '</div></div></div>' +
      '<h3>How the value is built</h3><table class="math"><thead><tr><th>Step</th><th>Figure</th><th class="num">Value</th></tr></thead><tbody>' +
      '<tr><td>Fitted value — exp(' + DATA.fit.intercept.toFixed(3) + ' + ' + DATA.fit.slope.toFixed(3) + ' × ln TVL)</td><td>market curve, R² ' + DATA.fit.r2.toFixed(2) + '</td><td class="num">' + fmtUsd(r.fitted_value_usd) + '</td></tr>' +
      '<tr><td>Launch odds — cohort rate for its age and category</td><td>' + Math.round(r.launch_odds * 100) + '%</td><td class="num">× ' + r.launch_odds.toFixed(2) + '</td></tr>' +
      '<tr><td>Growth — 7-day TVL change ' + fmtPct(r.change_7d) + ', clamped −60%…+120%</td><td>× ' + r.growth_multiplier.toFixed(2) + '</td><td class="num">' + fmtUsd(Math.round(r.fitted_value_usd * r.launch_odds * r.growth_multiplier)) + '</td></tr>' +
      '<tr><td>Maturity — ' + fmtAge(r.age_days) + ' with no token</td><td>× ' + r.maturity_multiplier.toFixed(2) + '</td><td class="num">' + fmtUsd(Math.round(r.fitted_value_usd * r.launch_odds * r.growth_multiplier * r.maturity_multiplier)) + '</td></tr>' +
      '<tr><td>Breadth — ' + r.chains.length + ' chain' + (r.chains.length === 1 ? '' : 's') + '</td><td>× ' + r.breadth_multiplier.toFixed(2) + '</td><td class="num">' + fmtUsd(Math.round(r.fitted_value_usd * r.launch_odds * r.growth_multiplier * r.maturity_multiplier * r.breadth_multiplier)) + '</td></tr>' +
      '<tr class="total"><td>Implied value (rounded)</td><td>recomputed in this page: ' + fmtUsd(recomputed) + (match ? ' ✓ matches the board' : ' — differs from the board') + '</td><td class="num">' + fmtUsd(r.implied_value_usd) + '</td></tr>' +
      '</tbody></table>' +
      '<h3>Farm plan — seven steps, each with its cost and time</h3><ol class="steps">' +
      r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>' +
      '<div class="verdict-banner ' + r.verdict + '"><b>Verdict: ' + r.verdict + '.</b> ' + verdictText + '</div>' +
      '<h3>Live comparables — protocols this size that already trade</h3><table class="math"><thead><tr><th>Protocol</th><th>TVL</th><th class="num">Market cap</th><th class="num">MCap / TVL</th></tr></thead><tbody>' +
      live.map(function (p) {
        return '<tr><td>' + esc(p.name) + '</td><td>' + fmtUsd(p.tvl_usd) + '</td><td class="num">' + fmtUsd(p.mcap_usd) + '</td><td class="num">' + (p.mcap_usd / p.tvl_usd).toFixed(2) + '×</td></tr>';
      }).join('') + '</tbody></table>' +
      '<p class="note">This protocol records no token in the snapshot — that is what the record says, not proof it has none. The implied value is this radar’s own estimate, not investment advice.</p></section>';
    return h;
  }

  function liveHtml() {
    var h = '<div class="panel"><h2>Live tokens — the market’s own values</h2>' +
      '<p>These protocols already trade, so the board shows their market capitalisation, not a model’s estimate. They are the comparables the fitted curve is read from — and the reason the board keeps them apart from the pre-token ranks.</p></div>' +
      '<table class="board"><thead><tr><th>Protocol</th><th>Category</th><th>Chains</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">MCap / TVL</th><th class="num">7d</th></tr></thead><tbody>';
    DATA.live.forEach(function (p) {
      h += '<tr><td><span class="name">' + esc(p.name) + '</span><br><span class="slug">' + esc(p.slug) + '</span></td>' +
        '<td>' + esc(p.category || '—') + '</td><td>' + esc(p.chains.slice(0, 2).join(', ')) + '</td>' +
        '<td class="num">' + fmtUsd(p.tvl_usd) + '</td><td class="num"><b>' + fmtUsd(p.mcap_usd) + '</b></td>' +
        '<td class="num">' + (p.mcap_usd / p.tvl_usd).toFixed(2) + '×</td>' +
        '<td class="num ' + ((p.change_7d || 0) >= 0 ? 'pos' : 'neg') + '">' + fmtPct(p.change_7d) + '</td></tr>';
    });
    return h + '</tbody></table>';
  }

  function modelHtml() {
    var f = DATA.fit;
    var bucketLabels = ['0–180 days', '180–365 days', '1–2 years', '2–3 years', 'over 3 years'];
    var rows = DATA.odds.buckets.map(function (b, i) {
      return '<tr><td>' + bucketLabels[i] + '</td><td class="num">' + fmtNum(b.n) + '</td><td class="num">' + fmtNum(b.token) + '</td><td class="num">' + Math.round(b.rate * 100) + '%</td></tr>';
    }).join('');
    var topCats = Object.keys(DATA.odds.categories).map(function (k) { return [k, DATA.odds.categories[k]]; })
      .filter(function (kv) { return kv[1].n >= 20; })
      .sort(function (a, b) { return b[1].n - a[1].n; })
      .map(function (kv) {
        return '<tr><td>' + esc(kv[0]) + '</td><td class="num">' + fmtNum(kv[1].n) + '</td><td class="num">' + fmtNum(kv[1].token) + '</td><td class="num">' + Math.round(kv[1].rate * 100) + '%</td></tr>';
      }).join('');
    return '<div class="panel"><h2>How the radar scores — model radar-2</h2>' +
      '<p>Every implied value on the board is computed from the snapshot’s own figures, the same way for every protocol. No name is ever special-cased.</p>' +
      '<pre>implied = fitted × odds × growth × maturity × breadth\n' +
      'fitted  = exp(' + f.intercept.toFixed(3) + ' + ' + f.slope.toFixed(3) + ' × ln TVL)\n' +
      'odds    = 0.7 × age-bucket rate + 0.3 × category rate\n' +
      'growth  = 1 + clamp(change_7d, −60, 120) / 100 × 0.5\n' +
      'maturity = 0.6 + min(age, 1095) / 1095 × 0.4\n' +
      'breadth = 1 + 0.02 × min(chains − 1, 5)</pre>' +
      '<h3>The fitted curve</h3><p>Least squares of log market cap on log TVL over the snapshot’s <b>' + fmtNum(f.n) + '</b> live-token protocols. ' +
      'log(mcap) = ' + f.intercept.toFixed(3) + ' + ' + f.slope.toFixed(3) + ' × log(TVL), R² = ' + f.r2.toFixed(2) + '. ' +
      'A multiple that falls as a protocol gets bigger — which is what the live market actually does. The fit is noisy (R² ' + f.r2.toFixed(2) + '), ' +
      'so the board shows the fit and its uncertainty instead of hiding them.</p>' +
      '<h3>Launch odds — cohort rates</h3><p>The share of protocols like this one that already have a token. Age first, then the category where the category has at least 20 protocols in the cohort.</p>' +
      '<table class="math"><thead><tr><th>Age with no token</th><th class="num">Protocols</th><th class="num">With a token</th><th class="num">Rate</th></tr></thead><tbody>' + rows +
      '<tr><td>Age unknown</td><td class="num">' + fmtNum(DATA.odds.unknown.n) + '</td><td class="num">' + fmtNum(DATA.odds.unknown.token) + '</td><td class="num">' + Math.round(DATA.odds.unknown.rate * 100) + '%</td></tr>' +
      '</tbody></table>' +
      '<h3>By category (20+ protocols)</h3><table class="math"><thead><tr><th>Category</th><th class="num">Protocols</th><th class="num">With a token</th><th class="num">Rate</th></tr></thead><tbody>' + topCats + '</tbody></table>' +
      '<h3>What the board covers</h3><p>The board ranks <b>' + fmtNum(DATA.board_size) + '</b> protocols: every one of the <b>' + fmtNum(DATA.watchlist_size) + '</b> on the watchlist, ' +
      'plus <b>' + fmtNum(DATA.early_size) + '</b> more below the $50M floor that record no token and are not a wrapped, staked or bridged product of one that trades. ' +
      'Wrapped, staked and bridged products — WBTC, staked ETH, bridged stablecoins — are left out: they are another token on another chain, not a launch of their own. ' +
      'A protocol the snapshot records as having no token may still have one its DefiLlama record does not carry; the board says what the record says, never more.</p>' +
      '<h3>Farm plans</h3><p>Each protocol gets seven steps, derived from its own category, chains, TVL and age: a fresh wallet, the category’s main action with capital sized to its TVL, ' +
      'a second qualifying action, a weekly action, a hold of 30–60 days, claiming only from the protocol’s own published link, and a farm log. Gas is priced for the chain the position lives on ' +
      '(Ethereum about $12 a transaction, Solana about $0.05, major L2s about $1). The verdict nets it out: <b>FARM</b> when the plan’s gas is under 5% of the capital, <b>THIN</b> under 15%, <b>SKIP</b> above it.</p>' +
      '<p class="note">Source: DefiLlama public API, api.llama.fi/protocols, fetched ' + esc(DATA.as_of) + '. An implied value is this radar’s own estimate, never make.fun’s, and never a prediction that a token will be issued or when. Nothing here is investment advice.</p></div>';
  }

  function render() {
    var h = headerHtml() + tabsHtml();
    if (state.tab === 'live') h += liveHtml();
    else if (state.tab === 'model') h += modelHtml();
    else {
      h += controlsHtml();
      var rows = sorted(filtered());
      if (state.selected) {
        var sel = bySlug(state.selected);
        if (sel) h += detailHtml(sel);
      }
      h += tableHtml(rows, DATA.rows.length);
    }
    h += '<footer>Launch Radar · model ' + esc(DATA.model_version) + ' · snapshot ' + esc(DATA.as_of) + ' · ' + fmtNum(DATA.board_size) + ' ranked protocols · ' +
      'An implied value is this radar’s own estimate. A protocol recorded as having no token may still have one. Nothing here is investment advice.</footer>';
    app.innerHTML = h;
    app.removeAttribute('aria-busy');
    bind();
  }

  function bind() {
    var q = document.getElementById('q');
    if (q) q.addEventListener('input', function () { state.q = q.value; state.page = 0; render(); var nq = document.getElementById('q'); if (nq) { nq.focus(); nq.setSelectionRange(nq.value.length, nq.value.length); } });
    var cat = document.getElementById('cat');
    if (cat) cat.addEventListener('change', function () { state.category = cat.value; state.page = 0; state.selected = null; setHash(); render(); });
    var ch = document.getElementById('chain');
    if (ch) ch.addEventListener('change', function () { state.chain = ch.value; state.page = 0; render(); });
    var w = document.getElementById('watch');
    if (w) w.addEventListener('change', function () { state.watch = w.checked; state.page = 0; render(); });
    var s = document.getElementById('sort');
    if (s) s.addEventListener('change', function () { state.sort = s.value; state.dir = -1; state.page = 0; render(); });
    var prev = document.getElementById('prev');
    if (prev) prev.addEventListener('click', function () { if (state.page > 0) { state.page--; render(); } });
    var next = document.getElementById('next');
    if (next) next.addEventListener('click', function () { state.page++; render(); });
    var back = document.getElementById('back');
    if (back) back.addEventListener('click', function () { state.selected = null; setHash(); render(); });
    Array.prototype.forEach.call(document.querySelectorAll('[data-tab]'), function (b) {
      b.addEventListener('click', function () { state.tab = b.getAttribute('data-tab'); state.selected = null; render(); });
    });
    Array.prototype.forEach.call(document.querySelectorAll('th.sortable'), function (th) {
      th.addEventListener('click', function () {
        var k = th.getAttribute('data-sort');
        if (state.sort === k) state.dir = -state.dir; else { state.sort = k; state.dir = k === 'rank' ? 1 : -1; }
        render();
      });
    });
    Array.prototype.forEach.call(document.querySelectorAll('tr[data-slug]'), function (tr) {
      tr.addEventListener('click', function () {
        state.selected = tr.getAttribute('data-slug');
        setHash();
        render();
        var d = document.getElementById('detail');
        if (d) d.scrollIntoView();
      });
    });
  }

  readHash();
  render();
})();
