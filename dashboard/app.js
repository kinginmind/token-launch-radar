// Token Radar — the board's behaviour: filter, sort, and detail views.
//
// Reads the dataset window.RADAR (written by main.ts as data.js beside this
// page) and renders it. No network, no framework: the page only ever reads
// the data already on disk.

(function () {
  var D = window.RADAR;
  var tbody = document.getElementById('rows');
  if (!D) {
    tbody.innerHTML = '<tr><td class="empty" colspan="9">No dashboard data found beside this page.</td></tr>';
    return;
  }

  var state = {
    scope: 'pretoken',
    q: '',
    cat: 'All categories',
    chain: 'All chains',
    sortKey: 'rank',
    sortDir: 1,
    open: null,
  };

  // ---------------------------------------------------------------- formatting

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function money(v) {
    if (v == null) return '—';
    if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
    if (v >= 1e6) return '$' + (v / 1e6).toFixed(1) + 'M';
    if (v >= 1e3) return '$' + Math.round(v / 1e3) + 'K';
    return '$' + Math.round(v);
  }

  function pct(v) {
    if (v == null) return '—';
    return (v >= 0 ? '+' : '') + v.toFixed(2) + '%';
  }

  function ageText(days) {
    if (days == null) return '—';
    if (days < 365) return days + 'd';
    return (days / 365).toFixed(1) + 'y';
  }

  function mult(v, dp) {
    return v == null ? '—' : v.toFixed(dp) + 'x';
  }

  // ---------------------------------------------------------------- rows

  function boardRows() {
    if (state.scope === 'live') {
      return D.live.map(function (p, i) {
        return {
          rank: i + 1, slug: p.slug, name: p.name, category: p.category, chains: p.chains,
          tvl_usd: p.tvl_usd, change_7d: p.change_7d, mcap_usd: p.mcap_usd, listed_at: null,
          age_days: null, implied_value_usd: p.mcap_usd, confidence: null, confidence_band: null,
          comp_ratio: p.comp_ratio, comp_n: null, live: true,
        };
      });
    }
    var rows = D.rows;
    if (state.scope === 'watchlist') rows = rows.filter(function (r) { return r.tvl_usd >= D.floor_usd; });
    return rows;
  }

  function visibleRows() {
    var q = state.q.trim().toLowerCase();
    var rows = boardRows().filter(function (r) {
      if (state.cat !== 'All categories' && r.category !== state.cat) return false;
      if (state.chain !== 'All chains' && r.chains.indexOf(state.chain) === -1) return false;
      if (q) {
        var hay = (r.name + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
    var key = state.sortKey === 'value' ? 'implied_value_usd' : 'rank';
    var dir = state.sortDir;
    rows.sort(function (a, b) {
      var av = a[key] == null ? -1 : a[key];
      var bv = b[key] == null ? -1 : b[key];
      if (av !== bv) return (av - bv) * dir;
      return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
    });
    return rows;
  }

  function fillSelect(el, label, values, current) {
    var keep = values.indexOf(current) !== -1 ? current : label;
    el.innerHTML = '<option>' + esc(label) + '</option>' +
      values.map(function (v) { return '<option' + (v === keep ? ' selected' : '') + '>' + esc(v) + '</option>'; }).join('');
    return keep;
  }

  // ---------------------------------------------------------------- render

  function render() {
    document.getElementById('headMeta').textContent =
      'Snapshot ' + D.as_of + '  ·  DefiLlama protocol index  ·  ' + D.model_version + ' model';
    document.getElementById('pageTitle').textContent =
      D.watchlist_size + ' watchlist protocols, ranked by implied value';
    document.getElementById('introText').textContent =
      'The watchlist is the floor: every protocol with at least $' + (D.floor_usd / 1e6) +
      'M of TVL and no token on record. The early radar adds ' + D.early_size +
      ' pre-token protocols below that floor, picked by implied value, not by TVL alone. ' +
      'Implied value is a model, not a promise, and "no token" means the record shows none.';

    var covered = D.rows.filter(function (r) { return r.tvl_usd >= D.floor_usd; }).length;
    var stats = [
      ['Watchlist covered', covered + ' / ' + D.watchlist_size],
      ['Pre-token rows scored', String(D.board_size)],
      ['Early rows below the floor', String(D.early_size)],
      ['Live-token protocols set aside', String(D.live_size)],
      ['Overall comp multiple (mcap / TVL)', D.overall_median_ratio.toFixed(2) + 'x'],
    ];
    document.getElementById('stats').innerHTML = stats.map(function (s) {
      return '<div class="stat"><span>' + esc(s[0]) + '</span><b>' + esc(s[1]) + '</b></div>';
    }).join('');

    var scoped = boardRows();
    var cats = [];
    var chains = [];
    scoped.forEach(function (r) {
      if (r.category && cats.indexOf(r.category) === -1) cats.push(r.category);
      r.chains.forEach(function (c) { if (chains.indexOf(c) === -1) chains.push(c); });
    });
    cats.sort();
    chains.sort();
    state.cat = fillSelect(document.getElementById('cat'), 'All categories', cats, state.cat);
    state.chain = fillSelect(document.getElementById('chain'), 'All chains', chains, state.chain);

    var rows = visibleRows();
    var maxValue = 0;
    rows.forEach(function (r) { if (r.implied_value_usd != null && r.implied_value_usd > maxValue) maxValue = r.implied_value_usd; });
    document.getElementById('count').textContent = rows.length + ' rows shown';
    document.getElementById('caption').textContent = state.scope === 'live'
      ? 'Live-token protocols, largest market cap first. Select a row for its market cap and comps.'
      : state.scope === 'watchlist'
        ? 'Watchlist protocols, strongest implied value first. Select a row for its model, its comps and its farm plan.'
        : 'Pre-token protocols, strongest implied value first. Select a row for its model, its comps and its farm plan.';
    document.getElementById('arrowRank').textContent = state.sortKey === 'rank' ? (state.sortDir === 1 ? '▲' : '▼') : '';
    document.getElementById('arrowValue').textContent = state.sortKey === 'value' ? (state.sortDir === 1 ? '▲' : '▼') : '';

    if (rows.length === 0) {
      tbody.innerHTML = '<tr><td class="empty" colspan="9">No protocols match these filters.</td></tr>';
      return;
    }
    tbody.innerHTML = rows.map(function (r) {
      var value = r.implied_value_usd;
      var width = maxValue > 0 && value != null ? Math.max(2, Math.round((value / maxValue) * 100)) : 0;
      var changeCls = r.change_7d == null ? '' : r.change_7d >= 0 ? 'up' : 'down';
      var conf = r.confidence == null
        ? '<span class="mono">—</span>'
        : '<span class="mono' + (r.confidence_band === 'High' ? ' high' : '') + '">' + r.confidence + ' ' + r.confidence_band + '</span>';
      var token = r.live
        ? '<span class="token">' + esc(money(r.mcap_usd)) + '</span>'
        : '<span class="token"><span class="dot"></span>no token</span>';
      return '<tr data-slug="' + esc(r.slug) + '"' + (state.open === r.slug ? ' class="sel"' : '') + '>' +
        '<td class="mono">' + r.rank + '</td>' +
        '<td class="proto"><b>' + esc(r.name) + '</b><span>' + esc(r.category || 'Uncategorised') + ' on ' + esc(r.chains.join(', ')) + '</span></td>' +
        '<td class="mono">' + esc(money(r.tvl_usd)) + '</td>' +
        '<td class="mono ' + changeCls + '">' + esc(pct(r.change_7d)) + '</td>' +
        '<td class="mono">' + esc(ageText(r.age_days)) + '</td>' +
        '<td class="mono">' + esc(mult(r.comp_ratio, 2)) + '</td>' +
        '<td>' + conf + '</td>' +
        '<td class="mono"><span class="bar"><i style="width:' + width + '%"></i></span>' + esc(money(value)) + '</td>' +
        '<td>' + token + '</td></tr>';
    }).join('');
  }

  // ---------------------------------------------------------------- detail

  function compLine(row) {
    var entry = null;
    D.comps.forEach(function (c) { if (c.category === row.category) entry = c; });
    if (entry === null) {
      return 'Comps: no live-token ' + (row.category || 'uncategorised') +
        ' protocols, so the overall median ' + D.overall_median_ratio.toFixed(2) + 'x applies.';
    }
    return 'Comps: ' + entry.comp_n + ' live-token ' + row.category +
      ' protocol' + (entry.comp_n === 1 ? '' : 's') + ', median mcap / TVL ' +
      entry.median_ratio.toFixed(2) + 'x, shrunk to ' + entry.comp_ratio.toFixed(2) +
      'x against the overall median ' + D.overall_median_ratio.toFixed(2) + 'x.';
  }

  function openDetail(slug) {
    var row = null;
    D.rows.forEach(function (r) { if (r.slug === slug) row = r; });
    var live = null;
    if (row === null) D.live.forEach(function (p) { if (p.slug === slug) live = p; });
    if (row === null && live === null) return;
    state.open = slug;
    var body = document.getElementById('detailBody');
    var html = '';
    if (live !== null) {
      var idx = 0;
      D.live.forEach(function (p, i) { if (p.slug === slug) idx = i + 1; });
      html = '<p class="rankline">Live token ' + idx + ' of ' + D.live_size + '</p>' +
        '<h2>' + esc(live.name) + '</h2>' +
        '<p class="sub">' + esc(live.category || 'Uncategorised') + ' on ' + esc(live.chains.join(', ')) + '</p>' +
        '<h3>Market cap</h3><dl>' +
        '<div><dt>TVL</dt><dd>' + esc(money(live.tvl_usd)) + '</dd></div>' +
        '<div><dt>Market cap</dt><dd>' + esc(money(live.mcap_usd)) + '</dd></div>' +
        '<div><dt>Comp multiple (mcap / TVL)</dt><dd>' + esc(mult(live.comp_ratio, 2)) + '</dd></div>' +
        '<div><dt>Seven-day growth</dt><dd>' + esc(pct(live.change_7d)) + '</dd></div></dl>' +
        '<p class="note">This protocol\u2019s token already trades, so it is set aside from the pre-token board and carries no farm plan.</p>';
    } else {
      var recomputed = Math.round(
        row.tvl_usd * row.comp_ratio * row.growth_multiplier * row.maturity_multiplier * row.breadth_multiplier);
      var note = 'Model ' + D.model_version +
        ': the same function scores every protocol. The page recomputes this row as ' + money(recomputed) +
        (recomputed === row.implied_value_usd
          ? ', matching the board.'
          : ', which differs from the board: the data would be stale.') +
        ' This is an estimate, not a price, and "no token" means the record shows none.';
      var steps = row.farm_steps.map(function (step, i) {
        var cut = step.indexOf(' Cost: ');
        var action = cut === -1 ? step : step.slice(0, cut);
        var tail = cut === -1 ? '' : step.slice(cut + 1);
        return '<li><b>' + esc(action) + '</b>' + (tail ? '<span class="cost">' + esc(tail) + '</span>' : '') + '</li>';
      }).join('');
      html = '<p class="rankline">Rank ' + row.rank + ' of ' + D.board_size + '</p>' +
        '<h2>' + esc(row.name) + '</h2>' +
        '<p class="sub">' + esc(row.category || 'Uncategorised') + ' on ' + esc(row.chains.join(', ')) + '</p>' +
        '<h3>Implied value</h3><dl>' +
        '<div><dt>TVL</dt><dd>' + esc(money(row.tvl_usd)) + '</dd></div>' +
        '<div><dt>Comp multiple (' + esc(row.category || 'uncategorised') + ', ' + row.comp_n + ' comps)</dt><dd>' + esc(mult(row.comp_ratio, 2)) + '</dd></div>' +
        '<div><dt>Seven-day growth</dt><dd>' + esc(pct(row.change_7d)) + '</dd></div>' +
        '<div><dt>Age with no token on record</dt><dd>' + esc(ageText(row.age_days)) + '</dd></div>' +
        '<div><dt>Growth multiplier</dt><dd>' + row.growth_multiplier.toFixed(4) + '</dd></div>' +
        '<div><dt>Maturity multiplier</dt><dd>' + row.maturity_multiplier.toFixed(4) + '</dd></div>' +
        '<div><dt>Breadth multiplier (' + row.chains.length + ' chains)</dt><dd>' + row.breadth_multiplier.toFixed(2) + '</dd></div>' +
        '<div><dt>Confidence</dt><dd>' + row.confidence + ' / 100 (' + row.confidence_band + ')</dd></div>' +
        '<div><dt>Implied value</dt><dd class="big">' + esc(money(recomputed)) + '</dd></div></dl>' +
        '<p class="note">' + esc(note) + '</p>' +
        '<p class="comps">' + esc(compLine(row)) + '</p>' +
        '<h3>Farm plan</h3><ol>' + steps + '</ol>';
    }
    body.innerHTML = html;
    document.getElementById('detail').hidden = false;
    document.getElementById('scrim').hidden = false;
    render();
  }

  function closeDetail() {
    state.open = null;
    document.getElementById('detail').hidden = true;
    document.getElementById('scrim').hidden = true;
    if (window.history && window.history.replaceState) {
      window.history.replaceState(null, '', location.pathname + location.search);
    }
    render();
  }

  // ---------------------------------------------------------------- hash

  function readHash() {
    var params = {};
    location.hash.slice(1).split('&').forEach(function (part) {
      var kv = part.split('=');
      if (kv.length === 2) params[decodeURIComponent(kv[0])] = decodeURIComponent(kv[1]);
    });
    if (params.category) {
      state.cat = params.category;
      state.scope = 'pretoken';
    }
    return params;
  }

  function applyHash() {
    var params = readHash();
    render();
    if (params.p) openDetail(params.p);
  }

  // ---------------------------------------------------------------- events

  document.getElementById('q').addEventListener('input', function (e) {
    state.q = e.target.value;
    render();
  });
  document.getElementById('cat').addEventListener('change', function (e) {
    state.cat = e.target.value;
    if (window.history && window.history.replaceState) {
      var hash = state.cat === 'All categories' ? '' : '#category=' + encodeURIComponent(state.cat);
      window.history.replaceState(null, '', location.pathname + location.search + hash);
    }
    render();
  });
  document.getElementById('chain').addEventListener('change', function (e) {
    state.chain = e.target.value;
    render();
  });
  document.querySelectorAll('.scope button').forEach(function (btn) {
    btn.addEventListener('click', function () {
      state.scope = btn.getAttribute('data-scope');
      document.querySelectorAll('.scope button').forEach(function (b) {
        b.classList.toggle('on', b === btn);
      });
      state.cat = 'All categories';
      state.chain = 'All chains';
      render();
    });
  });
  document.querySelectorAll('.sort').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var key = btn.getAttribute('data-sort');
      if (state.sortKey === key) {
        state.sortDir = -state.sortDir;
      } else {
        state.sortKey = key;
        state.sortDir = key === 'value' ? -1 : 1;
      }
      render();
    });
  });
  tbody.addEventListener('click', function (e) {
    var tr = e.target.closest('tr[data-slug]');
    if (!tr) return;
    var slug = tr.getAttribute('data-slug');
    if (window.history && window.history.replaceState) {
      window.history.replaceState(null, '', location.pathname + location.search + '#p=' + encodeURIComponent(slug));
    }
    openDetail(slug);
  });
  document.getElementById('closeDetail').addEventListener('click', closeDetail);
  document.getElementById('scrim').addEventListener('click', closeDetail);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && state.open !== null) closeDetail();
  });
  window.addEventListener('hashchange', applyHash);

  applyHash();
})();
