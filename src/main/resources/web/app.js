
(() => {
  'use strict';

  // -------------------- Helpers --------------------
  const $ = (id) => document.getElementById(id);
  const qsa = (s, el=document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  const nowIso = () => new Date().toISOString();
  const fmtTime = (d) => new Date(d).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'});
  const uid = () => (crypto && crypto.randomUUID) ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random()*16|0, v = c === 'x' ? r : (r&0x3|0x8); return v.toString(16);
  });
  const storeKey = 'rahatrelay_outbox_v1';
  const loadOutbox = () => { try { return JSON.parse(localStorage.getItem(storeKey) || '[]'); } catch { return []; } };
  const saveOutbox = (v) => localStorage.setItem(storeKey, JSON.stringify(v));

  const state = {
    requests: [],
    resources: [],
    donations: [],
    audit: [],
    outbox: loadOutbox(),
    online: true, // browser-side simulation toggle (server still reachable)
    severity: 'CALM',
    lastTicketId: null,
    auth: { token: localStorage.getItem('rr_token') || '', username: '', role: '', permissions: [] },
  };

  // -------------------- Toast --------------------
  function toast(msg, type='success') {
    const wrap = $('toastWrap');
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    wrap.appendChild(el);
    setTimeout(() => { el.style.opacity = '0'; }, 2400);
    setTimeout(() => el.remove(), 2800);
  }

  // -------------------- API --------------------
  async function api(path, opts={}) {
    const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    if (state.auth && state.auth.token) headers['Authorization'] = 'Bearer ' + state.auth.token;
    const res = await fetch(path, { ...opts, headers });
    const text = await res.text();
    let data; try { data = JSON.parse(text); } catch { data = { raw: text }; }
    if (!res.ok) {
      const err = new Error((data && data.error) || ('HTTP ' + res.status));
      err.status = res.status; err.data = data; throw err;
    }
    return data;
  }

  // -------------------- Navigation --------------------
  function showPage(name) {
    qsa('.page').forEach(p => p.classList.toggle('active', p.id === 'page-' + name));
    qsa('.gauge-mark').forEach(btn => {
      const active = btn.dataset.page === name;
      btn.classList.toggle('active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    const titles = {home:'Survey Chart', resident:'Resident Portal', tracker:'Ticket Tracker', command:'Command Table', relief:'Relief Board', logbook:'Logbook', style:'Style Guide', guide:'How to Use', account:'Account / Sign in'};
    $('pageTitle').textContent = titles[name] || 'RahatRelay';
    window.scrollTo({top:0, behavior: document.body.classList.contains('reduce-motion') ? 'auto' : 'smooth'});
  }
  qsa('.gauge-mark').forEach(btn => btn.addEventListener('click', () => showPage(btn.dataset.page)));
  qsa('[data-goto]').forEach(btn => btn.addEventListener('click', () => showPage(btn.dataset.goto)));

  // -------------------- Severity / theme --------------------
  const severityToGauge = { CALM: 0.28, WATCH: 0.50, WARNING: 0.72, EMERGENCY: 0.90 };
  function setSeverity(sev) {
    state.severity = sev;
    document.body.setAttribute('data-severity', sev);
    $('severitySelect').value = sev;
    $('gaugeState').textContent = sev;
    const level = severityToGauge[sev] ?? 0.28;
    $('gaugeWater').style.height = Math.round(level * 100) + '%';
    $('gaugeDepth').textContent = level.toFixed(2);
  }
  $('severitySelect').addEventListener('change', (e) => setSeverity(e.target.value));

  // -------------------- Network simulation --------------------
  function renderNetwork() {
    const pill = $('networkPill');
    pill.classList.toggle('offline', !state.online);
    $('netText').textContent = state.online ? 'Online' : 'Offline (simulated)';
    $('toggleNetworkBtn').textContent = state.online ? 'Go Offline' : 'Go Online';
    $('toggleNetworkBtn').setAttribute('aria-pressed', String(!state.online));
    $('formHint').textContent = state.online
      ? 'You are online. Request will be submitted to the command desk immediately.'
      : 'Offline mode: request will be saved to local outbox and synced when you go online.';
  }
  $('toggleNetworkBtn').addEventListener('click', async () => {
    state.online = !state.online;
    renderNetwork();
    toast(state.online ? 'Back online (simulated).' : 'Offline mode enabled (simulated).', state.online ? 'success' : 'warn');
    if (state.online) await syncOutbox(true);
  });

  // -------------------- Priority preview (same rule as backend) --------------------
  function previewPriority() {
    const household = Math.max(1, Math.min(30, Number($('householdInput').value || 1)));
    const medical = $('medicalInput').checked;
    const children = $('childrenInput').checked;
    const elderly = $('elderlyInput').checked;
    let score = 0; const reasons = [];
    if (medical) { score += 100; reasons.push('Medical +100'); }
    if (children) { score += 25; reasons.push('Children +25'); }
    if (elderly) { score += 25; reasons.push('Elderly +25'); }
    const hh = Math.min(30, household * 2); score += hh; reasons.push(`Household +${hh}`);
    reasons.push('Wait time +0 now ( grows over time, capped )');
    const label = score >= 120 ? 'HIGH' : score >= 60 ? 'MEDIUM' : 'LOW';
    $('previewScore').textContent = `Score: ${score} (${label})`;
    $('previewReason').textContent = reasons.join(' • ');
  }
  ['householdInput','medicalInput','childrenInput','elderlyInput'].forEach(id => {
    $(id).addEventListener('input', previewPriority);
    $(id).addEventListener('change', previewPriority);
  });
  // -------------------- Data loading --------------------
  async function loadAll() {
    try {
      const [r, res, d, a] = await Promise.all([
        api('/api/requests'),
        api('/api/resources'),
        api('/api/donations'),
        api('/api/audit')
      ]);
      state.requests = (r.items || []).map(normalizeRequest);
      state.resources = res.items || [];
      state.donations = d.items || [];
      state.audit = a.items || [];
      renderAll();
      $('lastUpdated').textContent = 'Updated ' + fmtTime(new Date());
      setSeverity(autoSeverity());
    } catch (e) {
      console.error(e);
      toast('Could not load data from server: ' + e.message, 'error');
      renderAll();
    }
  }

  function normalizeRequest(r) {
    return { ...r, status: r.status || 'PENDING', priorityScore: Number(r.priorityScore || 0) };
  }

  function autoSeverity() {
    const pending = state.requests.filter(r => r.status === 'PENDING' || r.status === 'QUEUED_OFFLINE');
    const maxScore = pending.reduce((m,r) => Math.max(m, Number(r.priorityScore||0)), 0);
    const pendingCount = pending.length;
    if (maxScore >= 150 || pendingCount >= 8) return 'EMERGENCY';
    if (maxScore >= 120 || pendingCount >= 5) return 'WARNING';
    if (maxScore >= 60 || pendingCount >= 2) return 'WATCH';
    return 'CALM';
  }

  function priorityLabel(score) {
    if (score >= 120) return {text:'HIGH', cls:'high'};
    if (score >= 60) return {text:'MEDIUM', cls:'medium'};
    return {text:'LOW', cls:'low'};
  }
  function scorePill(score) {
    const p = priorityLabel(Number(score||0));
    return '<span class="priority-pill ' + p.cls + '">' + p.text + ' (' + Number(score||0) + ')</span>';
  }
  function statusStamp(status) {
    const map = {
      PENDING: ['PENDING','pending'],
      ASSIGNED: ['ASSIGNED','assigned'],
      COMPLETED: ['COMPLETED','completed'],
      EXPIRED: ['EXPIRED','expired'],
      REJECTED: ['REJECTED','rejected'],
      QUEUED_OFFLINE: ['QUEUED OFFLINE','offline']
    };
    const m = map[status] || [status,'pending'];
    return '<span class="stamp ' + m[1] + ' small">' + m[0] + '</span>';
  }

  function shortId(id) {
    if (!id) return '-';
    const s = String(id);
    return s.length > 12 ? s.slice(0,8) + '…' : s;
  }

  function renderStats() {
    const pending = state.requests.filter(r => r.status === 'PENDING').length;
    const queued = state.requests.filter(r => r.status === 'QUEUED_OFFLINE').length;
    const assigned = state.requests.filter(r => r.status === 'ASSIGNED').length;
    const completed = state.requests.filter(r => r.status === 'COMPLETED').length;
    const resourcesFree = state.resources.filter(r => r.available).length;
    const food = state.donations.reduce((s,d) => s + Number(d.remainingBoxes||0), 0);
    $('statPending').textContent = String(pending + queued);
    $('statAssigned').textContent = String(assigned);
    $('statResources').textContent = String(resourcesFree);
    $('statFood').textContent = String(food);
    $('kpiTotal').textContent = String(state.requests.length);
    $('kpiPending').textContent = String(pending);
    $('kpiAssigned').textContent = String(assigned);
    $('kpiCompleted').textContent = String(completed);
    $('kpiOffline').textContent = String(state.outbox.length + queued);
  }

  function renderActivity() {
    const items = state.audit.slice(0, 6);
    const el = $('activityFeed');
    if (!items.length) { el.innerHTML = '<li class="activity-item"><span class="activity-dot"></span><p>No activity yet.</p><span class="activity-time">—</span></li>'; return; }
    el.innerHTML = items.map(a => '<li class="activity-item"><span class="activity-dot"></span><p><strong>' + esc(a.action) + '</strong> — ' + esc(a.details || '') + '</p><span class="activity-time">' + fmtTime(a.at) + '</span></li>').join('');
  }

  function renderMyRequests() {
    const tbody = $('myRequestsTable');
    const mine = [...state.requests].sort((a,b)=> new Date(b.createdAt)-new Date(a.createdAt)).slice(0, 8);
    tbody.innerHTML = mine.map(r => '<tr><td class="mono" title="' + esc(r.id) + '">' + esc(shortId(r.id)) + '</td><td>' + esc(r.location) + '</td><td>' + esc(r.need) + '</td><td>' + scorePill(r.priorityScore) + '</td><td>' + statusStamp(r.status) + '</td></tr>').join('');
    $('myRequestsEmpty').classList.toggle('show', mine.length === 0);
  }

  function renderCommandQueue() {
    const filter = $('statusFilter').value;
    const rows = [...state.requests]
      .sort((a,b) => Number(b.priorityScore||0) - Number(a.priorityScore||0) || new Date(a.createdAt)-new Date(b.createdAt))
      .filter(r => filter === 'ALL' ? true : r.status === filter);
    $('adminRequestsTable').innerHTML = rows.map(r => '<tr><td>' + scorePill(r.priorityScore) + '</td><td class="mono" title="' + esc(r.id) + '">' + esc(shortId(r.id)) + '</td><td>' + esc(r.area || '-') + '</td><td>' + esc(r.location) + '</td><td>' + esc(r.need) + '</td><td class="mono">' + esc(r.householdSize) + '</td><td>' + statusStamp(r.status) + '</td></tr>').join('');
    $('adminRequestsEmpty').classList.toggle('show', rows.length === 0);
  }  function renderAssignControls() {
    const pending = [...state.requests].filter(r => r.status === 'PENDING').sort((a,b)=>Number(b.priorityScore||0)-Number(a.priorityScore||0));
    const free = state.resources.filter(r => r.available);
    const reqSel = $('assignRequestSelect');
    const resSel = $('assignResourceSelect');
    reqSel.innerHTML = pending.length ? pending.map(r => `<option value="${esc(r.id)}">${esc(shortId(r.id))} — ${esc(r.area)} — ${esc(r.need)} (${esc(r.priorityScore)})</option>`).join('') : '<option value="">No pending requests</option>';
    resSel.innerHTML = free.length ? free.map(r => `<option value="${esc(r.id)}">${esc(r.id)} — ${esc(r.name)} (${esc(r.type)})</option>`).join('') : '<option value="">No available resources</option>';
  }

  function renderResources() {
    const free = state.resources.filter(r => r.available).length;
    $('resourceSummary').textContent = `${free}/${state.resources.length} available`;
    $('resourceList').innerHTML = state.resources.map(r => `
      <div class="resource-item">
        <div>
          <div class="resource-name">${esc(r.name)}</div>
          <div class="resource-meta">${esc(r.id)} • ${esc(r.type)} • ${esc(r.area)}</div>
        </div>
        <div class="${r.available ? 'avail' : 'busy'}">${r.available ? 'AVAILABLE' : 'IN USE'}</div>
      </div>
    `).join('');
  }

  function renderDonations() {
    const canClaim = isSignedIn() && hasPerm('donations.claim');
    $('donationsTable').innerHTML = state.donations.map(d => `
      <tr>
        <td class="mono">${esc(d.id)}</td>
        <td>${esc(d.donorName)}</td>
        <td>${esc(d.category)}</td>
        <td class="mono">${esc(d.remainingBoxes)}</td>
        <td><button class="tide-btn ghost small" data-claim="${esc(d.id)}" ${!canClaim || Number(d.remainingBoxes)<5?'disabled':''} title="${!canClaim?'Sign in as coordinator or admin to claim supplies.':Number(d.remainingBoxes)<5?'At least 5 boxes must remain to claim.':''}">Claim 5</button></td>
      </tr>
    `).join('');
    qsa('[data-claim]').forEach(btn => btn.addEventListener('click', () => claimDonation(btn.dataset.claim)));
  }

  function renderAudit() {
    $('auditCount').textContent = `${state.audit.length} entries`;
    $('auditTable').innerHTML = state.audit.slice(0, 50).map(a => `
      <tr>
        <td class="mono">${esc(fmtTime(a.at))}</td>
        <td>${esc(a.actor)}</td>
        <td><strong>${esc(a.action)}</strong></td>
        <td>${esc(a.details || '')}</td>
      </tr>
    `).join('') || '<tr><td colspan="4" class="muted">No audit events yet.</td></tr>';
  }

  function renderTracker() {
    const id = state.lastTicketId || (state.requests[0] && state.requests[0].id);
    const r = state.requests.find(x => x.id === id) || [...state.requests].sort((a,b)=>new Date(b.createdAt)-new Date(a.createdAt))[0];
    if (!r) {
      $('trackerEmpty').style.display = 'block';
      $('trackerBody').style.display = 'none';
      return;
    }
    $('trackerEmpty').style.display = 'none';
    $('trackerBody').style.display = 'block';
    $('trackId').textContent = r.id;
    $('trackLocation').textContent = r.location;
    $('trackNeed').textContent = r.need;
    $('trackPriority').textContent = `${r.priorityScore} (${priorityLabel(Number(r.priorityScore||0)).text})`;
    $('trackStatus').textContent = r.status;
    const stamp = $('trackStamp');
    stamp.textContent = r.status === 'QUEUED_OFFLINE' ? 'QUEUED' : r.status;
    stamp.className = 'stamp ' + ({PENDING:'pending',ASSIGNED:'assigned',COMPLETED:'completed',REJECTED:'rejected',EXPIRED:'expired',QUEUED_OFFLINE:'offline'}[r.status] || 'pending');
    $('trackNote').textContent = r.notes ? ('Note: ' + r.notes) : 'No additional notes.';
    // stepper
    const order = ['PENDING','ASSIGNED','ENROUTE','COMPLETED'];
    let current = r.status === 'QUEUED_OFFLINE' ? 'PENDING' : r.status;
    if (current === 'EXPIRED' || current === 'REJECTED') current = 'PENDING';
    const idx = Math.max(0, order.indexOf(current === 'ASSIGNED' ? 'ASSIGNED' : current));
    qsa('.stepper-step', $('trackStepper')).forEach((el, i) => {
      el.classList.toggle('done', i < idx);
      el.classList.toggle('current', i === idx);
    });
  }

  function renderAll() {
    renderStats();
    renderActivity();
    renderMyRequests();
    renderCommandQueue();
    renderAssignControls();
    renderResources();
    renderDonations();
    renderAudit();
    renderTracker();
    renderOutboxBadge();
    renderAuth();
  }

  function renderOutboxBadge() {
    $('kpiOffline').textContent = String(state.outbox.length + state.requests.filter(r=>r.status==='QUEUED_OFFLINE').length);
  }  // -------------------- Actions --------------------
  async function submitRequest(e) {
    e.preventDefault();
    const msg = $('formMessage');
    const payload = {
      id: uid(),
      location: $('locationInput').value.trim(),
      area: $('areaInput').value,
      householdSize: Number($('householdInput').value || 1),
      need: $('needInput').value,
      medical: $('medicalInput').checked,
      children: $('childrenInput').checked,
      elderly: $('elderlyInput').checked,
      notes: $('notesInput').value.trim()
    };

    if (!payload.location || payload.location.length < 3) { msg.className='form-message error'; msg.textContent='Please enter a clear location (min 3 chars).'; return; }
    if (payload.householdSize < 1 || payload.householdSize > 30) { msg.className='form-message error'; msg.textContent='Household size must be 1-30.'; return; }

    // Offline simulation: persist locally until the server can accept the ticket.
    if (!state.online) {
      queueLocalTicket(payload);
      msg.className='form-message success';
      msg.textContent = `Offline: ticket ${payload.id} saved locally in outbox. Sync when online.`;
      toast('Saved to local outbox (offline).', 'warn');
      showPage('tracker');
      return;
    }

    try {
      const out = await api('/api/requests', { method:'POST', body: JSON.stringify(payload) });
      const r = normalizeRequest(out.request);
      state.lastTicketId = r.id;
      msg.className='form-message success';
      msg.textContent = `Ticket created: ${r.id}. Priority score ${r.priorityScore}.`;
      toast('Request submitted to command desk.', 'success');
      $('requestForm').reset();
      $('householdInput').value = 4;
      previewPriority();
      await loadAll();
      showPage('tracker');
    } catch (err) {
      // If server is unreachable, fall back to outbox
      queueLocalTicket(payload);
      msg.className='form-message error';
      msg.textContent = `Server unavailable (${err.message}). Saved locally in outbox: ${payload.id}`;
      toast('Server unavailable. Ticket saved to the local outbox.', 'warn');
      showPage('tracker');
    }
  }

  function queueLocalTicket(payload) {
    if (!state.outbox.some(item => item.id === payload.id)) {
      state.outbox.push({ ...payload, queuedAt: nowIso() });
      saveOutbox(state.outbox);
    }
    if (!state.requests.some(request => request.id === payload.id)) {
      state.requests.unshift({
        ...payload,
        status: 'QUEUED_OFFLINE',
        createdAt: nowIso(),
        assignedResourceId: null,
        priorityScore: localPriority(payload)
      });
    }
    state.lastTicketId = payload.id;
    renderAll();
  }

  function localPriority(p) {
    let score = 0;
    if (p.medical) score += 100;
    if (p.children) score += 25;
    if (p.elderly) score += 25;
    score += Math.min(30, Number(p.householdSize||0) * 2);
    return score;
  }

  async function syncOutbox(manual=false) {
    if (!state.outbox.length) { if (manual) toast('Outbox is empty.', 'warn'); return; }
    if (!state.online) { toast('Still offline. Cannot sync.', 'warn'); return; }
    let ok = 0, fail = 0;
    const remaining = [];
    for (const item of state.outbox) {
      try {
        await api('/api/requests', { method:'POST', body: JSON.stringify(item) });
        ok++;
      } catch (e) {
        // duplicate is fine (idempotent)
        if (String(e.message||'').toLowerCase().includes('duplicate')) ok++;
        else { remaining.push(item); fail++; }
      }
    }
    state.outbox = remaining;
    saveOutbox(state.outbox);
    renderOutboxBadge();
    if (ok) toast(`Synced ${ok} outbox request(s).`, 'success');
    if (fail) toast(`${fail} request(s) still pending sync.`, 'warn');
    await loadAll();
  }

  async function assignSelected() {
    const msg = $('assignMessage');
    if (!isSignedIn() || !hasPerm('requests.assign')) {
      showPage('account');
      toast('Sign in as a coordinator or admin to dispatch resources.', 'warn');
      return;
    }
    const requestId = $('assignRequestSelect').value;
    const resourceId = $('assignResourceSelect').value;
    const coordinator = $('coordinatorInput').value.trim() || 'coord';
    if (!requestId || !resourceId) { msg.className='form-message error'; msg.textContent='Select a pending request and an available resource.'; return; }
    msg.className='form-message'; msg.textContent='Assigning...';
    try {
      const out = await api('/api/assign', { method:'POST', body: JSON.stringify({ requestId, resourceId, coordinator }) });
      msg.className='form-message success';
      msg.textContent = `Assigned ${shortId(requestId)} to ${resourceId}.`;
      toast('Assignment completed.', 'success');
      await loadAll();
    } catch (err) {
      msg.className='form-message error';
      msg.textContent = err.message || 'Assignment failed.';
      toast('Assignment conflict/failure: ' + (err.message||'error'), 'error');
      await loadAll();
    }
  }

  async function claimDonation(donationId) {
    if (!isSignedIn() || !hasPerm('donations.claim')) {
      showPage('account');
      toast('Sign in as a coordinator or admin to claim supplies.', 'warn');
      return;
    }
    try {
      await api('/api/claim-food', { method:'POST', body: JSON.stringify({ donationId, boxes: 5, actor: 'shelter-desk' }) });
      toast(`Claimed 5 boxes from ${donationId}.`, 'success');
      await loadAll();
    } catch (err) {
      toast('Claim failed: ' + (err.message || 'error'), 'error');
      await loadAll();
    }
  }

  function exportCsv() {
    const rows = [['id','location','area','householdSize','need','medical','children','elderly','status','priorityScore','createdAt','assignedResourceId']];
    for (const r of state.requests) {
      rows.push([r.id,r.location,r.area,r.householdSize,r.need,r.medical,r.children,r.elderly,r.status,r.priorityScore,r.createdAt,r.assignedResourceId||'']);
    }
    const csv = rows.map(row => row.map(v => `"${String(v ?? '').replace(/"/g,'""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], {type:'text/csv;charset=utf-8;'});
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'rahatrelay-requests.csv';
    document.body.appendChild(a); a.click(); a.remove();
    toast('CSV exported.', 'success');
  }

  function loadDemoScenario() {
    // Demo by calling API for a few requests if online; otherwise local outbox.
    const samples = [
      { location:'Canal View Street 9', area:'Sector A', householdSize:7, need:'MEDICAL', medical:true, children:true, elderly:true, notes:'Pregnant woman and children on roof' },
      { location:'School Road Shelter Point', area:'Sector D', householdSize:4, need:'RESCUE', medical:false, children:true, elderly:false, notes:'Water entering house' }
    ];
    (async () => {
      const button = $('loadDemoBtn');
      const originalLabel = button.textContent;
      button.disabled = true;
      button.textContent = 'Loading scenario…';
      let loaded = 0;
      const failures = [];
      for (const s of samples) {
        const payload = { id: uid(), ...s };
        try {
          if (state.online) await api('/api/requests', { method:'POST', body: JSON.stringify(payload) });
          else queueLocalTicket(payload);
          loaded++;
        } catch (error) {
          failures.push(error.message || 'Request could not be saved.');
        }
      }
      saveOutbox(state.outbox);
      await loadAll();
      showPage('command');
      button.disabled = false;
      button.textContent = originalLabel;
      if (failures.length) {
        toast(`Loaded ${loaded} of ${samples.length} demo requests. ${failures[0]}`, 'error');
      } else {
        toast(`Demo scenario ready: ${loaded} requests added.`, 'success');
      }
    })();
  }  // -------------------- Font status (Style Guide) --------------------
  async function checkFonts() {
    const checks = [
      { id: 'font-fraunces', family: 'Fraunces', sample: '16px "Fraunces"' },
      { id: 'font-bricolage', family: 'Bricolage Grotesque', sample: '16px "Bricolage Grotesque"' },
      { id: 'font-mono', family: 'Martian Mono', sample: '16px "Martian Mono"' },
      { id: 'font-urdu', family: 'Noto Nastaliq Urdu', sample: '16px "Noto Nastaliq Urdu"' },
    ];
    let loadedCount = 0;
    for (const c of checks) {
      let loaded = false;
      try {
        if (document.fonts && document.fonts.check) {
          // Trigger load attempt then check
          await document.fonts.load(c.sample, 'BESbswy');
          loaded = document.fonts.check(c.sample, 'BESbswy');
          // Some browsers return true for fallback; do a width compare
          if (loaded) loaded = fontWidthDiffers(c.family);
        }
      } catch {}
      const el = $(c.id);
      if (el) { el.textContent = loaded ? 'LOADED' : 'FALLBACK'; el.className = 'font-badge ' + (loaded ? 'loaded' : 'fallback'); }
      if (loaded) loadedCount++;
    }
    const mini = $('fontStatusMini');
    if (mini) mini.textContent = `Fonts: ${loadedCount}/4 loaded`;
  }

  function fontWidthDiffers(family) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const text = 'mmmmmmmmmmlliWWWWW';
    ctx.font = '72px monospace';
    const wMono = ctx.measureText(text).width;
    ctx.font = `72px "${family}", monospace`;
    const wTest = ctx.measureText(text).width;
    ctx.font = '72px serif';
    const wSerif = ctx.measureText(text).width;
    ctx.font = `72px "${family}", serif`;
    const wTest2 = ctx.measureText(text).width;
    // If either differs meaningfully from the fallback baseline, font likely loaded.
    return Math.abs(wTest - wMono) > 1 || Math.abs(wTest2 - wSerif) > 1;
  }

  // -------------------- Contour background (simple, performant) --------------------
  function initContour() {
    const canvas = $('contourCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    let w=0,h=0, t=0, raf=null, last=0;
    const reduce = () => document.body.classList.contains('reduce-motion');

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      w = window.innerWidth; h = window.innerHeight;
      canvas.width = Math.floor(w * dpr); canvas.height = Math.floor(h * dpr);
      canvas.style.width = w+'px'; canvas.style.height = h+'px';
      ctx.setTransform(dpr,0,0,dpr,0,0);
      draw(0);
    }

    function draw(dt) {
      ctx.clearRect(0,0,w,h);
      const styles = getComputedStyle(document.body);
      const ink = styles.getPropertyValue('--line').trim() || '#B9B29E';
      const water = styles.getPropertyValue('--water').trim() || '#7FB7B0';
      const sev = document.body.dataset.severity || 'CALM';
      const floodBand = sev === 'EMERGENCY' ? 0.42 : sev === 'WARNING' ? 0.30 : sev === 'WATCH' ? 0.20 : 0.12;

      // flood tint band at bottom
      const bandH = h * floodBand;
      const g = ctx.createLinearGradient(0, h-bandH-80, 0, h);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, hexToRgba(water, 0.10));
      ctx.fillStyle = g;
      ctx.fillRect(0, h-bandH-80, w, bandH+80);

      // contour lines
      ctx.strokeStyle = hexToRgba(ink, 0.55);
      ctx.lineWidth = 1;
      const spacing = 42;
      const drift = t * 0.008;
      for (let y = -60; y < h + 80; y += spacing) {
        ctx.beginPath();
        for (let x = -20; x <= w + 20; x += 20) {
          const nx = (x / w) * 3.2;
          const ny = (y / h) * 2.2;
          const wobble = Math.sin(nx * 2.2 + drift + y*0.01) * 10 + Math.cos(nx*0.8 - drift*0.6) * 6;
          const floodLift = (y > h - bandH) ? - ( (y - (h-bandH)) / Math.max(1,bandH) ) * 10 : 0;
          const yy = y + wobble + floodLift;
          if (x === -20) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
        }
        ctx.stroke();
      }

      // a few index contours
      ctx.strokeStyle = hexToRgba(styles.getPropertyValue('--line-strong').trim() || '#6E7F76', 0.35);
      ctx.lineWidth = 1.2;
      for (let y = 10; y < h + 80; y += spacing*3) {
        ctx.beginPath();
        for (let x = -20; x <= w + 20; x += 20) {
          const nx = (x / w) * 3.2;
          const wobble = Math.sin(nx * 2.2 + drift + y*0.01) * 10 + Math.cos(nx*0.8 - drift*0.6) * 6;
          const yy = y + wobble;
          if (x === -20) ctx.moveTo(x, yy); else ctx.lineTo(x, yy);
        }
        ctx.stroke();
      }
    }

    function hexToRgba(hex, a) {
      hex = (hex||'').trim();
      if (hex.startsWith('rgb')) return hex; // fallback
      const m = hex.replace('#','');
      if (m.length !== 6) return `rgba(120,120,120,${a})`;
      const r = parseInt(m.slice(0,2),16), g = parseInt(m.slice(2,4),16), b = parseInt(m.slice(4,6),16);
      return `rgba(${r},${g},${b},${a})`;
    }

    function loop(ts) {
      if (reduce()) { draw(0); return; } // static
      if (!last) last = ts;
      const dt = ts - last;
      if (dt > 80) { // ~12fps max for background (performance-safe)
        t += dt;
        draw(dt);
        last = ts;
      }
      raf = requestAnimationFrame(loop);
    }

    window.addEventListener('resize', resize, {passive:true});
    resize();
    if (!reduce()) raf = requestAnimationFrame(loop);

    // expose a restart hook for reduce-motion toggle
    window.__restartContour = () => { if (raf) cancelAnimationFrame(raf); raf=null; last=0; resize(); if (!reduce()) raf = requestAnimationFrame(loop); };
  }  // -------------------- Auth --------------------
  function hasPerm(name) { return !!(state.auth && state.auth.permissions && state.auth.permissions.includes(name)); }
  function isSignedIn() { return !!(state.auth && state.auth.token && state.auth.username); }

  function renderAuth() {
    const signedIn = isSignedIn();
    const pill = $('userPill');
    pill.classList.toggle('signed-in', signedIn);
    $('userPillText').textContent = signedIn ? (state.auth.username + ' / ' + state.auth.role) : 'Guest';
    $('loginBtn').textContent = signedIn ? 'Account' : 'Sign in';
    $('accountModeLabel').textContent = signedIn ? state.auth.role : 'GUEST';
    $('sessionStamp').textContent = signedIn ? state.auth.role : 'GUEST';
    $('sessionStamp').className = 'stamp small ' + (signedIn ? 'assigned' : 'pending');
    $('sessionStatus').textContent = signedIn ? 'Signed in' : 'Not signed in';
    $('sessionUser').textContent = signedIn ? state.auth.username : '-';
    $('sessionRole').textContent = signedIn ? state.auth.role : '-';
    $('sessionPerms').textContent = signedIn ? (state.auth.permissions || []).join(', ') : 'Submit requests, view public dashboard';

    // Role-aware UI affordances
    const canAssign = signedIn && hasPerm('requests.assign');
    $('assignBtn').disabled = !canAssign;
    $('assignBtn').title = canAssign ? '' : 'Sign in as coordinator/admin to assign.';
    $('assignSignInBtn').hidden = canAssign;
    $('reliefSignInBtn').hidden = signedIn && hasPerm('donations.claim');
    const assignMsg = $('assignMessage');
    if (!signedIn) {
      assignMsg.className = 'form-message warn';
      assignMsg.textContent = 'Sign in as coordinator/admin to assign a resource.';
    } else if (!hasPerm('requests.assign')) {
      assignMsg.className = 'form-message warn';
      assignMsg.textContent = 'Signed in as ' + state.auth.role + '. Assignment requires coordinator/admin.';
    } else if (assignMsg.classList.contains('warn')) {
      assignMsg.className = 'form-message';
      assignMsg.textContent = '';
    }
  }

  async function refreshMe() {
    if (!state.auth.token) { renderAuth(); return; }
    try {
      const me = await api('/api/me');
      state.auth.username = me.username;
      state.auth.role = me.role;
      state.auth.permissions = me.permissions || [];
      localStorage.setItem('rr_token', state.auth.token);
    } catch (e) {
      // token invalid/expired server-side
      state.auth = { token:'', username:'', role:'', permissions:[] };
      localStorage.removeItem('rr_token');
    }
    renderAuth();
  }

  async function loginSubmit(e) {
    e.preventDefault();
    const msg = $('loginMessage');
    msg.className = 'form-message';
    msg.textContent = 'Signing in...';
    try {
      const username = $('loginUsername').value.trim();
      const password = $('loginPassword').value;
      const out = await api('/api/login', { method:'POST', body: JSON.stringify({ username, password }) });
      state.auth = { token: out.token, username: out.username, role: out.role, permissions: out.permissions || [] };
      localStorage.setItem('rr_token', state.auth.token);
      msg.className = 'form-message success';
      msg.textContent = 'Signed in as ' + out.username + ' (' + out.role + ').';
      $('loginPassword').value = '';
      renderAuth();
      toast('Signed in as ' + out.username + '.', 'success');
      await loadAll();
    } catch (err) {
      msg.className = 'form-message error';
      msg.textContent = err.message || 'Sign-in failed.';
      toast('Sign-in failed: ' + (err.message || 'error'), 'error');
    }
  }

  async function logout() {
    const msg = $('loginMessage');
    try { if (state.auth.token) await api('/api/logout', { method:'POST', body: '{}' }); } catch {}
    state.auth = { token:'', username:'', role:'', permissions:[] };
    localStorage.removeItem('rr_token');
    renderAuth();
    msg.className = 'form-message success';
    msg.textContent = 'Signed out.';
    toast('Signed out.', 'success');
    await loadAll();
  }

  // -------------------- Wiring / Init --------------------
  function bindEvents() {
    $('requestForm').addEventListener('submit', submitRequest);
    $('clearFormBtn').addEventListener('click', () => { $('requestForm').reset(); $('householdInput').value=4; $('formMessage').textContent=''; $('formMessage').className='form-message'; previewPriority(); });
    $('refreshStatusBtn').addEventListener('click', loadAll);
    $('refreshAuditBtn').addEventListener('click', loadAll);
    $('assignBtn').addEventListener('click', assignSelected);
    $('statusFilter').addEventListener('change', renderCommandQueue);
    $('exportCsvBtn').addEventListener('click', exportCsv);
    $('syncBtn').addEventListener('click', () => syncOutbox(true));
    $('loadDemoBtn').addEventListener('click', loadDemoScenario);
    $('loginBtn').addEventListener('click', () => showPage('account'));
    $('loginForm').addEventListener('submit', loginSubmit);
    $('logoutBtn').addEventListener('click', logout);

    // reduce motion
    $('reduceMotionBtn').addEventListener('click', () => {
      const on = !document.body.classList.contains('reduce-motion');
      document.body.classList.toggle('reduce-motion', on);
      $('reduceMotionBtn').setAttribute('aria-pressed', String(on));
      if (window.__restartContour) window.__restartContour();
    });

    // keyboard shortcut
    window.addEventListener('keydown', (e) => {
      if (e.key === 'g' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); showPage('command'); }
    });
  }

  async function init() {
    bindEvents();
    showPage('home');
    renderNetwork();
    previewPriority();
    setSeverity('CALM');
    renderAuth();
    initContour();
    await checkFonts();
    await refreshMe();
    await loadAll();
    connectSse();
  }

  function connectSse() {
    try {
      const es = new EventSource('/api/events');
      es.addEventListener('update', () => { loadAll().catch(()=>{}); });
      es.addEventListener('connected', () => { /* ok */ });
      es.onerror = () => { /* browser auto-reconnects */ };
    } catch {}
  }

  init();
})();