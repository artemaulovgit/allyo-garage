/* ==========================================================================
   АЛЛЁ ГАРАЖ! — интерфейс: меню, шкала, калькулятор, протокол, FAQ
   ========================================================================== */
(function () {
  'use strict';

  var $ = function (sel, ctx) { return (ctx || document).querySelector(sel); };
  var $$ = function (sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); };
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var noanim = reduced || /[?&]noanim=1/.test(window.location.search);

  var fmt = function (n) { return String(n).replace('.', ','); };

  /* ---------- Год ---------- */
  $$('[data-year]').forEach(function (el) { el.textContent = new Date().getFullYear(); });

  /* ---------- Шапка, прогресс ---------- */
  var header = $('[data-header]');
  var progress = $('[data-progress]');
  var ticking = false;

  function onScroll() {
    var y = window.scrollY || window.pageYOffset;
    if (header) header.classList.toggle('is-scrolled', y > 8);
    if (progress) {
      var max = document.documentElement.scrollHeight - window.innerHeight;
      progress.style.width = (max > 0 ? Math.min(100, (y / max) * 100) : 0) + '%';
    }
    ticking = false;
  }
  window.addEventListener('scroll', function () {
    if (!ticking) {
      ticking = true;
      window.requestAnimationFrame(onScroll);
    }
  }, { passive: true });
  onScroll();

  /* ---------- Мобильное меню ---------- */
  var burger = $('[data-burger]');
  var nav = $('#nav');

  function setMenu(open) {
    document.body.classList.toggle('menu-open', open);
    if (burger) {
      burger.setAttribute('aria-expanded', String(open));
      burger.setAttribute('aria-label', open ? 'Закрыть меню' : 'Открыть меню');
    }
    if (open) {
      var first = $('a', nav);
      if (first) first.focus({ preventScroll: true });
    }
  }

  if (burger && nav) {
    burger.addEventListener('click', function () {
      setMenu(!document.body.classList.contains('menu-open'));
    });

    $$('a', nav).forEach(function (link) {
      link.addEventListener('click', function () { setMenu(false); });
    });

    document.addEventListener('keydown', function (e) {
      if (!document.body.classList.contains('menu-open')) return;
      if (e.key === 'Escape') { setMenu(false); burger.focus(); }
      if (e.key === 'Tab') {
        var items = $$('a, button', nav).filter(function (el) { return el.offsetParent !== null; });
        if (!items.length) return;
        var first = items[0], last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    });

    window.addEventListener('resize', function () {
      if (window.innerWidth > 900) setMenu(false);
    });
  }

  /* ---------- Появление блоков ---------- */
  if (!noanim && 'IntersectionObserver' in window) {
    var revealTargets = $$('.section-head, .symptom, .cause, .honest, .calc, .step, .compare__card, .protocol, .result-notes > div, .price, .principle, .faq__item, .contact__card, .contact__cta, .paper-head, .pao, .trust__rating, .principles');
    revealTargets.forEach(function (el, i) {
      el.classList.add('reveal');
      if (!el.style.getPropertyValue('--d')) {
        el.style.setProperty('--d', String(i % 5));
      }
    });

    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-in');
          io.unobserve(entry.target);
        }
      });
    }, { rootMargin: '0px 0px -6% 0px', threshold: 0.06 });

    revealTargets.forEach(function (el) { io.observe(el); });
  }

  /* ---------- Шкала в hero ---------- */
  var gauge = $('[data-gauge]');
  if (gauge) {
    var MAX = 2.5, CX = 160, CY = 140, R = 118, START = 150, SWEEP = 240;
    var range = $('[data-hero-range]');
    var zones = $('[data-gauge-zones]');
    var ticks = $('[data-gauge-ticks]');
    var needle = $('[data-gauge-needle]');
    var tag = $('[data-hero-tag]');
    var text = $('[data-hero-text]');
    var verdictBox = $('.console__verdict');

    var polar = function (cx, cy, r, deg) {
      var a = deg * Math.PI / 180;
      return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    };
    var arc = function (cx, cy, r, a0, a1) {
      var p0 = polar(cx, cy, r, a0), p1 = polar(cx, cy, r, a1);
      var large = (a1 - a0) > 180 ? 1 : 0;
      return 'M' + p0[0].toFixed(2) + ' ' + p0[1].toFixed(2) +
        ' A' + r + ' ' + r + ' 0 ' + large + ' 1 ' + p1[0].toFixed(2) + ' ' + p1[1].toFixed(2);
    };

    var zoneData = [
      { from: 0, to: 0.4, color: '#8fe02e' },
      { from: 0.4, to: 1.0, color: '#ffb03a' },
      { from: 1.0, to: MAX, color: '#ff5a47' }
    ];

    zones.innerHTML = zoneData.map(function (z) {
      var a0 = START + (z.from / MAX) * SWEEP + 1.2;
      var a1 = START + (z.to / MAX) * SWEEP - 1.2;
      return '<path d="' + arc(CX, CY, R, a0, a1) + '" fill="none" stroke="' + z.color + '" stroke-width="10" stroke-linecap="round" opacity=".9"/>';
    }).join('');

    var tickMarkup = '';
    for (var i = 0; i <= 10; i++) {
      var v = (i / 10) * MAX;
      var a = START + (v / MAX) * SWEEP;
      var outer = polar(CX, CY, 106, a);
      var inner = polar(CX, CY, 97, a);
      var major = i % 2 === 0;
      tickMarkup += '<line x1="' + inner[0].toFixed(2) + '" y1="' + inner[1].toFixed(2) + '" x2="' + outer[0].toFixed(2) + '" y2="' + outer[1].toFixed(2) + '"' + (major ? ' class="is-major"' : '') + '/>';
    }
    // дублируем тики внутрь дуги, чтобы шкала читалась
    ticks.innerHTML = tickMarkup;

    var verdicts = [
      { max: 0.4, tag: 'норма', cls: 'tag--ok', box: '', text: 'Расход в норме. Если он вырос относительно прошлого интервала — всё равно проверьте.' },
      { max: 1.0, tag: 'повышенный', cls: 'tag--warn', box: '', text: 'Вероятно залегание колец или забитая вентиляция картера. Точный ответ даст диагностика.' },
      { max: 99, tag: 'критический', cls: 'tag--bad', box: 'is-bad', text: 'Масло уходит быстро. Нужна диагностика, а не очередная канистра на долив.' }
    ];

    function heroUpdate(value) {
      var v = Math.max(0, Math.min(MAX, value));
      if (range) range.value = v;
      var angle = START + (v / MAX) * SWEEP + 90;
      if (needle) needle.style.transform = 'rotate(' + angle.toFixed(2) + 'deg)';
      $$('[data-hero-value]').forEach(function (el) { el.textContent = fmt(v.toFixed(1)); });

      var state = verdicts.find(function (s) { return v <= s.max; }) || verdicts[2];
      if (tag) {
        tag.textContent = state.tag;
        tag.className = 'tag ' + state.cls;
      }
      if (text) text.textContent = state.text;
      if (verdictBox) {
        verdictBox.classList.remove('is-ok', 'is-bad');
        if (state.cls === 'tag--ok') verdictBox.classList.add('is-ok');
        if (state.cls === 'tag--bad') verdictBox.classList.add('is-bad');
      }
    }

    if (range) {
      range.addEventListener('input', function () { heroUpdate(parseFloat(range.value)); });
      heroUpdate(parseFloat(range.value) || 0.8);
    }
  }

  /* ---------- Калькулятор ---------- */
  var calc = $('[data-calc]');
  if (calc) {
    var oilInput = $('[data-calc-oil]');
    var oilOut = $('#calc-oil-out');
    var cTag = $('[data-calc-tag]');
    var cVerdict = $('[data-calc-verdict]');
    var cCause = $('[data-calc-cause]');
    var cPlan = $('[data-calc-plan]');
    var cPrice = $('[data-calc-price]');
    var cMarker = $('[data-calc-marker]');
    var cCta = $('[data-calc-cta]');

    var engineLimits = {
      atmo: { norm: 0.4, high: 1.0, label: 'атмосферного' },
      turbo: { norm: 0.6, high: 1.5, label: 'турбомотора' },
      diesel: { norm: 0.5, high: 1.25, label: 'дизеля' }
    };

    function calcState() {
      var engine = ($('input[name="engine"]:checked', calc) || {}).value || 'atmo';
      var mileage = ($('input[name="mileage"]:checked', calc) || {}).value || 'mid';
      return { oil: parseFloat(oilInput.value), engine: engine, mileage: mileage };
    }

    function calcRender() {
      var s = calcState();
      var lim = engineLimits[s.engine];
      var v = s.oil;
      var tagText, tagCls, verdict, cause, plan, price;

      if (v <= lim.norm) {
        tagText = 'норма'; tagCls = 'tag--ok';
        verdict = 'Расход в пределах нормы для ' + lim.label;
        cause = 'Нагар может быть, но критичного расхода пока нет';
        if (s.mileage === 'low') {
          plan = 'ПАО-масло и правильный интервал';
          price = 'от 2 500 ₽ + масло';
        } else {
          plan = 'Водородинг + ПАО-масло для профилактики';
          price = 'от 3 000 ₽';
        }
      } else if (v <= lim.high) {
        tagText = 'повышенный'; tagCls = 'tag--warn';
        verdict = 'Расход выше нормы для ' + lim.label;
        cause = 'Залегание колец, забитая ВКГ или колпачки';
        plan = 'Диагностика + водородная раскоксовка';
        price = 'от 6 000 ₽';
      } else {
        tagText = 'критический'; tagCls = 'tag--bad';
        verdict = 'Критический расход масла';
        if (s.mileage === 'high') {
          cause = 'Вероятен износ ЦПГ, задиры или кольца';
          plan = 'Сначала диагностика: раскоксовка — только по показаниям';
          price = 'от 1 500 ₽';
        } else {
          cause = 'Сильное залегание колец, ВКГ или турбина';
          plan = 'Диагностика + раскоксовка + контроль через 1 000 км';
          price = 'от 6 000 ₽';
        }
      }

      if (oilOut) oilOut.textContent = fmt(v.toFixed(1)) + ' л / 1 000 км';
      if (cTag) { cTag.textContent = tagText; cTag.className = 'tag ' + tagCls; }
      if (cVerdict) cVerdict.textContent = verdict;
      if (cCause) cCause.textContent = cause;
      if (cPlan) cPlan.textContent = plan;
      if (cPrice) cPrice.textContent = price;
      if (cMarker) cMarker.style.left = Math.max(2, Math.min(98, (v / 3) * 100)) + '%';

      var params = new URLSearchParams({ service: 'diagnostika', oil: String(v), engine: s.engine, mileage: s.mileage, from: 'calc' });
      if (cCta) cCta.href = 'booking.html?' + params.toString();
      try { sessionStorage.setItem('allyo_calc', JSON.stringify(s)); } catch (e) { /* noop */ }
    }

    if (oilInput) {
      oilInput.addEventListener('input', calcRender);
      $$('input[name="engine"], input[name="mileage"]', calc).forEach(function (input) {
        input.addEventListener('change', calcRender);
      });
      if (cCta) {
        cCta.addEventListener('click', function () {
          try { sessionStorage.setItem('allyo_calc', JSON.stringify(calcState())); } catch (e) { /* noop */ }
        });
      }
      calcRender();
    }
  }

  /* ---------- Протокол до / после ---------- */
  var protocol = $('[data-protocol]');
  if (protocol) {
    var pButtons = $$('[data-protocol-btn]', protocol);
    var pValues = $$('[data-before]', protocol);

    function setProtocol(mode) {
      pButtons.forEach(function (btn) {
        var active = btn.getAttribute('data-protocol-btn') === mode;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
      pValues.forEach(function (el) {
        var next = el.getAttribute('data-' + mode);
        if (!next || el.textContent === next) return;
        el.textContent = next;
        el.classList.remove('is-changed');
        void el.offsetWidth;
        el.classList.add('is-changed');
      });
    }

    pButtons.forEach(function (btn) {
      btn.addEventListener('click', function () { setProtocol(btn.getAttribute('data-protocol-btn')); });
    });
  }

  /* ---------- Схема: подсветка причин ---------- */
  var diagram = $('[data-diagram]');
  if (diagram) {
    var markers = $$('.marker', diagram);
    var rows = $$('[data-cause-row]');
    function hot(key) {
      markers.forEach(function (m) { m.classList.toggle('is-hot', m.getAttribute('data-cause') === key); });
      rows.forEach(function (r) { r.classList.toggle('is-hot', r.getAttribute('data-cause-row') === key); });
    }
    function cool() {
      markers.forEach(function (m) { m.classList.remove('is-hot'); });
      rows.forEach(function (r) { r.classList.remove('is-hot'); });
    }
    markers.forEach(function (m) {
      var key = m.getAttribute('data-cause');
      m.addEventListener('mouseenter', function () { hot(key); });
      m.addEventListener('mouseleave', cool);
      m.addEventListener('focus', function () { hot(key); });
      m.addEventListener('blur', cool);
      m.addEventListener('click', function () {
        var row = $('[data-cause-row="' + key + '"]');
        if (row) row.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'center' });
      });
    });
    rows.forEach(function (r) {
      var key = r.getAttribute('data-cause-row');
      r.addEventListener('mouseenter', function () { hot(key); });
      r.addEventListener('mouseleave', cool);
    });
  }

  /* ---------- FAQ ---------- */
  var faq = $('[data-faq]');
  if (faq) {
    var items = $$('.faq__item', faq);

    items.forEach(function (item, i) {
      var btn = $('.faq__q', item);
      var panel = $('.faq__a', item);
      if (!btn || !panel) return;
      var id = 'faq-panel-' + i;
      panel.id = id;
      btn.setAttribute('aria-controls', id);
      btn.addEventListener('click', function () {
        var isOpen = btn.getAttribute('aria-expanded') === 'true';
        items.forEach(function (other) {
          var b = $('.faq__q', other);
          if (!b) return;
          b.setAttribute('aria-expanded', 'false');
          other.classList.remove('is-open');
        });
        if (!isOpen) {
          btn.setAttribute('aria-expanded', 'true');
          item.classList.add('is-open');
        }
      });
    });
  }

  /* ---------- Scroll spy ---------- */
  var navLinks = $$('.nav__link');
  if (navLinks.length && 'IntersectionObserver' in window) {
    var secs = navLinks.map(function (link) {
      var id = (link.getAttribute('href') || '').replace('#', '');
      return id ? document.getElementById(id) : null;
    }).filter(Boolean);

    var spy = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        navLinks.forEach(function (link) {
          link.classList.toggle('is-active', link.getAttribute('href') === '#' + entry.target.id);
        });
      });
    }, { rootMargin: '-45% 0px -50% 0px' });

    secs.forEach(function (s) { spy.observe(s); });
  }
})();
