/* ==========================================================================
   АЛЛЁ ГАРАЖ! — пошаговая запись
   ========================================================================== */
(function () {
  'use strict';

  var wizardRoot = document.querySelector('[data-wizard]');
  if (!wizardRoot) return;

  var cfg = (window.ALLYO && window.ALLYO.booking) || {};
  var contacts = window.ALLYO || {};
  var form = document.querySelector('[data-booking-form]');
  var panels = Array.prototype.slice.call(document.querySelectorAll('[data-panel]'));
  var stepEls = Array.prototype.slice.call(document.querySelectorAll('.wizard__step'));
  var nextBtn = document.querySelector('[data-next]');
  var backBtn = document.querySelector('[data-back]');
  var submitBtn = document.querySelector('[data-submit]');
  var statusEl = document.querySelector('[data-status]');
  var bookingSection = document.querySelector('.booking');
  var successEl = document.querySelector('[data-success]');

  var SERVICE_DEFAULT = 'diagnostika';
  var state = {
    service: SERVICE_DEFAULT,
    car: { model: '', year: '', engine: '', mileage: '', oil: '', comment: '', symptoms: [] },
    date: '',
    time: '',
    name: '',
    phone: '',
    contactMethod: 'Звонок',
    consent: false
  };
  var current = 0;
  var submitted = false;
  var serverBusy = null; // null — данных с сервера нет, массив — реальная занятость

  var MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  var MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'май', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  var WEEKDAYS = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];

  function $(sel, ctx) { return (ctx || document).querySelector(sel); }
  function $$(sel, ctx) { return Array.prototype.slice.call((ctx || document).querySelectorAll(sel)); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function digits(v) { return String(v).replace(/\D/g, ''); }

  /* ---------- Даты ---------- */
  function dayKey(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function parseKey(key) {
    var p = key.split('-');
    return new Date(+p[0], +p[1] - 1, +p[2]);
  }
  function addDays(d, n) {
    var x = new Date(d.getTime());
    x.setDate(x.getDate() + n);
    return x;
  }
  function formatDate(key) {
    if (!key) return 'не выбрана';
    var d = parseKey(key);
    return d.getDate() + ' ' + MONTHS[d.getMonth()] + ', ' + WEEKDAYS[d.getDay()];
  }

  /* ---------- Услуга ---------- */
  function selectedService() {
    return $('input[name="service"]:checked', form);
  }
  function serviceData() {
    var input = selectedService();
    return {
      value: input ? input.value : SERVICE_DEFAULT,
      title: input ? input.getAttribute('data-title') : 'Диагностика масложора',
      time: input ? input.getAttribute('data-time') : '40–60 минут',
      price: input ? input.getAttribute('data-price') : '1 500 ₽',
      duration: input ? parseInt(input.getAttribute('data-duration'), 10) || 60 : 60
    };
  }

  /* ---------- Сводка ---------- */
  function carLabel() {
    var bits = [];
    if (state.car.model) bits.push(state.car.model);
    if (state.car.year) bits.push(state.car.year + ' г.');
    return bits.length ? bits.join(', ') : '—';
  }

  function renderSummary() {
    var s = serviceData();
    $$('[data-summary-service]').forEach(function (el) { el.textContent = s.title; });
    $$('[data-summary-meta]').forEach(function (el) { el.textContent = s.time + ' · ' + s.price; });
    $$('[data-summary-price]').forEach(function (el) { el.textContent = s.price; });
    $$('[data-summary-date]').forEach(function (el) { el.textContent = state.date ? formatDate(state.date) : 'не выбрана'; });
    $$('[data-summary-time]').forEach(function (el) { el.textContent = state.time || '—'; });
    $$('[data-summary-car]').forEach(function (el) { el.textContent = carLabel(); });
    $$('[data-total]').forEach(function (el) { el.textContent = s.price; });

    var tag = $('[data-summary-tag]');
    if (tag) {
      var ready = state.date && state.time && state.name && digits(state.phone).length === 11 && state.consent;
      tag.textContent = ready ? 'готова' : (state.date && state.time ? 'выбрано время' : 'черновик');
      tag.className = 'tag ' + (ready ? 'tag--ok' : 'tag--warn');
    }
  }

  /* ---------- Шаги ---------- */
  function showStep(index, focus) {
    if (index < 0 || index > panels.length - 1) return;
    current = index;

    panels.forEach(function (panel, i) {
      panel.classList.toggle('is-active', i === index);
    });

    stepEls.forEach(function (el, i) {
      el.classList.toggle('is-active', i === index);
      el.classList.toggle('is-done', i < index);
      var btn = $('button', el);
      if (btn) {
        btn.disabled = i > index;
        btn.tabIndex = i <= index ? 0 : -1;
      }
      if (i === index) el.setAttribute('aria-current', 'step');
      else el.removeAttribute('aria-current');
    });

    if (backBtn) backBtn.hidden = index === 0;
    if (nextBtn) nextBtn.hidden = index === panels.length - 1;
    if (submitBtn) submitBtn.hidden = index !== panels.length - 1;
    setStatus('');

    if (index === 2) prepareDates();

    if (focus) {
      var title = $('.wizard__title', panels[index]);
      if (title) title.focus({ preventScroll: true });
      var top = wizardRoot.getBoundingClientRect().top;
      if (top < 0) wizardRoot.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
    renderSummary();
  }

  function setStatus(text, isError) {
    if (!statusEl) return;
    statusEl.textContent = text || '';
    statusEl.classList.toggle('is-error', !!isError);
  }

  /* ---------- Ошибки ---------- */
  function fieldWrap(name) {
    var err = document.querySelector('[data-field-error="' + name + '"]');
    if (err) {
      var field = err.closest('.field');
      if (field) return field;
    }
    if (name === 'consent') return document.querySelector('.consent');
    return null;
  }

  function markInvalid(name) {
    var wrap = fieldWrap(name);
    if (wrap) wrap.classList.add('is-invalid');
    var err = document.querySelector('[data-field-error="' + name + '"]');
    if (err) err.classList.add('is-visible');
    var input = document.querySelector('[data-field="' + name + '"]');
    if (input) input.setAttribute('aria-invalid', 'true');
  }

  function clearInvalid(name) {
    var wrap = fieldWrap(name);
    if (wrap) wrap.classList.remove('is-invalid');
    var err = document.querySelector('[data-field-error="' + name + '"]');
    if (err) err.classList.remove('is-visible');
    var input = document.querySelector('[data-field="' + name + '"]');
    if (input) input.removeAttribute('aria-invalid');
  }

  function clearPanelErrors(index) {
    var panel = panels[index];
    $$('.field.is-invalid', panel).forEach(function (el) { el.classList.remove('is-invalid'); });
    $$('.field-error', panel).forEach(function (el) { el.classList.remove('is-visible'); });
    $$('[data-error]', panel).forEach(function (el) { el.classList.remove('is-visible'); el.textContent = ''; });
    $$('[aria-invalid]', panel).forEach(function (el) { el.removeAttribute('aria-invalid'); });
    var consent = $('.consent', panel);
    if (consent) consent.classList.remove('is-invalid');
  }

  function panelError(index, text) {
    var box = document.querySelector('[data-error="' + panels[index].getAttribute('data-panel') + '"]');
    if (box) {
      box.textContent = text;
      box.classList.add('is-visible');
    }
    setStatus(text, true);
  }

  /* ---------- Валидация ---------- */
  function validateStep(index) {
    clearPanelErrors(index);

    if (index === 0) {
      if (!selectedService()) {
        panelError(0, 'Выберите услугу — или консультацию, если не уверены.');
        return false;
      }
      return true;
    }

    if (index === 1) {
      var model = $('[data-field="model"]', form);
      if (!model.value.trim() || model.value.trim().length < 2) {
        markInvalid('model');
        panelError(1, 'Укажите марку и модель — хотя бы примерно.');
        model.focus();
        return false;
      }
      return true;
    }

    if (index === 2) {
      if (!state.date) {
        markInvalid('date');
        panelError(2, 'Выберите дату визита.');
        return false;
      }
      if (!state.time) {
        markInvalid('time');
        panelError(2, 'Выберите время — или позвоните, если ни один слот не подходит.');
        return false;
      }
      return true;
    }

    if (index === 3) {
      var name = $('[data-field="name"]', form);
      var phone = $('[data-field="phone"]', form);
      var ok = true;
      if (!name.value.trim() || name.value.trim().length < 2) {
        markInvalid('name');
        ok = false;
      }
      if (digits(phone.value).length !== 11) {
        markInvalid('phone');
        ok = false;
      }
      if (!state.consent) {
        markInvalid('consent');
        var consent = $('.consent', form);
        if (consent) consent.classList.add('is-invalid');
        ok = false;
      }
      if (!ok) {
        panelError(3, 'Проверьте имя, телефон и согласие — без них заявку не принять.');
        if (digits(phone.value).length !== 11) phone.focus();
        else if (!name.value.trim()) name.focus();
        return false;
      }
      return true;
    }
    return true;
  }

  /* ---------- Даты и слоты ---------- */
  var datesEl = $('[data-dates]');
  var slotsEl = $('[data-slots]');
  var availableDates = [];

  function isClosed(date) {
    var closed = cfg.closedDays || [0, 6];
    return closed.indexOf(date.getDay()) !== -1;
  }

  function slotBusy(dateKey, time) {
    if (Array.isArray(serverBusy)) return serverBusy.indexOf(time) !== -1;
    if (!cfg.demoBusy) return false;
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    if (dateKey === dayKey(today)) {
      var now = new Date();
      var parts = time.split(':');
      var minutes = +parts[0] * 60 + +parts[1];
      if (minutes <= now.getHours() * 60 + now.getMinutes() + 60) return true;
    }
    var str = dateKey + '|' + time;
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) % 5 === 0;
  }

  function buildDates() {
    if (availableDates.length) return;
    var today = new Date();
    today.setHours(0, 0, 0, 0);
    var horizon = cfg.horizonDays || 21;
    for (var i = 0; i < horizon; i++) {
      var d = addDays(today, i);
      if (isClosed(d)) continue;
      var key = dayKey(d);
      var slots = cfg.slots || [];
      var free = slots.some(function (t) { return !slotBusy(key, t); });
      if (!free) continue;
      availableDates.push(key);
      if (availableDates.length >= 16) break;
    }
  }

  function prepareDates() {
    buildDates();
    renderDates();
    if (!state.date && availableDates.length) {
      selectDate(availableDates[0], false);
    } else {
      renderSlots();
    }
  }

  function renderDates() {
    if (!datesEl) return;
    datesEl.innerHTML = availableDates.map(function (key) {
      var d = parseKey(key);
      var active = key === state.date;
      return '<button type="button" class="date' + (active ? ' is-active' : '') + '" data-date="' + key + '"' +
        ' aria-pressed="' + active + '" aria-label="' + formatDate(key) + '">' +
        '<span>' + WEEKDAYS[d.getDay()] + '</span>' +
        '<strong>' + pad(d.getDate()) + '</strong>' +
        '<small>' + MONTHS_SHORT[d.getMonth()] + '</small>' +
        '</button>';
    }).join('');
  }

  function renderSlots() {
    if (!slotsEl) return;
    var times = cfg.slots || [];
    var anyFree = false;
    var html = times.map(function (t) {
      var busy = !state.date || slotBusy(state.date, t);
      if (!busy) anyFree = true;
      var active = state.time === t && !busy;
      return '<button type="button" class="slot' + (active ? ' is-active' : '') + '" data-time="' + t + '"' +
        (busy ? ' disabled title="Занято"' : '') + ' aria-pressed="' + active + '">' + t + '</button>';
    }).join('');
    if (!anyFree && times.length) {
      html += '<p class="slots-note">' + (state.date ? 'На этот день всё занято — выберите другую дату или позвоните.' : 'Выберите дату — покажем свободное время.') + '</p>';
    }
    slotsEl.innerHTML = html;
  }

  function selectDate(key, rerender) {
    state.date = key;
    state.time = '';
    serverBusy = null;
    if (datesEl) {
      $$('.date', datesEl).forEach(function (btn) {
        var active = btn.getAttribute('data-date') === key;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
    }
    clearInvalid('date');
    clearInvalid('time');
    var err = document.querySelector('[data-field-error="date"]');
    if (err) err.classList.remove('is-visible');
    renderSlots();
    renderSummary();
    loadServerSlots(key);
    if (rerender) {
      var panel = panels[2];
      clearPanelErrors(2);
    }
  }

  function selectTime(time) {
    state.time = time;
    $$('.slot', slotsEl).forEach(function (btn) {
      var active = btn.getAttribute('data-time') === time;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    clearInvalid('time');
    renderSummary();
  }

  function loadServerSlots(date) {
    if (!date || !cfg.endpoint || !/^https?:/.test(window.location.protocol)) return;
    var base = cfg.endpoint.replace(/\/booking\/?$/, '');
    fetch(base + '/slots?date=' + encodeURIComponent(date), { headers: { 'Accept': 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (data) {
        if (!data || !data.ok || state.date !== date) return;
        serverBusy = Array.isArray(data.busy) ? data.busy : [];
        if (state.time && serverBusy.indexOf(state.time) !== -1) state.time = '';
        renderSlots();
        renderSummary();
      })
      .catch(function () { /* остаёмся на демо-занятости */ });
  }

  if (datesEl) {
    datesEl.addEventListener('click', function (e) {
      var btn = e.target.closest('.date');
      if (!btn || btn.disabled) return;
      selectDate(btn.getAttribute('data-date'), true);
    });
  }
  if (slotsEl) {
    slotsEl.addEventListener('click', function (e) {
      var btn = e.target.closest('.slot');
      if (!btn || btn.disabled) return;
      selectTime(btn.getAttribute('data-time'));
      clearPanelErrors(2);
      setStatus('');
    });
  }

  /* ---------- Поля ---------- */
  function syncCar() {
    var model = $('[data-field="model"]', form);
    var year = $('[data-field="year"]', form);
    var engine = $('[data-field="engine"]', form);
    var mileage = $('[data-field="mileage"]', form);
    var oil = $('[data-field="oil"]', form);
    var comment = $('[data-field="comment"]', form);
    state.car.model = model ? model.value.trim() : '';
    state.car.year = year ? year.value : '';
    state.car.engine = engine ? engine.value : '';
    state.car.mileage = mileage ? mileage.value : '';
    state.car.oil = oil ? oil.value : '';
    state.car.comment = comment ? comment.value.trim() : '';
    state.car.symptoms = $$('input[name="symptoms"]:checked', form).map(function (i) { return i.value; });
    if (state.car.model.length >= 2) clearInvalid('model');
    renderSummary();
  }

  if (form) {
    form.addEventListener('input', function (e) {
      var field = e.target.getAttribute && e.target.getAttribute('data-field');
      if (field === 'phone') {
        e.target.value = formatPhone(e.target.value);
        state.phone = e.target.value;
        if (digits(e.target.value).length === 11) clearInvalid('phone');
      } else if (field === 'name') {
        state.name = e.target.value.trim();
        if (state.name.length >= 2) clearInvalid('name');
      } else if (field === 'consent') {
        state.consent = e.target.checked;
        if (state.consent) {
          clearInvalid('consent');
          var c = $('.consent', form);
          if (c) c.classList.remove('is-invalid');
        }
      }
      syncCar();
    });

    form.addEventListener('change', function (e) {
      if (e.target.name === 'contactMethod') {
        state.contactMethod = e.target.value;
      }
      if (e.target.name === 'symptoms') syncCar();
      if (e.target.name === 'consent') {
        state.consent = e.target.checked;
        if (state.consent) clearInvalid('consent');
      }
      renderSummary();
    });

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (current < panels.length - 1) {
        if (validateStep(current)) showStep(current + 1, true);
        return;
      }
      submitForm();
    });
  }

  function formatPhone(raw) {
    var d = digits(raw);
    if (!d) return '';
    if (d[0] === '8') d = '7' + d.slice(1);
    if (d[0] !== '7') d = '7' + d;
    d = d.slice(0, 11);
    var out = '+7';
    if (d.length > 1) out += ' (' + d.slice(1, 4);
    if (d.length >= 5) out += ') ' + d.slice(4, 7);
    if (d.length >= 8) out += '-' + d.slice(7, 9);
    if (d.length >= 10) out += '-' + d.slice(9, 11);
    return out;
  }

  /* ---------- Навигация ---------- */
  if (nextBtn) {
    nextBtn.addEventListener('click', function () {
      if (validateStep(current)) showStep(current + 1, true);
    });
  }
  if (backBtn) {
    backBtn.addEventListener('click', function () {
      showStep(current - 1, true);
    });
  }
  stepEls.forEach(function (el, i) {
    var btn = $('button', el);
    if (!btn) return;
    btn.addEventListener('click', function () {
      if (i <= current) showStep(i, true);
    });
  });

  /* ---------- Автозаполнение из калькулятора ---------- */
  function prefillFromCalc() {
    var params = new URLSearchParams(window.location.search);
    var service = params.get('service');
    var fromCalc = params.get('from') === 'calc';

    if (service) {
      var input = $('input[name="service"][value="' + service + '"]', form);
      if (input) input.checked = true;
    }

    var calc = null;
    try { calc = JSON.parse(sessionStorage.getItem('allyo_calc') || 'null'); } catch (e) { calc = null; }
    if (!calc) {
      if (params.get('oil')) calc = { oil: parseFloat(params.get('oil')), engine: params.get('engine'), mileage: params.get('mileage') };
      else if (fromCalc) calc = {};
    }

    if (calc && typeof calc.oil === 'number') {
      var oil = calc.oil;
      var val = oil <= 0.4 ? '0-0.5' : oil <= 1 ? '0.5-1' : oil <= 2 ? '1-2' : '2+';
      var oilSel = $('[data-field="oil"]', form);
      if (oilSel) oilSel.value = val;
    }
    if (calc && calc.engine) {
      var eng = $('[data-field="engine"]', form);
      if (eng && ['atmo', 'turbo', 'diesel'].indexOf(calc.engine) !== -1) eng.value = calc.engine;
    }
    if (calc && calc.mileage) {
      var mil = $('[data-field="mileage"]', form);
      var map = { low: '80', mid: '150', high: '250' };
      if (mil && map[calc.mileage]) mil.value = map[calc.mileage];
    }
    syncCar();
    if (fromCalc) setStatus('Данные из калькулятора подставлены — проверьте и дополните.');
  }

  /* ---------- Сохранение ---------- */
  function makeId() {
    var d = new Date();
    var rand = Math.floor(100 + Math.random() * 900);
    return 'AG-' + String(d.getFullYear()).slice(2) + pad(d.getMonth() + 1) + pad(d.getDate()) + '-' + rand;
  }

  function saveLocal(payload, id, delivered) {
    try {
      var key = 'allyo_bookings';
      var arr = JSON.parse(localStorage.getItem(key) || '[]');
      if (!Array.isArray(arr)) arr = [];
      arr.unshift({
        id: id,
        createdAt: new Date().toISOString(),
        delivered: !!delivered,
        service: payload.serviceTitle,
        date: payload.date,
        time: payload.time,
        car: payload.car.model,
        name: payload.name,
        phone: payload.phone,
        price: payload.price
      });
      localStorage.setItem(key, JSON.stringify(arr.slice(0, 50)));
    } catch (e) { /* приватный режим — просто пропускаем */ }
  }

  function waText(payload, id) {
    var lines = [
      'Здравствуйте! Заявка с сайта «Аллё Гараж!».',
      'Номер: ' + id,
      'Услуга: ' + payload.serviceTitle,
      'Дата: ' + formatDate(payload.date),
      'Время: ' + payload.time,
      'Авто: ' + payload.car.model + (payload.car.year ? ', ' + payload.car.year : '') +
        (payload.car.engine ? ', ' + ({ atmo: 'атмо', turbo: 'турбо', diesel: 'дизель', hybrid: 'гибрид' }[payload.car.engine] || payload.car.engine) : '') +
        (payload.car.mileage ? ', ' + payload.car.mileage + ' тыс. км' : ''),
      'Имя: ' + payload.name,
      'Телефон: ' + payload.phone
    ];
    if (payload.comment) lines.push('Комментарий: ' + payload.comment);
    return lines.join('\n');
  }

  function icsDate(d) {
    return d.getUTCFullYear() + pad(d.getUTCMonth() + 1) + pad(d.getUTCDate()) + 'T' +
      pad(d.getUTCHours()) + pad(d.getUTCMinutes()) + '00Z';
  }

  function downloadICS(payload) {
    var start = new Date(payload.date + 'T' + payload.time + ':00');
    var end = new Date(start.getTime() + (payload.duration || 60) * 60000);
    var text = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Allyo Garage//Booking//RU',
      'CALSCALE:GREGORIAN',
      'BEGIN:VEVENT',
      'UID:' + payload.id + '@allyo-garage.ru',
      'DTSTAMP:' + icsDate(new Date()),
      'DTSTART:' + icsDate(start),
      'DTEND:' + icsDate(end),
      'SUMMARY:' + 'Аллё Гараж! — ' + payload.serviceTitle,
      'LOCATION:Нижний Новгород, ул. Родионова, 190Б к1',
      'DESCRIPTION:' + ('Заявка ' + payload.id + '. Телефон: ' + contacts.phone),
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n');
    var blob = new Blob([text], { type: 'text/calendar;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'allyo-garage-' + payload.date + '.ics';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function showSuccess(payload, id, delivered) {
    if (!successEl || !bookingSection) return;
    bookingSection.classList.add('is-success');
    successEl.hidden = false;

    var title = $('[data-success-title]', successEl);
    var lead = $('[data-success-lead]', successEl);
    if (title) title.innerHTML = delivered ? 'Заявка <em>принята</em>' : 'Заявка <em>сформирована</em>';
    if (lead) {
      lead.innerHTML = delivered
        ? 'Номер заявки <strong>' + id + '</strong>. Мастер свяжется с вами в течение 15 минут в рабочее время.'
        : 'Номер заявки <strong>' + id + '</strong>. Заявка сохранена на этом устройстве — отправьте её мастеру в WhatsApp, чтобы он увидел её сразу.';
    }

    $$('[data-success-id]', successEl).forEach(function (el) { el.textContent = id; });
    $$('[data-success-service]', successEl).forEach(function (el) { el.textContent = payload.serviceTitle; });
    $$('[data-success-when]', successEl).forEach(function (el) { el.textContent = formatDate(payload.date) + ', ' + payload.time; });
    $$('[data-success-car]', successEl).forEach(function (el) { el.textContent = carLabel(); });
    $$('[data-success-price]', successEl).forEach(function (el) { el.textContent = payload.price; });

    var note = $('[data-success-note]', successEl);
    if (note) {
      note.textContent = delivered
        ? 'Если планы изменятся — просто позвоните, перенесём.'
        : 'Если WhatsApp не открылся — позвоните мастеру: ' + contacts.phone;
    }

    var wa = $('[data-success-wa]', successEl);
    if (wa) {
      wa.href = 'https://wa.me/' + contacts.whatsapp + '?text=' + encodeURIComponent(waText(payload, id));
    }

    var cal = $('[data-success-cal]', successEl);
    if (cal) {
      cal.addEventListener('click', function (e) {
        e.preventDefault();
        downloadICS(payload);
      });
    }

    var st = $('.success__title', successEl);
    if (st) {
      st.setAttribute('tabindex', '-1');
      st.focus({ preventScroll: true });
    }

    window.scrollTo({ top: bookingSection.offsetTop - 90, behavior: 'smooth' });
  }

  /* ---------- Отправка ---------- */
  function collect() {
    var s = serviceData();
    var nameInput = $('[data-field="name"]', form);
    var phoneInput = $('[data-field="phone"]', form);
    var consentInput = $('[data-field="consent"]', form);
    return {
      service: s.value,
      serviceTitle: s.title,
      price: s.price,
      duration: s.duration,
      date: state.date,
      time: state.time,
      car: {
        model: state.car.model,
        year: state.car.year,
        engine: state.car.engine,
        mileage: state.car.mileage,
        oil: state.car.oil,
        symptoms: state.car.symptoms
      },
      comment: state.car.comment,
      name: nameInput ? nameInput.value.trim() : state.name,
      phone: phoneInput ? phoneInput.value : state.phone,
      contactMethod: state.contactMethod,
      consent: consentInput ? consentInput.checked : state.consent,
      source: 'site'
    };
  }

  function submitForm() {
    if (submitted) return;
    if (!validateStep(3)) return;

    var payload = collect();
    var id = makeId();
    payload.id = id;

    submitted = true;
    setStatus('Отправляем заявку…', false);
    if (submitBtn) submitBtn.disabled = true;

    var endpoint = cfg.endpoint || '';
    var canFetch = endpoint && /^https?:/.test(window.location.protocol);

    function finish(delivered) {
      saveLocal(payload, id, delivered);
      setStatus('');
      if (submitBtn) submitBtn.disabled = false;
      showSuccess(payload, id, delivered);
      submitted = false;
    }

    if (!canFetch) {
      setTimeout(function () { finish(false); }, 500);
      return;
    }

    var controller = new AbortController();
    var timer = setTimeout(function () { controller.abort(); }, 9000);

    fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (res.status === 409) {
          var busy = new Error(data.error || 'Это время только что заняли. Выберите другое.');
          busy.busy = true;
          throw busy;
        }
        if (res.status === 422) {
          var invalid = new Error(data.error || 'Проверьте поля заявки.');
          invalid.validation = true;
          throw invalid;
        }
        if (!res.ok || !data.ok) throw new Error(data.error || 'request failed');
        if (data.id) id = data.id;
        return data;
      });
    }).then(function () {
      clearTimeout(timer);
      finish(true);
    }).catch(function (err) {
      clearTimeout(timer);
      submitted = false;
      if (submitBtn) submitBtn.disabled = false;

      if (err && err.busy) {
        state.time = '';
        serverBusy = null;
        showStep(2, true);
        loadServerSlots(state.date);
        setStatus(err.message, true);
        return;
      }
      if (err && err.validation) {
        showStep(3, true);
        setStatus(err.message, true);
        return;
      }
      finish(false);
    });
  }

  /* ---------- Инициализация ---------- */
  function init() {
    showStep(0, false);
    prefillFromCalc();
    renderSummary();
  }

  init();
})();
