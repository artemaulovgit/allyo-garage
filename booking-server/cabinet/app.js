(function () {
  'use strict';

  const $ = (sel, ctx) => (ctx || document).querySelector(sel);
  const $$ = (sel, ctx) => Array.prototype.slice.call((ctx || document).querySelectorAll(sel));
  const state = {
    user: null,
    bookings: [],
    masters: [],
    services: [],
    filter: 'all',
    tab: 'bookings',
    period: 'month',
    statsMaster: '',
    activeBooking: null,
    toastTimer: null
  };

  const STATUS_LABEL = { new: 'новая', confirmed: 'в работе', done: 'выполнена', cancelled: 'отменена' };
  const ROLE_LABEL = { owner: 'владелец', master: 'мастер' };

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));

  const money = (n) => new Intl.NumberFormat('ru-RU').format(Number(n) || 0) + ' ₽';
  const plural = (n, forms) => { const a = Math.abs(n) % 100, b = a % 10; if (a > 10 && a < 20) return forms[2]; if (b > 1 && b < 5) return forms[1]; if (b === 1) return forms[0]; return forms[2]; };
  const workWord = (n) => plural(n, ['работа', 'работы', 'работ']);
  const phoneFmt = (v) => {
    const d = String(v || '').replace(/\D/g, '');
    if (d.length !== 11) return v || '';
    return '+7 (' + d.slice(1, 4) + ') ' + d.slice(4, 7) + '-' + d.slice(7, 9) + '-' + d.slice(9, 11);
  };
  const todayKey = () => {
    const p = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Moscow', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date());
    const g = (t) => p.find((x) => x.type === t).value;
    return g('year') + '-' + g('month') + '-' + g('day');
  };
  const fmtDate = (key) => {
    if (!key) return '—';
    const [y, m, d] = String(key).split('-');
    return d + '.' + m + '.' + y;
  };
  const fmtDateTime = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  };

  async function api(path, options) {
    const opts = Object.assign({ credentials: 'same-origin' }, options || {});
    if (opts.body && typeof opts.body !== 'string') {
      opts.headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
      opts.body = JSON.stringify(opts.body);
    }
    const res = await fetch(path, opts);
    let data = {};
    try { data = await res.json(); } catch (e) { /* noop */ }
    if (!res.ok) {
      const err = new Error(data.error || 'Ошибка запроса');
      err.status = res.status;
      err.data = data;
      if (res.status === 401 && state.user) showLogin();
      throw err;
    }
    return data;
  }

  function toast(text, isError) {
    const el = $('#toast');
    el.textContent = text;
    el.classList.toggle('is-error', !!isError);
    el.classList.add('is-visible');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => el.classList.remove('is-visible'), 3200);
  }

  function showError(id, text) {
    const el = $(id);
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('is-visible', !!text);
  }

  /* ---------- Вход ---------- */
  function showLogin() {
    state.user = null;
    $('#app').hidden = true;
    $('#loginScreen').hidden = false;
    $('#loginError').textContent = '';
    setTimeout(() => $('#loginInput').focus(), 30);
  }

  function showApp(user) {
    state.user = user;
    $('#loginScreen').hidden = true;
    $('#app').hidden = false;
    $('#userName').textContent = user.name;
    $('#userRole').textContent = ROLE_LABEL[user.role] || user.role;
    $('#statsTab').hidden = user.role !== 'owner';
  }

  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('#loginSubmit');
    btn.disabled = true;
    showError('#loginError', '');
    try {
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: { login: $('#loginInput').value.trim(), password: $('#passwordInput').value }
      });
      $('#passwordInput').value = '';
      showApp(data.user);
      await loadBookings();
    } catch (err) {
      showError('#loginError', err.message);
    } finally {
      btn.disabled = false;
    }
  });

  $('#logoutBtn').addEventListener('click', async () => {
    try { await api('/api/auth/logout', { method: 'POST' }); } catch (e) { /* noop */ }
    showLogin();
  });

  /* ---------- Заявки ---------- */
  async function loadBookings() {
    try {
      const data = await api('/api/staff/bookings');
      state.bookings = data.bookings || [];
      state.masters = data.masters || [];
      state.services = data.services || [];
      fillMasters();
      renderBookings();
      updateCounts();
    } catch (err) {
      if (err.status !== 401) toast(err.message, true);
    }
  }

  function updateCounts() {
    const counts = { all: state.bookings.length, new: 0, confirmed: 0, done: 0, cancelled: 0 };
    state.bookings.forEach((b) => { counts[b.status] = (counts[b.status] || 0) + 1; });
    $$('[data-count]').forEach((el) => { el.textContent = counts[el.getAttribute('data-count')] || 0; });
  }

  function serviceBase(b) {
    const s = state.services.find((x) => x.title === b.serviceTitle || x.id === b.service);
    return s ? s.base : 0;
  }

  function canComplete(b) {
    if (!state.user || ['done', 'cancelled'].includes(b.status)) return false;
    if (state.user.role === 'owner') return true;
    return !b.masterId || b.masterId === state.user.id;
  }

  function cardHtml(b) {
    const phone = String(b.phone || '').replace(/\D/g, '');
    const isDone = b.status === 'done';
    const isCancelled = b.status === 'cancelled';
    const assigned = b.masterName
      ? 'Мастер: <b>' + esc(b.masterName) + '</b>'
      : 'Мастер не назначен';
    const doneLine = isDone
      ? '<div class="booking__master booking__master--done">Выполнил(а): <b>' + esc(b.completedByName || b.masterName || '—') + '</b> · ' + money(b.amount) + ' · ' + fmtDateTime(b.completedAt) + '</div>'
      : '<div class="booking__master">' + assigned + '</div>';

    const actions = [];
    if (!isDone && !isCancelled) {
      if (!b.masterId) {
        actions.push('<button class="btn btn--lime" type="button" data-action="take" data-id="' + esc(b.id) + '">Взять</button>');
      }
      if (canComplete(b)) {
        actions.push('<button class="btn btn--primary" type="button" data-action="complete" data-id="' + esc(b.id) + '">Выполнено</button>');
      }
      if (state.user.role === 'owner') {
        actions.push('<button class="btn btn--ghost" type="button" data-action="cancel" data-id="' + esc(b.id) + '">Отменить</button>');
      }
    }
    if (isDone || isCancelled) {
      if (state.user.role === 'owner') {
        actions.push('<button class="btn btn--ghost" type="button" data-action="reopen" data-id="' + esc(b.id) + '">Вернуть</button>');
      }
    }
    if (phone) {
      actions.push('<a class="btn btn--ghost btn--icon" href="tel:+' + esc(phone) + '" title="Позвонить" aria-label="Позвонить"><svg class="icon"><use href="#i-phone"/></svg></a>');
      actions.push('<a class="btn btn--ghost btn--icon" href="https://wa.me/' + esc(phone) + '?text=' + encodeURIComponent('Здравствуйте, ' + b.name + '! Это Аллё Гараж!.') + '" target="_blank" rel="noopener" title="WhatsApp" aria-label="WhatsApp"><svg class="icon"><use href="#i-wa"/></svg></a>');
    }

    const source = b.source === 'manual'
      ? '<span class="booking__source booking__source--manual">вручную</span>'
      : '<span class="booking__source">сайт</span>';

    return '<article class="booking' + (isDone ? ' booking--done' : '') + (isCancelled ? ' booking--cancelled' : '') + '">' +
      '<div class="booking__top">' +
        '<span class="booking__id">' + esc(b.id) + '</span>' +
        source +
        '<span class="booking__when">' + fmtDate(b.date) + (b.time ? ' · ' + esc(b.time) : '') + '</span>' +
        '<span class="booking__status status--' + esc(b.status) + '">' + (STATUS_LABEL[b.status] || b.status) + '</span>' +
      '</div>' +
      '<div class="booking__client"><b>' + esc(b.name) + '</b>' +
        (phone ? '<a href="tel:+' + esc(phone) + '">' + esc(phoneFmt(phone)) + '</a>' : '') +
      '</div>' +
      '<div class="booking__grid">' +
        '<div class="booking__field"><small>авто</small><b>' + esc(b.car?.model || '—') + '</b><span>' +
          [b.car?.year, b.car?.mileage ? b.car.mileage + ' тыс. км' : '', b.car?.engine === 'turbo' ? 'турбо' : b.car?.engine === 'diesel' ? 'дизель' : ''].filter(Boolean).map(esc).join(' · ') +
        '</span></div>' +
        '<div class="booking__field"><small>услуга</small><div class="booking__service"><b>' + esc(b.serviceTitle) + '</b><span class="booking__price">' + esc(b.price) + '</span></div></div>' +
      '</div>' +
      (b.comment ? '<div class="booking__comment">' + esc(b.comment) + '</div>' : '') +
      doneLine +
      (actions.length ? '<div class="booking__actions">' + actions.join('') + '</div>' : '') +
    '</article>';
  }

  function renderBookings() {
    const list = state.bookings.filter((b) => state.filter === 'all' || b.status === state.filter);
    const box = $('#bookingList');
    if (!list.length) {
      box.innerHTML = '<div class="empty">' + (state.user && state.user.role === 'owner'
        ? 'Заявок в этом фильтре нет. Добавьте клиента вручную или дождитесь записи с сайта.'
        : 'Заявок в этом фильтре нет. Обновите список или загляните позже.') + '</div>';
      return;
    }
    box.innerHTML = list.map(cardHtml).join('');
  }

  $('#bookingList').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const id = btn.getAttribute('data-id');
    const action = btn.getAttribute('data-action');
    const booking = state.bookings.find((b) => b.id === id);
    if (!booking) return;

    if (action === 'complete') {
      openComplete(booking);
      return;
    }
    if (action === 'cancel' && !confirm('Отменить заявку ' + id + '?')) return;
    if (action === 'reopen' && !confirm('Вернуть заявку ' + id + ' в работу?')) return;

    btn.disabled = true;
    try {
      await api('/api/staff/bookings/' + encodeURIComponent(id), { method: 'PATCH', body: { action } });
      toast(action === 'take' ? 'Заявка взята в работу' : action === 'cancel' ? 'Заявка отменена' : 'Заявка возвращена');
      await loadBookings();
    } catch (err) {
      toast(err.message, true);
      btn.disabled = false;
    }
  });

  $('#filters').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-filter]');
    if (!btn) return;
    state.filter = btn.getAttribute('data-filter');
    $$('.filter').forEach((b) => b.classList.toggle('is-active', b === btn));
    renderBookings();
  });

  $('#refreshBtn').addEventListener('click', loadBookings);
  $('#addBtn').addEventListener('click', () => openAdd());

  /* ---------- Мастера в селектах ---------- */
  function fillMasters() {
    const isOwner = state.user && state.user.role === 'owner';
    const options = state.masters.map((m) => '<option value="' + esc(m.id) + '">' + esc(m.name) + '</option>').join('');
    const add = $('#addMaster');
    if (add) add.innerHTML = '<option value="">Не назначен</option>' + options;
    const complete = $('#completeMaster');
    if (complete) complete.innerHTML = '<option value="">Себе (владелец)</option>' + options;
    $$('#addMasterField, #completeMasterField').forEach((el) => { el.hidden = !isOwner; });
    const addAmount = $('#addAmount');
    const completeAmount = $('#completeAmount');
    if (addAmount) addAmount.classList.toggle('field--wide', !isOwner);
    if (completeAmount) completeAmount.classList.toggle('field--wide', !isOwner);
    const filter = $('#statsMaster');
    if (filter) {
      const current = filter.value;
      filter.innerHTML = '<option value="">Все мастера</option>' + options;
      filter.value = current;
    }
  }

  /* ---------- Добавить клиента ---------- */
  function openAdd() {
    const form = $('#addForm');
    form.reset();
    showError('#addError', '');
    const select = $('#addService');
    select.innerHTML = state.services.map((s) => '<option value="' + esc(s.id) + '" data-base="' + s.base + '">' + esc(s.title) + ' — ' + esc(s.price) + '</option>').join('');
    $('#addDate').value = todayKey();
    $('#addAmount').value = state.services[0] ? state.services[0].base : 1500;
    $('#addCompleted').checked = true;
    fillMasters();
    $('#addMaster').value = '';
    $('#addDialog').showModal();
    setTimeout(() => $('#addName').focus(), 30);
  }

  $('#addService').addEventListener('change', () => {
    const opt = $('#addService').selectedOptions[0];
    if (opt) $('#addAmount').value = opt.getAttribute('data-base') || 0;
  });

  $('#addForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('#addError', '');
    const name = $('#addName').value.trim();
    const car = $('#addCar').value.trim();
    const amount = Number($('#addAmount').value);
    if (name.length < 2) return showError('#addError', 'Укажите имя клиента');
    if (car.length < 2) return showError('#addError', 'Укажите марку и модель авто');
    if (!Number.isFinite(amount) || amount < 0) return showError('#addError', 'Укажите сумму');
    const payload = {
      name,
      phone: $('#addPhone').value.trim(),
      carModel: car,
      year: $('#addYear').value.trim(),
      service: $('#addService').value,
      date: $('#addDate').value,
      time: $('#addTime').value,
      amount,
      completed: $('#addCompleted').checked,
      masterId: state.user.role === 'owner' ? $('#addMaster').value : '',
      comment: $('#addComment').value.trim()
    };
    try {
      const data = await api('/api/staff/bookings', { method: 'POST', body: payload });
      $('#addDialog').close();
      toast('Клиент добавлен: ' + data.id);
      await loadBookings();
      if (state.tab === 'stats') await loadStats();
    } catch (err) {
      showError('#addError', err.message);
    }
  });

  /* ---------- Выполнено ---------- */
  function openComplete(b) {
    state.activeBooking = b;
    $('#completeInfo').innerHTML =
      '<b>' + esc(b.name) + '</b> · ' + esc(b.car?.model || '') + '<br>' +
      esc(b.serviceTitle) + ' · ' + fmtDate(b.date) + (b.time ? ' · ' + esc(b.time) : '') +
      '<span class="sum">' + (b.masterName ? 'Назначен: ' + esc(b.masterName) : 'Мастер не назначен') + '</span>';
    $('#completeAmount').value = b.amount != null ? b.amount : serviceBase(b);
    $('#completeNote').value = '';
    showError('#completeError', '');
    fillMasters();
    if ($('#completeMaster')) {
      $('#completeMaster').value = state.user.role === 'owner' ? (b.masterId || '') : '';
    }
    $('#completeDialog').showModal();
  }

  $('#completeForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('#completeError', '');
    const b = state.activeBooking;
    if (!b) return;
    const amount = Number($('#completeAmount').value);
    if (!Number.isFinite(amount) || amount < 0) return showError('#completeError', 'Укажите сумму');
    const payload = { action: 'complete', amount, note: $('#completeNote').value.trim() };
    if (state.user.role === 'owner' && $('#completeMaster').value) payload.masterId = $('#completeMaster').value;
    try {
      await api('/api/staff/bookings/' + encodeURIComponent(b.id), { method: 'PATCH', body: payload });
      $('#completeDialog').close();
      toast('Работа отмечена: ' + money(amount));
      await loadBookings();
      if (state.tab === 'stats') await loadStats();
    } catch (err) {
      showError('#completeError', err.message);
    }
  });

  /* ---------- Пароль ---------- */
  $('#passwordBtn').addEventListener('click', () => {
    $('#passwordForm').reset();
    showError('#passwordError', '');
    $('#passwordDialog').showModal();
  });

  $('#passwordForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('#passwordError', '');
    try {
      await api('/api/staff/password', {
        method: 'POST',
        body: { current: $('#currentPassword').value, next: $('#newPassword').value }
      });
      $('#passwordDialog').close();
      toast('Пароль изменён');
    } catch (err) {
      showError('#passwordError', err.message);
    }
  });

  /* ---------- Вкладки ---------- */
  $$('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      const name = tab.getAttribute('data-tab');
      state.tab = name;
      $$('.tab').forEach((t) => {
        const active = t === tab;
        t.classList.toggle('is-active', active);
        t.setAttribute('aria-selected', String(active));
      });
      $('#bookingsView').hidden = name !== 'bookings';
      $('#statsView').hidden = name !== 'stats';
      if (name === 'stats') loadStats();
    });
  });

  /* ---------- Статистика ---------- */
  async function loadStats() {
    const q = new URLSearchParams({ period: state.period });
    if (state.statsMaster) q.set('master', state.statsMaster);
    try {
      const data = await api('/api/staff/stats?' + q.toString());
      renderStats(data);
    } catch (err) {
      if (err.status !== 401) toast(err.message, true);
    }
  }

  function periodLabel(period) {
    return { today: 'за сегодня', week: 'за 7 дней', month: 'за месяц', all: 'за всё время' }[period] || '';
  }

  function renderStats(data) {
    $('#kpiRevenue').textContent = money(data.totals.revenue);
    $('#kpiCompleted').textContent = data.totals.completed;
    $('#kpiCompletedLabel').textContent = workWord(data.totals.completed);
    $('#kpiAvg').textContent = money(data.totals.avg);
    $('#kpiClients').textContent = data.totals.clients;
    $('#kpiSources').textContent = 'сайт ' + data.totals.site + ' · вручную ' + data.totals.manual;
    $('#kpiPeriod').textContent = periodLabel(data.period);

    const exportUrl = '/api/staff/export.csv?period=' + encodeURIComponent(state.period) +
      (state.statsMaster ? '&master=' + encodeURIComponent(state.statsMaster) : '');
    $('#exportCsv').href = exportUrl;

    const rows = data.byMaster || [];
    $('#masterStats').innerHTML = rows.length
      ? rows.map((m) => '<div class="master-row' + (m.role === 'owner' ? ' master-row--owner' : '') + '">' +
          '<div class="master-row__name"><b>' + esc(m.name) + '</b><small>' + m.completed + ' ' + workWord(m.completed) + ' · средний ' + money(m.avg) + '</small></div>' +
          '<div class="master-row__bar"><i style="width:' + Math.max(2, Math.min(100, m.share)) + '%"></i></div>' +
          '<div class="master-row__money"><b>' + money(m.revenue) + '</b><small>' + m.share + '% выручки</small></div>' +
        '</div>').join('')
      : '<div class="stats-empty">Пока нет выполненных работ за этот период.</div>';

    const recent = data.recent || [];
    $('#recentList').innerHTML = recent.length
      ? recent.map((r) => '<div class="recent-row">' +
          '<div class="recent-row__main"><b>' + esc(r.name) + ' · ' + esc(r.car) + '</b><small>' + esc(r.service) + ' · ' + fmtDate(r.date) + (r.time ? ' ' + esc(r.time) : '') + ' · ' + esc(r.completedByName) + '</small></div>' +
          '<div class="recent-row__sum">' + money(r.amount) + '</div>' +
        '</div>').join('')
      : '<div class="stats-empty">Здесь появятся последние закрытые работы.</div>';
  }

  $('#periods').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-period]');
    if (!btn) return;
    state.period = btn.getAttribute('data-period');
    $$('#periods button').forEach((b) => b.classList.toggle('is-active', b === btn));
    loadStats();
  });

  $('#statsMaster').addEventListener('change', () => {
    state.statsMaster = $('#statsMaster').value;
    loadStats();
  });

  /* ---------- Закрытие диалогов ---------- */
  $$('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-close');
      const dlg = document.getElementById(id);
      if (dlg) dlg.close();
    });
  });
  $$('dialog').forEach((dlg) => {
    dlg.addEventListener('click', (e) => {
      if (e.target === dlg) dlg.close();
    });
  });

  /* ---------- Старт ---------- */
  (async function init() {
    try {
      const data = await api('/api/auth/me');
      if (!data.ok) { showLogin(); return; }
      showApp(data.user);
      await loadBookings();
    } catch (e) {
      showLogin();
    }
  })();
})();
