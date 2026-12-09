// Token Launch Radar: board rendering, filters, sorting and the
// per-protocol detail view. Reads window.RADAR_DATA, which main.ts
// writes from the same board it hands in, so the page and board.json
// can never disagree. No network, no framework.
(function () {
  'use strict';
  var D = window.RADAR_DATA;
  if (!D) return;

  var $ = function (id) { return document.getElementById(id); };
  var rowsEl = $('rows'), detailEl = $('detail'), countEl = $('count');

  function fmtUsd(n) {
    if (n === null || n === undefined) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + n;
  }
  function fmtPct(x) {
    if (x === null || x === undefined) return '—';
    var s = (x > 0 ? '+' : '') + x.toFixed(1) + '%';
    return s;
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return '—';
    if (days < 60) return days + 'd';
    if (days < 730) return Math.round(days / 30.4) + ' mo';
    return (days / 365.25).toFixed(1) + ' yrs';
  }
  function esc(s) {
    return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // Header stats
  var stats = [
    ['Protocols scanned', D.stats.protocols],
    ['Record no token', D.stats.pre_token],
    ['Watchlist covered', D.stats.watchlist + ' / ' + D.stats.watchlist],
    ['Board rows', D.stats.board_rows],
    ['Global peer ×', D.stats.global_multiple.toFixed(2)],
    ['Snapshot', D.as_of]
  ];
  $('stats').innerHTML = stats.map(function (s) {
    return '<div><dt>' + esc(s[0]) + '</dt><dd>' + esc(s[1]) + '</dd></div>';
  }).join('');
  $('as-of').textContent = D.as_of;

  // Filter options from the data itself
  var cats = {}, chains = {};
  D.rows.forEach(function (r) {
    if (r.category) cats[r.category] = 1;
    r.chains.forEach(function (c) { chains[c] = 1; });
  });
  function fillSelect(el, values, allLabel) {
    el.innerHTML = '<option value="">' + allLabel + '</option>' + values.map(function (v) {
      return '<option value="' + esc(v) + '">' + esc(v) + '</option>';
    }).join('');
  }
  fillSelect($('f-category'), Object.keys(cats).sort(), 'All categories');
  fillSelect($('f-chain'), Object.keys(chains).sort(), 'All chains');

  // Model notes and live yardsticks
  $('model-notes').innerHTML = D.model_notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('');
  $('live').innerHTML = D.live.map(function (p) {
    return '<div class="live-card"><b>' + esc(p.name) + (p.symbol ? ' · ' + esc(p.symbol) : '') + '</b>' +
      '<span>' + esc(p.category || 'Uncategorised') + ' · mcap ' + fmtUsd(p.mcap_usd) + ' · TVL ' + fmtUsd(p.tvl_usd) + '</span>' +
      '<span class="ratio">' + p.ratio.toFixed(2) + '× TVL</span></div>';
  }).join('');

  // Sorting state
  var sortKey = 'implied_value_usd', sortDir = -1;
  var rankOf = {};
  D.rows.forEach(function (r, i) { rankOf[r.slug] = i + 1; });

  function currentRows() {
    var q = $('q').value.trim().toLowerCase();
    var cat = $('f-category').value, chain = $('f-chain').value;
    var minTvl = Number($('f-tvl').value || 0);
    var watchOnly = $('f-watch').checked, growing = $('f-growing').checked;
    var out = D.rows.filter(function (r) {
      if (q && r.name.toLowerCase().indexOf(q) === -1 && r.slug.indexOf(q) === -1) return false;
      if (cat && r.category !== cat) return false;
      if (chain && r.chains.indexOf(chain) === -1) return false;
      if (r.tvl_usd < minTvl) return false;
      if (watchOnly && !r.watchlist) return false;
      if (growing && !(r.change_7d !== null && r.change_7d > 0)) return false;
      return true;
    });
    out.sort(function (a, b) {
      var x = a[sortKey], y = b[sortKey];
      if (sortKey === 'rank') { x = rankOf[a.slug]; y = rankOf[b.slug]; }
      if (typeof x === 'string') return sortDir * x.localeCompare(y);
      x = (x === null || x === undefined) ? -Infinity : x;
      y = (y === null || y === undefined) ? -Infinity : y;
      return sortDir * (x - y);
    });
    return out;
  }

  var selected = null;
  function render() {
    var list = currentRows();
    countEl.textContent = 'Showing ' + list.length + ' of ' + D.rows.length +
      ' ranked protocols · sorted by ' + sortKey.replace(/_/g, ' ') + (sortDir < 0 ? ', high to low' : ', low to high') +
      ' · click a row for its detail view and farm plan';
    rowsEl.innerHTML = list.map(function (r) {
      var chg = r.change_7d === null ? '<span>—</span>'
        : '<span class="' + (r.change_7d >= 0 ? 'pos' : 'neg') + '">' + fmtPct(r.change_7d) + '</span>';
      return '<tr data-slug="' + esc(r.slug) + '"' + (selected === r.slug ? ' class="selected"' : '') + '>' +
        '<td class="num rank">' + rankOf[r.slug] + '</td>' +
        '<td class="name"><strong>' + esc(r.name) + '</strong>' +
        (r.watchlist ? '<span class="badge">Watchlist</span>' : '') +
        '<span class="slug">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.category || '—') + '<span class="chains">' + esc(r.chains.slice(0, 3).join(', ')) + '</span></td>' +
        '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td class="num">' + chg + '</td>' +
        '<td class="num value">' + fmtUsd(r.implied_value_usd) + '</td>' +
        '<td class="num">' + r.multiple.toFixed(2) + '×</td>' +
        '<td class="num">' + fmtAge(r.age_days) + '</td>' +
        '<td class="num">' + fmtUsd(r.farm_cost_usd) + '<span class="chains">' + r.farm_weeks + ' wks</span></td>' +
        '</tr>';
    }).join('');
    Array.prototype.forEach.call(rowsEl.querySelectorAll('tr'), function (tr) {
      tr.addEventListener('click', function () { showDetail(tr.getAttribute('data-slug')); });
    });
  }

  function showDetail(slug) {
    selected = slug;
    var r = null;
    D.rows.forEach(function (x) { if (x.slug === slug) r = x; });
    if (!r) return;
    var peers = r.peers.length ? r.peers.map(function (p) {
      return '<div><span>' + esc(p.name) + (p.symbol ? ' · ' + esc(p.symbol) : '') + '</span><b>' +
        fmtUsd(p.mcap_usd) + ' · ' + p.ratio.toFixed(2) + '×</b></div>';
    }).join('') : '<div><span>No tokenised peers in this category; the model used a wider median.</span></div>';
    detailEl.hidden = false;
    detailEl.innerHTML =
      '<button class="close-btn" id="d-close">Close</button>' +
      '<h2>' + esc(r.name) + (r.watchlist ? '<span class="badge">Watchlist</span>' : '') + '</h2>' +
      '<p class="sub">Rank #' + rankOf[r.slug] + ' of ' + D.rows.length + ' · ' + esc(r.category || 'Uncategorised') +
      ' · ' + esc(r.chains.join(', ')) + ' · tracked ' + fmtAge(r.age_days) + ' with no token recorded</p>' +
      '<div class="detail-grid">' +
      '<div><h3>Implied launch value</h3><div class="big">' + fmtUsd(r.implied_value_usd) + '</div>' +
      '<div class="kv"><span>TVL (snapshot)</span><b>' + fmtUsd(r.tvl_usd) + '</b></div>' +
      '<div class="kv"><span>TVL change, 7d</span><b>' + fmtPct(r.change_7d) + '</b></div>' +
      '<div class="kv"><span>Implied / TVL</span><b>' + (r.implied_value_usd / r.tvl_usd).toFixed(2) + '×</b></div></div>' +
      '<div><h3>How the number is built</h3>' +
      '<div class="kv"><span>Peer multiple</span><b>' + r.multiple.toFixed(2) + '×</b></div>' +
      '<div class="kv"><span>From</span><b>' + esc(r.multiple_source) + '</b></div>' +
      '<div class="kv"><span>Growth factor</span><b>' + r.growth_factor.toFixed(2) + '×</b></div>' +
      '<div class="kv"><span>Maturity factor</span><b>' + r.maturity_factor.toFixed(2) + '×</b></div>' +
      '<div class="kv"><span>Formula</span><b>TVL × peer × growth × maturity</b></div></div>' +
      '<div><h3>Tokenised peers in its category</h3><div class="peers">' + peers + '</div>' +
      '<h3 style="margin-top:14px">Farm budget</h3>' +
      '<div class="kv"><span>Season cost, est.</span><b>' + fmtUsd(r.farm_cost_usd) + '</b></div>' +
      '<div class="kv"><span>Season length</span><b>' + r.farm_weeks + ' weeks</b></div></div>' +
      '</div>' +
      '<h3 style="margin-top:18px">The farm plan</h3><ol class="steps">' +
      r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>';
    $('d-close').addEventListener('click', function () {
      detailEl.hidden = true; selected = null; render();
    });
    detailEl.scrollTop = 0;
    render();
  }

  // Controls
  ['q', 'f-category', 'f-chain', 'f-tvl', 'f-watch', 'f-growing'].forEach(function (id) {
    $(id).addEventListener('input', render);
    $(id).addEventListener('change', render);
  });
  Array.prototype.forEach.call(document.querySelectorAll('th.sortable'), function (th) {
    th.addEventListener('click', function () {
      var key = th.getAttribute('data-sort');
      if (sortKey === key) { sortDir = -sortDir; } else {
        sortKey = key;
        sortDir = (key === 'name' || key === 'category') ? 1 : -1;
      }
      Array.prototype.forEach.call(document.querySelectorAll('th.sortable'), function (o) {
        o.classList.remove('sorted-desc', 'sorted-asc');
      });
      th.classList.add(sortDir < 0 ? 'sorted-desc' : 'sorted-asc');
      render();
    });
  });

  render();
})();
