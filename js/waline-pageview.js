/*
 * Waline pageview counters for Fluid 1.9.3.
 *
 * Article counters and the footer's site-wide PV/UV all use Waline's built-in
 * /api/article counter API. Site-wide PV/UV use the virtual targets
 * "site-pv"/"site-uv"; UV is the same approximate 24-hour localStorage
 * measurement used by Fluid's LeanCloud integration.
 *
 * This file is temporary glue until Fluid ships Waline pageview support
 * (upstream PR #1257). Remove it and use `source: waline` once that lands.
 */
(function () {
  'use strict';

  var SERVER_URL = 'https://waline.eteluna.top';
  var API_BASE = SERVER_URL.replace(/\/+$/, '') + '/api';
  var UV_STORAGE_KEY = 'Waline_Pageview_UV_Flag';
  var UV_TTL = 24 * 60 * 60 * 1000;

  function isValidHost() {
    var host = window.location.hostname;
    return !!host && host !== 'localhost' && host !== '127.0.0.1' && host !== '::1' && host !== '[::1]';
  }

  function isDoNotTrack() {
    return !!(window.Fluid && window.Fluid.ctx && window.Fluid.ctx.dnt);
  }

  function normalizeCounts(data) {
    if (Array.isArray(data)) {
      return data.map(function (item) {
        if (typeof item === 'number') return item;
        if (item && typeof item.time === 'number') return item.time;
        return 0;
      });
    }
    if (typeof data === 'number') return [data];
    if (data && typeof data.time === 'number') return [data.time];
    return [];
  }

  function getLang() {
    return (document.documentElement.lang || navigator.language || 'zh-CN').trim() || 'zh-CN';
  }

  async function fetchJson(url, options) {
    var response = await window.fetch(url, options);
    if (!response.ok) throw new Error('Waline pageview request failed: ' + response.status);
    var json = await response.json();
    if (!json || json.errno !== 0) {
      throw new Error((json && json.errmsg) || 'Waline pageview request failed');
    }
    return json;
  }

  async function readCount(path) {
    var url = API_BASE
      + '/article?path=' + encodeURIComponent(path)
      + '&type=time&lang=' + encodeURIComponent(getLang());
    var json = await fetchJson(url, {
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    });
    var counts = normalizeCounts(json.data);
    return counts.length ? counts[0] : null;
  }

  async function incrementCount(path) {
    var url = API_BASE + '/article?lang=' + encodeURIComponent(getLang());
    var json = await fetchJson(url, {
      method: 'POST',
      cache: 'no-store',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({ path: path, type: 'time', action: 'inc' })
    });
    var counts = normalizeCounts(json.data);
    return counts.length ? counts[0] : null;
  }

  function normalizePath(path) {
    try {
      path = decodeURI(path);
    } catch (e) {
      // Keep the raw pathname if it contains an invalid escape.
    }
    return path.replace(/\/*(index\.html)?$/i, '/');
  }

  function shouldCountUV() {
    try {
      var last = Number(window.localStorage.getItem(UV_STORAGE_KEY));
      return !(last && Date.now() - last < UV_TTL);
    } catch (e) {
      return true;
    }
  }

  function markUV() {
    try {
      window.localStorage.setItem(UV_STORAGE_KEY, String(Date.now()));
    } catch (e) {
      // Private modes can disable localStorage; counts still work.
    }
  }

  function createArticleTarget() {
    var dateIcon = document.querySelector('.banner-text .post-meta .icon-date-fill');
    if (!dateIcon) return null;

    var dateMeta = dateIcon.closest('.post-meta');
    if (!dateMeta) return null;

    var dateRow = dateMeta.parentElement;
    var row = dateRow && dateRow.nextElementSibling;
    if (!row || row.tagName === 'SCRIPT') row = dateRow;
    if (!row) return null;

    var container = document.createElement('span');
    container.className = 'post-meta mr-2 waline-article-views';
    container.style.display = 'none';

    var icon = document.createElement('i');
    icon.className = 'iconfont icon-eye';
    icon.setAttribute('aria-hidden', 'true');

    var value = document.createElement('span');
    value.className = 'waline-article-views-value';

    container.appendChild(icon);
    container.appendChild(document.createTextNode(' '));
    container.appendChild(value);
    row.appendChild(container);

    return {
      key: 'article',
      path: normalizePath(window.location.pathname),
      container: container,
      value: value,
      suffix: ' 次'
    };
  }

  function createFooterTargets() {
    var stats = document.querySelector('.statistics');
    if (!stats) return [];

    // Fluid 1.9.3 does not know the "waline" statistics source yet. Remove any
    // stale markup and render the same labels used by its other integrations.
    stats.textContent = '';

    function makeTarget(key, path, label, suffix) {
      var container = document.createElement('span');
      container.style.display = 'none';

      var value = document.createElement('span');
      value.className = 'waline-' + key;

      container.appendChild(document.createTextNode(label));
      container.appendChild(value);
      container.appendChild(document.createTextNode(suffix));
      stats.appendChild(container);

      return {
        key: key,
        path: path,
        container: container,
        value: value,
        suffix: ''
      };
    }

    var pv = makeTarget('site-pv', 'site-pv', '总访问量 ', ' 次');
    stats.appendChild(document.createTextNode(' '));
    var uv = makeTarget('site-uv', 'site-uv', '总访客数 ', ' 人');
    return [pv, uv];
  }

  function render(target, count) {
    if (typeof count !== 'number' || !isFinite(count)) return;
    target.value.textContent = String(Math.trunc(count)) + target.suffix;
    target.container.style.display = 'inline';
  }

  async function start() {
    if (window.__walinePageviewInitialized) return;
    window.__walinePageviewInitialized = true;

    if (typeof window.fetch !== 'function') return;

    var targets = [];
    var article = createArticleTarget();
    if (article) targets.push(article);
    targets = targets.concat(createFooterTargets());
    if (!targets.length) return;

    var canIncrement = isValidHost() && !isDoNotTrack();
    var hasSiteUV = targets.some(function (target) { return target.key === 'site-uv'; });
    var incrementUV = canIncrement && hasSiteUV && shouldCountUV();
    var increments = [];
    var reads = [];

    targets.forEach(function (target) {
      if (!canIncrement) {
        reads.push(target);
      } else if (target.key === 'site-uv' && !incrementUV) {
        reads.push(target);
      } else {
        increments.push(target);
      }
    });

    var counts = {};

    await Promise.all(increments.map(async function (target) {
      try {
        var count = await incrementCount(target.path);
        if (count === null) throw new Error('No count returned');
        counts[target.key] = count;
        if (target.key === 'site-uv') markUV();
      } catch (e) {
        // Fall back to a read below; the blog must keep working if counting fails.
        reads.push(target);
      }
    }));

    await Promise.all(reads.map(async function (target) {
      try {
        var count = await readCount(target.path);
        if (count !== null) counts[target.key] = count;
      } catch (e) {
        // Keep the element hidden when Waline is unavailable.
      }
    }));

    targets.forEach(function (target) {
      if (Object.prototype.hasOwnProperty.call(counts, target.key)) {
        render(target, counts[target.key]);
      }
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
