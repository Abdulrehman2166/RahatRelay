(() => {
  'use strict';

  const STORAGE_KEY = 'rahatrelay_web_demo_v1';
  const $ = (id) => document.getElementById(id);
  const now = () => new Date();
  const uid = (p = 'RR') => `${p}-${Math.floor(1000 + Math.random() * 9000)}`;
  const fmtTime = (d) => new Date(d).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  const defaultState = () => ({
    networkOnline: true,
    theme: 'dark',
    requests: [
      { id: 'REQ-1001', location: 'Street 4, near Govt School', area: 'Sector A', household: 6, need: 'MEDICAL', medical: true, children: true, elderly: false, notes: 'Water rising fast', status: 'PENDING', createdAt: Date.now() - 1000 * 60 * 25, assignedResourceId: null },
      { id: 'REQ-1002', location: 'Masjid Road, Block C', area: 'Sector C', household: 3, need: 'RESCUE', medical: false, children: false, elderly: true, notes: 'Elderly couple trapped', status: 'ASSIGNED', createdAt: Date.now() - 1000 * 60 * 40, assignedResourceId: 'BOAT-02' },
      { id: 'REQ-1003', location: 'River Bank Colony', area: 'Sector B', household: 5, need: 'FOOD', medical: false, children: true, elderly: false, notes: 'Need food packs', status: 'PENDING', createdAt: Date.now() - 1000 * 60 * 10, assignedResourceId: null }
    ],
    resources: [
      { id: 'BOAT-01', name: 'Boat 01', type: 'Boat', area: 'Sector A', available: true },
      { id: 'BOAT-02', name: 'Boat 02', type: 'Boat', area: 'Sector B', available: false },
      { id: 'VAN-01', name: 'Relief Van 01', type: 'Vehicle', area: 'Sector C', available: true },
      { id: 'TEAM-01', name: 'Medical Team 01', type: 'Team', area: 'Sector A', available: true },
      { id: 'TEAM-02', name: 'Volunteer Team 02', type: 'Team', area: 'Sector D', available: true }
    ],
    donations: [
      { id: 'DON-501', donor: 'Al-Khair NGO', remaining: 40 },
      { id: 'DON-502', donor: 'City Bakery', remaining: 18 },
      { id: 'DON-503', donor: 'Community Kitchen', remaining: 25 }
    ],
    logs: [
      { time: Date.now() - 1000 * 60 * 30, text: 'System initialized with demo flood response data.' },
      { time: Date.now() - 1000 * 60 * 18, text: 'REQ-1002 assigned to BOAT-02.' },
      { time: Date.now() - 1000 * 60 * 5, text: 'New pending request received from Sector B.' }
    ]
  });

  let state = load();

  function load() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      return { ...defaultState(), ...parsed };
    } catch {
      return defaultState();
    }
  }
  function save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  }
  function resetState() {
    state = defaultState();
    save();
    renderAll();
    toast('Demo data reset.', 'success');
    log('Demo data was reset.');
  }

  function log(text) {
    state.logs.unshift({ time: Date.now(), text });
    state.logs = state.logs.slice(0, 30);
    save();
    renderLogs();
    renderActivity();
    $('lastUpdated').textContent = 'Updated ' + fmtTime(new Date());
  }

  function toast(message, type = 'success') {
    const wrap = $('toastWrap');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = message;
    wrap.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; el.style.transform = 'translateY(6px)'; }, 2200);
    setTimeout(() => el.remove(), 2600);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function priorityScore(r) {
    let score = 0;
    if (r.medical) score += 100;
    if (r.children) score += 25;
    if (r.elderly) score += 25;
    score += Math.min(30, Number(r.household || 0) * 2);
    const ageMin = Math.floor((Date.now() - (r.createdAt || Date.now())) / 60000);
    score += Math.min(20, Math.max(0, ageMin));
    if (r.status === 'QUEUED_OFFLINE') score += 5;
    return score;
  }
  function priorityLabel(score) {
    if (score >= 120) return { text: 'HIGH', cls: 'priority-high' };
    if (score >= 60) return { text: 'MEDIUM', cls: 'priority-medium' };
    return { text: 'LOW', cls: 'priority-low' };
  }
  function statusPill(status) {
    const map = {
      PENDING: ['PENDING', 'status-pending'],
      ASSIGNED: ['ASSIGNED', 'status-assigned'],
      COMPLETED: ['COMPLETED', 'status-completed'],
      QUEUED_OFFLINE: ['QUEUED (OFFLINE)', 'status-offline']
    };
    const m = map[status] || [status, 'status-pending'];
    return `<span class="status-pill ${m[1]}">${m[0]}</span>`;
  }
  function priorityPill(r) {
    const s = priorityScore(r);
    const p = priorityLabel(s);
    return `<span class="priority-pill ${p.cls}">${p.text} (${s})</span>`;
  }

  function sortedRequests() {
    return [...state.requests].sort((a, b) => priorityScore(b) - priorityScore(a) || (b.createdAt - a.createdAt));
  }

  function renderStats() {
    const total = state.requests.length;
    const pending = state.requests.filter(r => r.status === 'PENDING').length;
    const assigned = state.requests.filter(r => r.status === 'ASSIGNED').length;
    const completed = state.requests.filter(r => r.status === 'COMPLETED').length;
    const offline = state.requests.filter(r => r.status === 'QUEUED_OFFLINE').length;
    const food = state.donations.reduce((s, d) => s + Number(d.remaining || 0), 0);
    const available = state.resources.filter(r => r.available).length;

    $('statPending').textContent = pending + offline;
    $('statAssigned').textContent = assigned;
    $('statFood').textContent = food;
    $('statResources').textContent = available;

    $('kpiTotal').textContent = total;
    $('kpiPending').textContent = pending;
    $('kpiAssigned').textContent = assigned;
    $('kpiCompleted').textContent = completed;
    $('kpiOffline').textContent = offline;
  }

  function renderActivity() {
    const items = state.logs.slice(0, 4);
    $('activityFeed').innerHTML = items.map(item => `
      <li class="activity-item">
        <span class="activity-dot"></span>
        <p>${escapeHtml(item.text)}</p>
        <span class="activity-time">${fmtTime(item.time)}</span>
      </li>
    `).join('');
  }

  function renderMyRequests() {
    const tbody = $('myRequestsTable');
    const mine = [...state.requests].sort((a, b) => b.createdAt - a.createdAt).slice(0, 8);
    tbody.innerHTML = mine.map(r => `
      <tr>
        <td>${r.id}</td>
        <td>${escapeHtml(r.location)}</td>
        <td>${r.need}</td>
        <td>${priorityPill(r)}</td>
        <td>${statusPill(r.status)}</td>
      </tr>
    `).join('');
    $('myRequestsEmpty').classList.toggle('show', mine.length === 0);
  }

  function renderAdminRequests() {
    const filter = $('statusFilter').value;
    const rows = sortedRequests().filter(r => filter === 'ALL' ? true : r.status === filter);
    $('adminRequestsTable').innerHTML = rows.map(r => `
      <tr>
        <td>${priorityPill(r)}</td>
        <td>${r.id}</td>
        <td>${escapeHtml(r.area || '-')}</td>
        <td>${escapeHtml(r.location)}</td>
        <td>${r.need}</td>
        <td>${r.household}</td>
        <td>${statusPill(r.status)}</td>
      </tr>
    `).join('');
    $('adminRequestsEmpty').classList.toggle('show', rows.length === 0);
  }

  function renderAssignControls() {
    const reqSelect = $('assignRequestSelect');
    const resSelect = $('assignResourceSelect');
    const pending = sortedRequests().filter(r => r.status === 'PENDING');

    reqSelect.innerHTML = pending.length ? pending.map(r =>
      `<option value="${r.id}">${r.id} - ${escapeHtml(r.area || '')} - ${r.need} (score ${priorityScore(r)})</option>`
    ).join('') : '<option value="">No pending requests</option>';

    const available = state.resources.filter(r => r.available);
    resSelect.innerHTML = available.length ? available.map(r =>
      `<option value="${r.id}">${r.id} - ${escapeHtml(r.name)} (${r.type}, ${escapeHtml(r.area)})</option>`
    ).join('') : '<option value="">No available resources</option>';
  }

  function renderResources() {
    const available = state.resources.filter(r => r.available).length;
    $('resourceSummary').textContent = `${available}/${state.resources.length} available`;
    $('resourceList').innerHTML = state.resources.map(r => `
      <div class="resource-item">
        <div>
          <div class="resource-name">${escapeHtml(r.name)}</div>
          <div class="resource-meta">${r.id} • ${r.type} • ${escapeHtml(r.area)}</div>
        </div>
        <div class="${r.available ? 'avail' : 'busy'}">${r.available ? 'AVAILABLE' : 'ASSIGNED'}</div>
      </div>
    `).join('');
  }

  function renderDonations() {
    $('donationsTable').innerHTML = state.donations.map(d => `
      <tr>
        <td>${d.id}</td>
        <td>${escapeHtml(d.donor)}</td>
        <td>${d.remaining}</td>
        <td><button class="btn btn-ghost btn-small" data-claim="${d.id}" ${d.remaining <= 0 ? 'disabled' : ''}>Claim 5</button></td>
      </tr>
    `).join('');
    document.querySelectorAll('[data-claim]').forEach(btn => {
      btn.addEventListener('click', () => claimDonation(btn.getAttribute('data-claim')), { once: true });
    });
  }

  function renderLogs() {
    $('opsLog').innerHTML = state.logs.slice(0, 15).map(item => `
      <li class="log-item">
        <span class="log-time">${fmtTime(item.time)}</span>
        <span class="log-text">${escapeHtml(item.text)}</span>
      </li>
    `).join('');
  }

  function renderAdvisor() {
    const select = $('advisorSelect');
    const list = sortedRequests();
    const current = select.value;
    select.innerHTML = list.length ? list.map(r => `<option value="${r.id}">${r.id} - ${r.need} - ${escapeHtml(r.area || '')}</option>`).join('')
      : '<option value="">No requests</option>';
    if (current && list.some(r => r.id === current)) select.value = current;
    updateAdvisor();
  }

  function updateAdvisor() {
    const id = $('advisorSelect').value;
    const r = state.requests.find(x => x.id === id);
    if (!r) {
      $('advisorScore').textContent = 'Score: --';
      $('advisorReasons').innerHTML = '<li>No request selected.</li>';
      return;
    }
    const score = priorityScore(r);
    const reasons = [];
    if (r.medical) reasons.push('Medical emergency: +100 priority points.');
    if (r.children) reasons.push('Children present: +25 priority points.');
    if (r.elderly) reasons.push('Elderly present: +25 priority points.');
    reasons.push(`Household size (${r.household}): +${Math.min(30, Number(r.household || 0) * 2)} points.`);
    const ageMin = Math.floor((Date.now() - r.createdAt) / 60000);
    reasons.push(`Waiting time (${Math.max(0, ageMin)} min): +${Math.min(20, Math.max(0, ageMin))} points.`);
    if (r.status === 'QUEUED_OFFLINE') reasons.push('Offline queued request: +5 points (needs sync/attention).');
    reasons.push('Transparent rule-based score (easy to explain in demo).');
    $('advisorScore').textContent = `Score: ${score} (${priorityLabel(score).text})`;
    $('advisorReasons').innerHTML = reasons.map(x => `<li>${escapeHtml(x)}</li>`).join('');
  }

  function renderNetwork() {
    const pill = $('networkPill');
    pill.classList.toggle('offline', !state.networkOnline);
    pill.classList.toggle('online', state.networkOnline);
    $('networkText').textContent = state.networkOnline ? 'Online' : 'Offline';
    $('toggleNetworkBtn').textContent = state.networkOnline ? 'Go Offline' : 'Go Online';
    $('formHint').textContent = state.networkOnline
      ? 'You are online. Request will be submitted to the admin queue immediately.'
      : 'You are offline. Request will be saved locally and synced when connection returns.';
  }

  function renderAll() {
    renderNetwork();
    renderStats();
    renderActivity();
    renderMyRequests();
    renderAdminRequests();
    renderAssignControls();
    renderResources();
    renderDonations();
    renderLogs();
    renderAdvisor();
  }

  function submitRequest(e) {
    e.preventDefault();
    const location = $('locationInput').value.trim();
    const household = Number($('householdInput').value);
    const area = $('areaInput').value;
    const need = $('needInput').value;
    const medical = $('medicalInput').checked;
    const children = $('childrenInput').checked;
    const elderly = $('elderlyInput').checked;
    const notes = $('notesInput').value.trim();
    const msg = $('formMessage');

    if (!location || location.length < 5) {
      msg.className = 'form-message error';
      msg.textContent = 'Please enter a clear location/landmark (at least 5 characters).';
      return;
    }
    if (!Number.isFinite(household) || household < 1 || household > 30) {
      msg.className = 'form-message error';
      msg.textContent = 'Household size must be between 1 and 30.';
      return;
    }

    const request = {
      id: uid('REQ'),
      location,
      area,
      household,
      need,
      medical,
      children,
      elderly,
      notes,
      status: state.networkOnline ? 'PENDING' : 'QUEUED_OFFLINE',
      createdAt: Date.now(),
      assignedResourceId: null
    };
    state.requests.unshift(request);
    save();

    if (state.networkOnline) {
      msg.className = 'form-message success';
      msg.textContent = `Request ${request.id} submitted successfully. Admin can now assign a resource.`;
      toast(`Request ${request.id} submitted.`, 'success');
      log(`New request ${request.id} submitted (${area}, ${need}).`);
    } else {
      msg.className = 'form-message success';
      msg.textContent = `No internet. ${request.id} saved locally and will sync when online.`;
      toast(`Saved offline: ${request.id}`, 'warn');
      log(`Request ${request.id} saved offline (queued for sync).`);
    }

    $('requestForm').reset();
    $('householdInput').value = 4;
    renderAll();
  }

  function clearForm() {
    $('requestForm').reset();
    $('householdInput').value = 4;
    const msg = $('formMessage');
    msg.className = 'form-message';
    msg.textContent = '';
  }

  function toggleNetwork() {
    state.networkOnline = !state.networkOnline;
    save();
    renderNetwork();
    renderStats();
    if (state.networkOnline) {
      toast('Network restored. You can sync queued requests now.', 'success');
      log('Network connection restored (simulated).');
      // Auto-sync for convenience
      syncOffline(true);
    } else {
      toast('Offline mode enabled. New requests will be queued locally.', 'warn');
      log('Network disconnected (simulated offline mode).');
    }
  }

  function syncOffline(auto = false) {
    const queued = state.requests.filter(r => r.status === 'QUEUED_OFFLINE');
    if (!queued.length) {
      if (!auto) toast('No offline requests to sync.', 'warn');
      renderAll();
      return;
    }
    if (!state.networkOnline) {
      toast('Cannot sync while offline.', 'error');
      return;
    }
    queued.forEach(r => { r.status = 'PENDING'; });
    save();
    renderAll();
    toast(`Synced ${queued.length} offline request(s).`, 'success');
    log(`Synced ${queued.length} offline request(s) to admin queue.`);
  }

  function assignSelected() {
    const reqId = $('assignRequestSelect').value;
    const resId = $('assignResourceSelect').value;
    const msg = $('assignMessage');
    const req = state.requests.find(r => r.id === reqId);
    const res = state.resources.find(r => r.id === resId);

    if (!req) { msg.className = 'form-message error'; msg.textContent = 'Select a pending request.'; return; }
    if (!res) { msg.className = 'form-message error'; msg.textContent = 'Select an available resource.'; return; }
    if (req.status !== 'PENDING') { msg.className = 'form-message error'; msg.textContent = 'Only pending requests can be assigned.'; renderAll(); return; }
    if (!res.available) { msg.className = 'form-message error'; msg.textContent = 'Resource is no longer available. Choose another.'; renderAll(); return; }

    req.status = 'ASSIGNED';
    req.assignedResourceId = res.id;
    res.available = false;
    save();
    msg.className = 'form-message success';
    msg.textContent = `${req.id} assigned to ${res.name} successfully.`;
    toast(`${req.id} assigned to ${res.id}.`, 'success');
    log(`Assigned ${req.id} to ${res.id} (${res.name}).`);
    renderAll();
  }

  function claimDonation(donationId) {
    const d = state.donations.find(x => x.id === donationId);
    if (!d) return;
    if (d.remaining < 5) { toast('Not enough boxes remaining.', 'error'); return; }
    d.remaining -= 5;
    save();
    toast(`Claimed 5 boxes from ${d.id}.`, 'success');
    log(`Claimed 5 food boxes from ${d.id} (${d.donor}).`);
    renderAll();
  }

  function exportCsv() {
    const rows = [
      ['ID', 'Location', 'Area', 'Need', 'Household', 'Medical', 'Children', 'Elderly', 'Status', 'PriorityScore', 'AssignedResource', 'CreatedAt'],
      ...sortedRequests().map(r => [
        r.id, r.location, r.area || '', r.need, r.household, r.medical, r.children, r.elderly, r.status, priorityScore(r), r.assignedResourceId || '', new Date(r.createdAt).toISOString()
      ])
    ];
    const csv = rows.map(row => row.map(cell => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'rahatrelay-requests.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast('CSV exported.', 'success');
    log('Exported requests CSV report.');
  }

  function calcRisk() {
    const rain = Number($('rainInput').value);
    const elevation = Number($('elevationInput').value);
    const hours = Number($('hoursInput').value);
    if ([rain, elevation, hours].some(v => !Number.isFinite(v))) {
      toast('Enter valid numeric values for risk forecast.', 'error');
      return;
    }
    // Simple explainable demo formula
    let score = 0;
    score += Math.min(60, rain * 0.45);
    score += Math.min(25, hours * 1.2);
    score += Math.max(0, 30 - elevation * 0.5);
    score = Math.max(0, Math.min(100, Math.round(score)));

    let level = 'LOW', cls = 'low', advice = 'Monitor situation. Keep alerts active.';
    if (score >= 75) { level = 'CRITICAL'; cls = 'critical'; advice = 'Immediate evacuation planning recommended. Pre-position boats and medical teams.'; }
    else if (score >= 55) { level = 'HIGH'; cls = 'high'; advice = 'High flood risk. Prepare evacuation routes and stage resources near low-lying areas.'; }
    else if (score >= 30) { level = 'MEDIUM'; cls = 'medium'; advice = 'Moderate risk. Alert residents and keep response teams ready.'; }

    const badge = $('riskBadge');
    badge.className = `risk-badge ${cls}`;
    badge.textContent = level;
    $('riskText').textContent = `Risk score: ${score}/100. Rainfall ${rain}mm, elevation ${elevation}m, horizon ${hours}h. ${advice}`;
    log(`Flood risk calculated: ${level} (${score}/100).`);
  }

  function loadDemoScenario() {
    state.networkOnline = true;
    state.requests.unshift(
      { id: uid('REQ'), location: 'Canal View Street 9', area: 'Sector A', household: 7, need: 'MEDICAL', medical: true, children: true, elderly: true, notes: 'Pregnant woman and children on roof', status: 'PENDING', createdAt: Date.now(), assignedResourceId: null },
      { id: uid('REQ'), location: 'School Road Shelter Point', area: 'Sector D', household: 4, need: 'RESCUE', medical: false, children: true, elderly: false, notes: 'Water entering house', status: 'PENDING', createdAt: Date.now() - 60000, assignedResourceId: null }
    );
    // add one offline queued case to demonstrate sync
    state.requests.unshift(
      { id: uid('REQ'), location: 'Village Link Road', area: 'Sector B', household: 5, need: 'FOOD', medical: false, children: false, elderly: true, notes: 'No network in area earlier', status: 'QUEUED_OFFLINE', createdAt: Date.now() - 120000, assignedResourceId: null }
    );
    save();
    renderAll();
    toast('Demo scenario loaded. Try assign, offline/online, and sync.', 'success');
    log('Demo scenario loaded (new pending + offline queued requests).');
    document.querySelector('#admin').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function bindEvents() {
    $('requestForm').addEventListener('submit', submitRequest);
    $('clearFormBtn').addEventListener('click', clearForm);
    $('refreshStatusBtn').addEventListener('click', () => { renderMyRequests(); toast('Status refreshed.', 'success'); });
    $('toggleNetworkBtn').addEventListener('click', toggleNetwork);
    $('syncBtn').addEventListener('click', () => syncOffline(false));
    $('assignBtn').addEventListener('click', assignSelected);
    $('statusFilter').addEventListener('change', renderAdminRequests);
    $('exportCsvBtn').addEventListener('click', exportCsv);
    $('calcRiskBtn').addEventListener('click', calcRisk);
    $('runDemoBtn').addEventListener('click', loadDemoScenario);
    $('resetDemoBtn').addEventListener('click', resetState);
    $('advisorSelect').addEventListener('change', updateAdvisor);

    // Theme
    $('themeBtn').addEventListener('click', () => {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      applyTheme();
      save();
    });

    // Mobile nav
    const menuToggle = $('menuToggle');
    const nav = $('mainNav');
    menuToggle.addEventListener('click', () => {
      const open = nav.classList.toggle('open');
      menuToggle.setAttribute('aria-expanded', String(open));
    });
    nav.querySelectorAll('a').forEach(a => a.addEventListener('click', () => {
      nav.classList.remove('open');
      menuToggle.setAttribute('aria-expanded', 'false');
    }));

    // Smooth-scroll offset correction for sticky topbar
    document.querySelectorAll('a[href^="#"]').forEach(link => {
      link.addEventListener('click', (e) => {
        const id = link.getAttribute('href');
        if (!id || id === '#') return;
        const target = document.querySelector(id);
        if (!target) return;
        e.preventDefault();
        const top = target.getBoundingClientRect().top + window.scrollY - 84;
        window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
        history.pushState(null, '', id);
      });
    });
  }

  function applyTheme() {
    document.body.classList.toggle('light', state.theme === 'light');
    $('themeBtn').textContent = state.theme === 'light' ? 'Dark mode' : 'Light mode';
  }

  function setupReveal() {
    const items = document.querySelectorAll('.reveal');
    if (!('IntersectionObserver' in window)) {
      items.forEach(el => el.classList.add('visible'));
      return;
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12 });
    items.forEach(el => io.observe(el));
  }

  function setupActiveNav() {
    const links = [...document.querySelectorAll('.nav-link')];
    const sections = links.map(a => document.querySelector(a.getAttribute('href'))).filter(Boolean);
    const setActive = () => {
      let current = sections[0];
      const offset = 120;
      sections.forEach(sec => {
        const rect = sec.getBoundingClientRect();
        if (rect.top <= offset && rect.bottom > offset) current = sec;
      });
      links.forEach(a => a.classList.toggle('active', a.getAttribute('href') === `#${current.id}`));
    };
    window.addEventListener('scroll', setActive, { passive: true });
    setActive();
  }

  // Init
  applyTheme();
  bindEvents();
  renderAll();
  setupReveal();
  setupActiveNav();
  calcRisk();
})();
