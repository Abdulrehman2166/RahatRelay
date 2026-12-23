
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
  const lastTicketKey = 'rr_last_ticket_id';
  const loadOutbox = () => { try { return JSON.parse(localStorage.getItem(storeKey) || '[]'); } catch { return []; } };
  const saveOutbox = (v) => localStorage.setItem(storeKey, JSON.stringify(v));
  const saveLastTicketId = (id) => {
    state.lastTicketId = id || null;
    try {
      if (id) localStorage.setItem(lastTicketKey, id);
      else localStorage.removeItem(lastTicketKey);
    } catch {}
  };

  const state = {
    requests: [],
    resources: [],
    donations: [],
    audit: [],
    outbox: loadOutbox(),
    online: true, // browser-side simulation toggle (server still reachable)
    severity: 'CALM',
    manualSeverity: false,
    lang: localStorage.getItem('rr_lang') === 'ur' ? 'ur' : 'en',
    activeRoute: null,
    selectedTicketId: null,
    lastTicketId: localStorage.getItem(lastTicketKey) || null,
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
  function updateNavGlide() {
    const nav = $('gaugeNav');
    const pill = $('navGlidePill');
    if (!nav || !pill) return;
    const active = nav.querySelector('.gauge-mark.active');
    if (!active || active.offsetParent === null) {
      pill.style.opacity = '0';
      nav.classList.remove('has-glide');
      return;
    }
    const navRect = nav.getBoundingClientRect();
    const btnRect = active.getBoundingClientRect();
    const top = btnRect.top - navRect.top;
    pill.style.opacity = '1';
    pill.style.height = btnRect.height + 'px';
    pill.style.transform = `translate3d(0, ${top.toFixed(1)}px, 0)`;
    nav.classList.add('has-glide');
  }

  function showPage(name) {
    qsa('.page').forEach(p => p.classList.toggle('active', p.id === 'page-' + name));
    qsa('.gauge-mark').forEach(btn => {
      const active = btn.dataset.page === name;
      btn.classList.toggle('active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
      if (active) {
        const group = btn.closest('.nav-group');
        if (group) group.open = true;
      }
    });
    const titles = {home:'Home', resident:'Request help', tracker:'Track request', command:'Dispatch requests', relief:'Food & supplies', logbook:'Activity record', style:'Display settings', guide:'How to use', account:'Sign in / account'};
    $('pageTitle').textContent = titles[name] || 'RahatRelay';
    requestAnimationFrame(updateNavGlide);
    window.scrollTo({top:0, behavior: document.body.classList.contains('reduce-motion') ? 'auto' : 'smooth'});
  }
  qsa('.gauge-mark').forEach(btn => btn.addEventListener('click', () => showPage(btn.dataset.page)));
  qsa('[data-goto]').forEach(btn => btn.addEventListener('click', () => showPage(btn.dataset.goto)));

  // -------------------- Severity / theme --------------------
  const severityToGauge = { CALM: 0.28, WATCH: 0.50, WARNING: 0.72, EMERGENCY: 0.90 };
  const severityLabels = { CALM: 'Calm', WATCH: 'Watch', WARNING: 'Flood warning', EMERGENCY: 'Severe flooding' };
  const severityToFloodLevel = { CALM: 0, WATCH: 1, WARNING: 2, EMERGENCY: 3 };
  function setSeverity(sev, userInitiated = false) {
    if (userInitiated) state.manualSeverity = true;
    state.severity = sev;
    document.body.setAttribute('data-severity', sev);
    $('severitySelect').value = sev;
    $('gaugeState').textContent = severityLabels[sev] || severityLabels.CALM;
    const level = severityToGauge[sev] ?? 0.28;
    const percent = Math.round(level * 100);
    $('gaugeWater').style.width = percent + '%';
    $('gaugeWater').style.height = '100%';
    $('gaugeTrack').setAttribute('aria-valuenow', String(percent));
    $('gaugeDepth').textContent = percent + '%';
    updateMapFlood(sev);
    $('heroFloodLevel').textContent = percent + '%';
    $('heroSeverity').textContent = severityLabels[sev] || severityLabels.CALM;
    refreshCommandRoute();
  }
  $('severitySelect').addEventListener('change', (e) => setSeverity(e.target.value, true));

  // -------------------- Network simulation --------------------
  function renderNetwork() {
    const pill = $('networkPill');
    pill.classList.toggle('offline', !state.online);
    $('netText').textContent = state.online ? 'Online' : 'Offline (simulated)';
    $('toggleNetworkBtn').textContent = state.online ? 'Go Offline' : 'Go Online';
    $('toggleNetworkBtn').setAttribute('aria-pressed', String(!state.online));
    $('formHint').textContent = state.online
      ? 'Demo: your request will be saved for the local response desk. This does not contact emergency services.'
      : 'Offline demo: this browser will save your request and can sync it when you reconnect.';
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
    const need = $('needInput').value;
    const medical = $('medicalInput').checked || need === 'MEDICAL';
    const children = $('childrenInput').checked;
    const elderly = $('elderlyInput').checked;
    const notes = $('notesInput').value.toUpperCase();
    const urgent = need === 'RESCUE' || /TRAPPED|URGENT|NEED_WATER|WATER RISING/.test(notes);
    let score = 0; const reasons = [];
    if (medical) { score += 35; reasons.push('Medical (+35)'); }
    if (children || elderly) {
      score += 25;
      reasons.push(children && elderly ? 'Children and elderly present (+25)' : children ? 'Children present (+25)' : 'Elderly present (+25)');
    }
    if (urgent) { score += 20; reasons.push('Urgent / trapped need (+20)'); }
    const householdPoints = Math.min(10, Math.ceil(household / 3));
    score += householdPoints;
    reasons.push(`Household size (${household}: +${householdPoints})`);
    score = Math.min(100, score);
    const label = score >= 80 ? 'CRITICAL' : score >= 50 ? 'HIGH' : 'NORMAL';
    $('previewScore').textContent = `Priority estimate: ${label} (${score}/100)`;
    $('previewReason').textContent = `${reasons.join(' · ')} · Wait time adds +1/minute (capped); all requests still need team review.`;
  }
  ['householdInput','medicalInput','childrenInput','elderlyInput','needInput','notesInput'].forEach(id => {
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
      const serverRequests = (r.items || []).map(normalizeRequest);
      const serverIds = new Set(serverRequests.map(req => req.id));
      const localRequests = state.outbox
        .filter(item => !serverIds.has(item.id))
        .map(item => {
          const triage = localTriage(item);
          return normalizeRequest({
            ...item,
            status: 'QUEUED_OFFLINE',
            createdAt: item.queuedAt || nowIso(),
            assignedResourceId: null,
            priorityScore: triage.score,
            scoreBreakdown: triage.breakdown,
            source: item.source || 'WEB'
          });
        });
      state.requests = [...serverRequests, ...localRequests];
      state.resources = res.items || [];
      state.donations = d.items || [];
      state.audit = a.items || [];
      renderAll();
      $('lastUpdated').textContent = 'Updated ' + fmtTime(new Date());
      if (!state.manualSeverity) setSeverity(autoSeverity());
      else refreshCommandRoute();
      await refreshSurgeStatus();
    } catch (e) {
      console.error(e);
      toast('Could not load data from server: ' + e.message, 'error');
      renderAll();
    }
  }

  async function verifyLedger() {
    const badge = $('ledgerVerification');
    const button = $('verifyLedgerBtn');
    button.disabled = true;
    badge.hidden = false;
    badge.className = 'ledger-verification checking';
    badge.textContent = 'Checking the complete activity chain…';
    try {
      const result = await api('/api/audit/verify');
      badge.className = 'ledger-verification ' + (result.valid ? 'valid' : 'invalid');
      badge.textContent = `${result.valid ? 'Ledger verified' : 'Integrity problem detected'} — ${result.message}`;
    } catch (error) {
      badge.className = 'ledger-verification invalid';
      badge.textContent = `Could not verify ledger: ${error.message}`;
    } finally {
      button.disabled = false;
    }
  }

  function normalizeRequest(r) {
    return { ...r, status: r.status || 'PENDING', priorityScore: Number(r.priorityScore || 0) };
  }

  function autoSeverity() {
    const pending = state.requests.filter(r => r.status === 'PENDING' || r.status === 'QUEUED_OFFLINE');
    const maxScore = pending.reduce((m,r) => Math.max(m, Number(r.priorityScore||0)), 0);
    const pendingCount = pending.length;
    if (maxScore >= 90 || pendingCount >= 8) return 'EMERGENCY';
    if (maxScore >= 80 || pendingCount >= 5) return 'WARNING';
    if (maxScore >= 50 || pendingCount >= 2) return 'WATCH';
    return 'CALM';
  }

  function priorityLabel(score) {
    if (score >= 80) return {text:'Critical', cls:'high'};
    if (score >= 50) return {text:'High', cls:'medium'};
    return {text:'Low', cls:'low'};
  }
  function scorePill(score) {
    const p = priorityLabel(Number(score||0));
    return '<span class="priority-pill ' + p.cls + '">' + p.text + ' (' + Number(score||0) + ')</span>';
  }
  const statusPresentation = {
    PENDING: {label:'Pending', cls:'pending'},
    ASSIGNED: {label:'Assigned', cls:'assigned'},
    COMPLETED: {label:'Completed', cls:'completed'},
    EXPIRED: {label:'Expired', cls:'expired'},
    REJECTED: {label:'Rejected', cls:'rejected'},
    QUEUED_OFFLINE: {label:'Queued offline', cls:'offline'}
  };
  function statusLabel(status) {
    const presentation = statusPresentation[status];
    return presentation ? presentation.label : status;
  }
  function statusStamp(status) {
    const presentation = statusPresentation[status] || {label:status, cls:'pending'};
    return '<span class="stamp ' + presentation.cls + ' small">' + presentation.label + '</span>';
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
    const dict = (window.RahatFeatures?.CITIZEN_I18N?.[state.lang]) || null;
    const mine = [...state.requests].sort((a,b)=> new Date(b.createdAt)-new Date(a.createdAt)).slice(0, 8);
    tbody.innerHTML = mine.map(r => {
      const needTxt = dict?.needs?.[r.need] || r.need;
      const statTxt = dict?.statuses?.[r.status] || statusLabel(r.status);
      const cls = (statusPresentation[r.status] || { cls: 'pending' }).cls;
      return '<tr><td class="mono" title="' + esc(r.id) + '">' + esc(shortId(r.id)) + '</td><td>' + esc(r.location) + '</td><td>' + esc(needTxt) + '</td><td>' + scorePill(r.priorityScore) + '</td><td><span class="stamp ' + cls + ' small">' + esc(statTxt) + '</span></td></tr>';
    }).join('');
    $('myRequestsEmpty').classList.toggle('show', mine.length === 0);
  }

  function renderCommandQueue() {
    const filter = $('statusFilter').value;
    const canAssign = isSignedIn() && hasPerm('requests.assign');
    const rows = [...state.requests]
      .sort((a,b) => Number(b.priorityScore||0) - Number(a.priorityScore||0) || new Date(a.createdAt)-new Date(b.createdAt))
      .filter(r => filter === 'ALL' ? true : r.status === filter);
    $('adminRequestsTable').innerHTML = rows.map(r => {
      const explanation = Array.isArray(r.scoreBreakdown) ? r.scoreBreakdown.join(' · ') : '';
      const passBtn = r.status === 'ASSIGNED'
        ? `<button class="tide-btn ghost small" type="button" data-pass="${esc(r.id)}" title="Open printable offline QR rescue pass">Rescue Pass</button>`
        : '';
      const completeBtn = r.status === 'ASSIGNED'
        ? `<button class="tide-btn ghost small" type="button" data-complete="${esc(r.id)}" ${canAssign ? '' : 'disabled title="Sign in as coordinator or admin to complete."'}>Complete</button>`
        : '';
      const routeBtn = r.status === 'PENDING'
        ? `<button class="tide-btn ghost small" type="button" data-route="${esc(r.id)}" title="Show Dijkstra route & select ticket">Route</button>`
        : '';
      const actionCell = `<div class="table-actions">${routeBtn}${passBtn}${completeBtn || (!routeBtn ? '<span class="muted small">—</span>' : '')}</div>`;
      const selectedClass = state.selectedTicketId === r.id ? ' class="selected-row"' : '';
      return `<tr${selectedClass}><td title="${esc(explanation)}">${scorePill(r.priorityScore)}</td><td class="mono" title="${esc(r.id)}"><button type="button" class="link-ticket-btn" data-select-ticket="${esc(r.id)}">${esc(shortId(r.id))}</button></td><td>${esc(r.area || '-')}</td><td>${esc(r.location)}</td><td>${esc(r.need)}</td><td class="mono">${esc(r.householdSize)}</td><td>${statusStamp(r.status)}</td><td>${actionCell}</td></tr>`;
    }).join('');
    qsa('[data-complete]').forEach(btn => btn.addEventListener('click', () => completeRequest(btn.dataset.complete)));
    qsa('[data-pass]').forEach(btn => btn.addEventListener('click', () => openRescuePassById(btn.dataset.pass)));
    qsa('[data-route], [data-select-ticket]').forEach(btn => {
      btn.addEventListener('click', () => selectTicketForRoute(btn.dataset.route || btn.dataset.selectTicket));
    });
    $('adminRequestsEmpty').classList.toggle('show', rows.length === 0);
  }

  function renderAssignControls() {
    const pending = [...state.requests].filter(r => r.status === 'PENDING').sort((a,b)=>Number(b.priorityScore||0)-Number(a.priorityScore||0));
    const free = state.resources.filter(r => r.available);
    const reqSel = $('assignRequestSelect');
    const resSel = $('assignResourceSelect');
    const prevReq = state.selectedTicketId || reqSel.value;
    const prevRes = resSel.value;
    reqSel.innerHTML = pending.length ? pending.map(r => `<option value="${esc(r.id)}">${esc(shortId(r.id))} — ${esc(r.area)} — ${esc(r.need)} (${esc(r.priorityScore)})</option>`).join('') : '<option value="">No pending requests</option>';
    resSel.innerHTML = free.length ? free.map(r => `<option value="${esc(r.id)}">${esc(r.id)} — ${esc(r.name)} (${esc(r.type)} · ${esc(r.area)})</option>`).join('') : '<option value="">No available resources</option>';
    if (prevReq && pending.some(r => r.id === prevReq)) reqSel.value = prevReq;
    if (prevRes && free.some(r => r.id === prevRes)) resSel.value = prevRes;
    if (!state.selectedTicketId && reqSel.value) state.selectedTicketId = reqSel.value;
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

  function mapPoint(area, index, resource=false) {
    const sector = String(area || '').toUpperCase().match(/(?:SECTOR\s*)?([ABCD])$/);
    const centers = {
      A: [162, 108],
      B: [478, 108],
      C: [162, 282],
      D: [478, 282]
    };
    const center = sector ? centers[sector[1]] : [320, 180];
    const step = resource ? index + 3 : index;
    return {
      x: center[0] + ((step % 5) - 2) * 22,
      y: center[1] + (Math.floor(step / 5) % 3 - 1) * 22
    };
  }

  function renderSituationMap() {
    const requestLayer = $('mapRequestPins');
    const resourceLayer = $('mapResourcePins');
    if (!requestLayer || !resourceLayer) return;
    requestLayer.replaceChildren();
    resourceLayer.replaceChildren();
    const svgNs = 'http://www.w3.org/2000/svg';

    state.requests
      .filter(request => request.status === 'PENDING' || request.status === 'QUEUED_OFFLINE')
      .forEach((request, index) => {
        const label = priorityLabel(Number(request.priorityScore || 0));
        const severity = label.cls === 'high' ? 'critical' : label.cls === 'medium' ? 'high' : 'normal';
        const point = mapPoint(request.area, index);
        const marker = document.createElementNS(svgNs, 'g');
        marker.setAttribute('class', `map-pin request-pin ${severity}`);
        marker.setAttribute('transform', `translate(${point.x} ${point.y})`);
        marker.setAttribute('aria-label', `${severity} request in ${request.area}: ${request.location}`);
        const title = document.createElementNS(svgNs, 'title');
        title.textContent = `${severity} request — ${request.area}: ${request.location} (${request.priorityScore})`;
        const circle = document.createElementNS(svgNs, 'circle');
        circle.setAttribute('r', '11');
        const text = document.createElementNS(svgNs, 'text');
        text.textContent = severity === 'critical' ? '!' : severity === 'high' ? 'H' : 'R';
        marker.append(title, circle, text);
        requestLayer.appendChild(marker);
      });

    state.resources.forEach((resource, index) => {
      const point = mapPoint(resource.area, index, true);
      const marker = document.createElementNS(svgNs, 'g');
      marker.setAttribute('class', `map-pin resource-pin ${resource.available ? 'available' : 'unavailable'}`);
      marker.setAttribute('transform', `translate(${point.x} ${point.y})`);
      marker.setAttribute('aria-label', `${resource.name}, ${resource.available ? 'available' : 'assigned'}, ${resource.area}`);
      const title = document.createElementNS(svgNs, 'title');
      title.textContent = `${resource.name} — ${resource.available ? 'available' : 'assigned'} — ${resource.area}`;
      const circle = document.createElementNS(svgNs, 'circle');
      circle.setAttribute('r', '9');
      const text = document.createElementNS(svgNs, 'text');
      text.textContent = resource.type === 'BOAT' ? 'B' : resource.type === 'MEDICAL_TEAM' ? 'M' : 'T';
      marker.append(title, circle, text);
      resourceLayer.appendChild(marker);
    });

    renderMapRoads();
    $('mapUpdatedAt').textContent = `Updated ${fmtTime(new Date())}`;
  }

  const SECTOR_HUBS = {
    'Sector A': [162, 108],
    'Sector B': [478, 108],
    'Sector C': [162, 282],
    'Sector D': [478, 282]
  };

  function canonicalMapSector(raw, fallback = 'Sector A') {
    const m = String(raw || '').toUpperCase().match(/(?:SECTOR\s*)?([ABCD])\b/);
    return m ? `Sector ${m[1]}` : fallback;
  }

  function selectTicketForRoute(ticketId) {
    if (!ticketId) return;
    state.selectedTicketId = ticketId;
    if ($('assignRequestSelect') && [...$('assignRequestSelect').options].some(o => o.value === ticketId)) {
      $('assignRequestSelect').value = ticketId;
    }
    renderCommandQueue();
    refreshCommandRoute();
  }

  async function refreshCommandRoute() {
    const banner = $('routeTelemetryBanner');
    const targetReq = state.requests.find(r => r.id === (state.selectedTicketId || $('assignRequestSelect')?.value))
      || state.requests.find(r => r.status === 'PENDING' || r.status === 'ASSIGNED');
    const selectedRes = state.resources.find(r => r.id === ($('assignResourceSelect')?.value))
      || state.resources.find(r => targetReq?.assignedResourceId && r.id === targetReq.assignedResourceId)
      || state.resources.find(r => r.available && canonicalMapSector(r.area, '') !== canonicalMapSector(targetReq?.area, ''))
      || state.resources[0];

    const toSector = canonicalMapSector(targetReq?.area, 'Sector D');
    const defaultFrom = toSector === 'Sector A' ? 'Sector B' : 'Sector A';
    const fromSector = canonicalMapSector(selectedRes?.area, defaultFrom);
    const floodLevel = severityToFloodLevel[state.severity] ?? 0;

    try {
      const plan = await api(`/api/routes/shortest?from=${encodeURIComponent(fromSector)}&to=${encodeURIComponent(toSector)}&floodLevel=${floodLevel}`);
      state.activeRoute = plan;
      renderMapRoads();
      if (banner) {
        if (plan.routeAvailable) {
          const blockedCount = (plan.blockedRoads || []).length;
          banner.className = 'route-banner valid';
          banner.innerHTML = `<strong>Dijkstra route (${esc(fromSector)} → ${esc(toSector)}):</strong> ${esc(plan.path.join(' → '))} · Distance <code>${plan.distance}</code> · ${blockedCount} flooded road(s) avoided (Flood level ${floodLevel}).`;
        } else {
          banner.className = 'route-banner blocked';
          banner.innerHTML = `<strong>Route alert:</strong> No passable road between <strong>${esc(fromSector)}</strong> and <strong>${esc(toSector)}</strong> at flood level ${floodLevel} — consider boat / helicopter dispatch.`;
        }
      }
    } catch (err) {
      if (banner) {
        banner.className = 'route-banner';
        banner.textContent = `Route planner ready (${fromSector} → ${toSector}).`;
      }
    }
  }

  function renderMapRoads() {
    const roadLayer = $('mapRoadLayer');
    if (!roadLayer) return;
    roadLayer.replaceChildren();
    const plan = state.activeRoute;
    if (!plan || !Array.isArray(plan.roads)) return;
    const svgNs = 'http://www.w3.org/2000/svg';

    const activePairs = new Set();
    if (plan.routeAvailable && Array.isArray(plan.path)) {
      for (let i = 0; i < plan.path.length - 1; i++) {
        activePairs.add(`${plan.path[i]}|${plan.path[i + 1]}`);
        activePairs.add(`${plan.path[i + 1]}|${plan.path[i]}`);
      }
    }

    plan.roads.forEach(road => {
      const p1 = SECTOR_HUBS[road.from];
      const p2 = SECTOR_HUBS[road.to];
      if (!p1 || !p2) return;
      const isActive = !road.blocked && activePairs.has(`${road.from}|${road.to}`);
      const line = document.createElementNS(svgNs, 'line');
      line.setAttribute('x1', p1[0]);
      line.setAttribute('y1', p1[1]);
      line.setAttribute('x2', p2[0]);
      line.setAttribute('y2', p2[1]);
      line.setAttribute('class', `map-road-edge ${road.blocked ? 'blocked' : isActive ? 'active' : 'passable'}`);
      const title = document.createElementNS(svgNs, 'title');
      title.textContent = `${road.name} (${road.from} ↔ ${road.to}, w=${road.weight}) — ${road.blocked ? 'FLOODED / BLOCKED' : 'Passable'}`;
      line.appendChild(title);
      roadLayer.appendChild(line);

      if (road.blocked) {
        const mx = (p1[0] + p2[0]) / 2;
        const my = (p1[1] + p2[1]) / 2;
        const badge = document.createElementNS(svgNs, 'g');
        badge.setAttribute('transform', `translate(${mx} ${my})`);
        badge.setAttribute('class', 'road-blocked-mark');
        const c = document.createElementNS(svgNs, 'circle');
        c.setAttribute('r', '9');
        const t = document.createElementNS(svgNs, 'text');
        t.setAttribute('y', '3.5');
        t.textContent = '✕';
        badge.append(c, t);
        roadLayer.appendChild(badge);
      }
    });
  }

  function renderDonations() {
    const canClaim = isSignedIn() && hasPerm('donations.claim');
    const sorted = [...state.donations];
    $('donationsTable').innerHTML = sorted.map(d => {
      const expStatus = d.expiryStatus || 'OK';
      const expLabel = d.remainingLabel || fmtTime(d.expiresAt);
      const isExpired = expStatus === 'EXPIRED';
      const expTone = expStatus === 'EXPIRING_SOON' ? 'soon' : isExpired ? 'expired' : 'ok';
      const badgeTitle = expStatus === 'EXPIRING_SOON'
        ? 'EXPIRING SOON'
        : isExpired ? 'EXPIRED' : 'FRESH';
      const disabled = !canClaim || Number(d.remainingBoxes) < 5 || isExpired;
      const disabledHint = isExpired
        ? 'Expired batch — cannot be claimed (server rejects with 409 Conflict).'
        : !canClaim
          ? 'Sign in as coordinator or admin to claim supplies.'
          : Number(d.remainingBoxes) < 5
            ? 'At least 5 boxes must remain to claim.'
            : 'Claim 5 boxes safely.';
      return `
        <tr class="${isExpired ? 'row-expired' : expStatus === 'EXPIRING_SOON' ? 'row-expiring' : ''}">
          <td class="mono">${esc(d.id)}</td>
          <td>${esc(d.donorName)}</td>
          <td>${esc(d.category)}</td>
          <td class="mono">${esc(d.remainingBoxes)} / ${esc(d.totalBoxes || d.remainingBoxes)}</td>
          <td><span class="expiry-pill ${expTone}">${esc(badgeTitle)} · ${esc(expLabel)}</span></td>
          <td><button class="tide-btn ghost small" data-claim="${esc(d.id)}" ${disabled ? 'disabled' : ''} title="${esc(disabledHint)}">${isExpired ? 'Expired' : 'Claim 5'}</button></td>
        </tr>
      `;
    }).join('');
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
    const heroTicket = $('heroTicketId');
    if (heroTicket) heroTicket.textContent = shortId(state.lastTicketId || (state.requests[0] && state.requests[0].id) || 'RR-2048');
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
    const dict = window.RahatFeatures?.CITIZEN_I18N?.[state.lang];
    $('trackNeed').textContent = dict?.needs?.[r.need] || r.need;
    $('trackPriority').textContent = `${r.priorityScore} (${priorityLabel(Number(r.priorityScore||0)).text})`;
    $('trackStatus').textContent = dict?.statuses?.[r.status] || statusLabel(r.status);
    if ($('trackResource')) $('trackResource').textContent = r.assignedResourceId || '-';
    const stamp = $('trackStamp');
    stamp.textContent = dict?.statuses?.[r.status] || statusLabel(r.status);
    const presentation = statusPresentation[r.status];
    stamp.className = 'stamp ' + (presentation ? presentation.cls : 'pending');
    $('trackNote').textContent = r.notes ? ('Note: ' + r.notes) : 'No additional notes.';
    const gpsCoords = extractGpsCoords(`${r.location || ''} ${r.notes || ''}`);
    if ($('trackMapWrap') && $('trackMapLink')) {
      if (gpsCoords) {
        $('trackMapWrap').style.display = 'inline-flex';
        $('trackMapLink').href = `https://www.openstreetmap.org/?mlat=${gpsCoords.lat}&mlon=${gpsCoords.lng}#map=16/${gpsCoords.lat}/${gpsCoords.lng}`;
        $('trackMapLink').textContent = `Open pinned GPS (${gpsCoords.lat.toFixed(4)}, ${gpsCoords.lng.toFixed(4)}) ↗`;
      } else {
        $('trackMapWrap').style.display = 'none';
      }
    }
    if ($('viewTrackerPassBtn')) $('viewTrackerPassBtn').dataset.ticketId = r.id;
    // stepper
    const order = ['PENDING','ASSIGNED','ENROUTE','COMPLETED'];
    const terminalClosed = r.status === 'EXPIRED' || r.status === 'REJECTED';
    let current = r.status === 'QUEUED_OFFLINE' ? 'PENDING' : r.status;
    const idx = terminalClosed ? -1 : Math.max(0, order.indexOf(current));
    qsa('.stepper-step', $('trackStepper')).forEach((el, i) => {
      el.classList.toggle('done', !terminalClosed && i < idx);
      el.classList.toggle('current', !terminalClosed && i === idx);
      const labelSpan = el.querySelector('span:last-child');
      if (labelSpan && dict?.steps?.[i]) labelSpan.textContent = dict.steps[i];
    });
  }

  function updateMapFlood(severity) {
    const levels = { CALM: 0, WATCH: 1, WARNING: 2, EMERGENCY: 3 };
    const level = levels[severity] || 0;
    qsa('.map-zone[data-low-lying="true"]').forEach(zone => {
      zone.classList.remove('flood-watch', 'flood-warning', 'flood-emergency');
      if (level === 1) zone.classList.add('flood-watch');
      if (level === 2) zone.classList.add('flood-warning');
      if (level === 3) zone.classList.add('flood-emergency');
    });
    qsa('.map-risk-label').forEach(label => label.classList.toggle('active', level > 0));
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
    renderSituationMap();
    renderTelemetryCharts();
  }

  // -------------------- Dynamic Skeuomorphic Graphs --------------------
  function renderTelemetryCharts() {
    renderTrendChart();
    renderNeedDonut();
    renderSectorBars();
    const free = state.resources.filter(r => r.available).length;
    const totalRes = Math.max(1, state.resources.length);
    renderRadialGauge('fleetGaugeSvg', free, state.resources.length, free / totalRes, '#FF6B5B', '#F4B860', `${free}/${state.resources.length}`);
    const remFood = state.donations.reduce((s, d) => s + Number(d.remainingBoxes || 0), 0);
    const totFood = state.donations.reduce((s, d) => s + Number(d.totalBoxes || d.remainingBoxes || 0), 0);
    renderRadialGauge('supplyGaugeSvg', remFood, totFood, totFood > 0 ? remFood / totFood : 0, '#44DFD0', '#E0A96D', `${remFood} boxes`);
  }

  function renderTrendChart() {
    const svg = $('trendChartSvg');
    if (!svg) return;
    const meta = $('trendMeta');
    const summary = $('trendSummary');
    const sorted = [...state.requests].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    const series = sorted.slice(-12);
    if (!series.length) {
      svg.innerHTML = `<text x="320" y="114" text-anchor="middle" fill="#90A0BE" font-size="13">No requests yet — add demo data to animate the curve.</text>`;
      if (summary) summary.textContent = '0 tickets plotted';
      return;
    }
    const w = 640, h = 220, padL = 42, padR = 20, padT = 22, padB = 34;
    const plotW = w - padL - padR, plotH = h - padT - padB;
    const stepX = series.length > 1 ? plotW / (series.length - 1) : 0;
    const pts = series.map((r, i) => ({
      x: series.length > 1 ? padL + i * stepX : padL + plotW / 2,
      y: padT + plotH - (Math.max(0, Math.min(100, Number(r.priorityScore || 0))) / 100) * plotH,
      score: Number(r.priorityScore || 0),
      label: r.area || 'Zone',
      need: r.need || ''
    }));
    const avgPts = pts.map((p, i) => {
      const slice = pts.slice(Math.max(0, i - 2), i + 1);
      const avg = slice.reduce((s, item) => s + item.score, 0) / slice.length;
      return { x: p.x, y: padT + plotH - (avg / 100) * plotH };
    });
    const smoothPath = (arr) => arr.reduce((d, p, i) => {
      if (i === 0) return `M ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
      const prev = arr[i - 1];
      const cx = ((prev.x + p.x) / 2).toFixed(1);
      return `${d} C ${cx} ${prev.y.toFixed(1)}, ${cx} ${p.y.toFixed(1)}, ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    }, '');
    const lineD = smoothPath(pts);
    const areaD = `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
    const avgD = smoothPath(avgPts);
    const grid = [0, 25, 50, 75, 100].map(val => {
      const y = (padT + plotH - (val / 100) * plotH).toFixed(1);
      return `<line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="rgba(231,220,200,0.09)" stroke-dasharray="4 6"/>
              <text x="${padL - 8}" y="${Number(y) + 4}" text-anchor="end" fill="#8C9DBB" font-size="10" font-family="Martian Mono, monospace">${val}</text>`;
    }).join('');
    const dots = pts.map((p, i) => `
      <g class="chart-node" style="animation-delay:${i * 40}ms">
        <title>${esc(p.label)} · ${esc(p.need)} · Score ${p.score}/100</title>
        <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="7" fill="rgba(255,107,91,0.22)"/>
        <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="3.6" fill="#FF8C7D" stroke="#0C1426" stroke-width="1.6"/>
      </g>`).join('');
    const avgScore = Math.round(pts.reduce((s, p) => s + p.score, 0) / pts.length);
    const peak = Math.max(...pts.map(p => p.score));
    svg.innerHTML = `
      <defs>
        <linearGradient id="coralAreaGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#FF6B5B" stop-opacity="0.46"/>
          <stop offset="70%" stop-color="#FF6B5B" stop-opacity="0.08"/>
          <stop offset="100%" stop-color="#FF6B5B" stop-opacity="0"/>
        </linearGradient>
        <linearGradient id="coralLineGrad" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#E0A96D"/>
          <stop offset="45%" stop-color="#FF6B5B"/>
          <stop offset="100%" stop-color="#FF9A8B"/>
        </linearGradient>
      </defs>
      ${grid}
      <path d="${areaD}" fill="url(#coralAreaGrad)" class="chart-area-fade"/>
      <path d="${avgD}" fill="none" stroke="rgba(224,169,109,0.72)" stroke-width="2" stroke-dasharray="5 5"/>
      <path d="${lineD}" fill="none" stroke="url(#coralLineGrad)" stroke-width="3.2" stroke-linecap="round" class="chart-line-draw"/>
      ${dots}
    `;
    if (meta) meta.textContent = `Avg ${avgScore} · Peak ${peak}`;
    if (summary) summary.textContent = `Last ${series.length} ticket(s) plotted`;
  }

  function renderNeedDonut() {
    const svg = $('needDonutSvg');
    const legend = $('needLegend');
    const badge = $('donutTotalBadge');
    if (!svg || !legend) return;
    const palette = [
      { key: 'RESCUE', label: 'Rescue', color: '#FF6B5B' },
      { key: 'MEDICAL', label: 'Medical', color: '#E0A96D' },
      { key: 'FOOD', label: 'Food & Water', color: '#44DFD0' },
      { key: 'SHELTER', label: 'Shelter', color: '#7AA2FF' }
    ];
    const counts = palette.map(item => ({
      ...item,
      count: state.requests.filter(r => r.need === item.key).length
    }));
    const total = state.requests.length;
    if (badge) badge.textContent = `${total} ticket${total === 1 ? '' : 's'}`;
    const r = 68, cx = 100, cy = 100, c = 2 * Math.PI * r;
    let offset = 0;
    const arcs = total === 0
      ? `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(231,220,200,0.12)" stroke-width="22"/>`
      : counts.filter(item => item.count > 0).map(item => {
          const frac = item.count / total;
          const len = Math.max(0, frac * c - 3);
          const seg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${item.color}" stroke-width="22"
            stroke-linecap="round" stroke-dasharray="${len.toFixed(1)} ${c.toFixed(1)}"
            stroke-dashoffset="${(-offset).toFixed(1)}" transform="rotate(-90 ${cx} ${cy})" class="donut-arc">
            <title>${esc(item.label)}: ${item.count} (${Math.round(frac * 100)}%)</title></circle>`;
          offset += frac * c;
          return seg;
        }).join('');
    svg.innerHTML = `
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(5,9,20,0.65)" stroke-width="26"/>
      ${arcs}
      <circle cx="${cx}" cy="${cy}" r="49" fill="#0F182B" stroke="rgba(231,220,200,0.14)" stroke-width="1.5"/>
      <text x="${cx}" y="${cy - 4}" text-anchor="middle" fill="#F4EDE0" font-size="26" font-weight="700" font-family="Martian Mono, monospace">${total}</text>
      <text x="${cx}" y="${cy + 16}" text-anchor="middle" fill="#90A0BE" font-size="10" letter-spacing="0.12em">TICKETS</text>
    `;
    legend.innerHTML = counts.map(item => {
      const pct = total ? Math.round((item.count / total) * 100) : 0;
      return `<li><span class="donut-dot" style="background:${item.color}"></span><span class="donut-name">${esc(item.label)}</span><strong class="mono">${item.count}</strong><span class="muted small">${pct}%</span></li>`;
    }).join('');
  }

  function renderSectorBars() {
    const el = $('sectorBars');
    if (!el) return;
    const sectors = ['Sector A', 'Sector B', 'Sector C', 'Sector D'];
    const data = sectors.map(sec => ({
      name: sec,
      total: state.requests.filter(r => String(r.area || '').toLowerCase().includes(sec.toLowerCase())).length,
      pending: state.requests.filter(r => String(r.area || '').toLowerCase().includes(sec.toLowerCase()) && (r.status === 'PENDING' || r.status === 'QUEUED_OFFLINE')).length
    }));
    const other = state.requests.filter(r => !sectors.some(s => String(r.area || '').toLowerCase().includes(s.toLowerCase()))).length;
    if (other > 0) data.push({ name: 'Other', total: other, pending: state.requests.filter(r => !sectors.some(s => String(r.area || '').toLowerCase().includes(s.toLowerCase())) && (r.status === 'PENDING' || r.status === 'QUEUED_OFFLINE')).length });
    const maxVal = Math.max(1, ...data.map(d => d.total));
    el.innerHTML = data.map(d => {
      const pct = Math.round((d.total / maxVal) * 100);
      return `<div class="sector-bar-row">
        <div class="sector-bar-meta"><span>${esc(d.name)}</span><span class="mono">${d.total} total · <em style="color:#FF8C7D;font-style:normal">${d.pending} open</em></span></div>
        <div class="sector-bar-track"><i style="width:${pct}%"></i></div>
      </div>`;
    }).join('');
  }

  function renderRadialGauge(id, val, total, ratio, colorA, colorB, label) {
    const svg = $(id);
    if (!svg) return;
    const clamped = Math.max(0, Math.min(1, Number(ratio || 0)));
    const r = 64, cx = 90, cy = 92;
    const arcLen = Math.PI * r;
    const dash = (clamped * arcLen).toFixed(1);
    const pct = Math.round(clamped * 100);
    const gid = `rg_${id}`;
    svg.innerHTML = `
      <defs>
        <linearGradient id="${gid}" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="${colorA}"/>
          <stop offset="100%" stop-color="${colorB}"/>
        </linearGradient>
      </defs>
      <path d="M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}" fill="none" stroke="rgba(231,220,200,0.12)" stroke-width="14" stroke-linecap="round"/>
      <path d="M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}" fill="none" stroke="url(#${gid})" stroke-width="14" stroke-linecap="round" stroke-dasharray="${dash} ${arcLen.toFixed(1)}" class="radial-arc"/>
      <text x="${cx}" y="${cy - 18}" text-anchor="middle" fill="#F4EDE0" font-size="22" font-weight="700" font-family="Martian Mono, monospace">${pct}%</text>
      <text x="${cx}" y="${cy}" text-anchor="middle" fill="#9EB0CE" font-size="11">${esc(label)}</text>
    `;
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
      saveLastTicketId(r.id);
      msg.className='form-message success';
      msg.textContent = `Ticket created: ${r.id}. Priority score ${r.priorityScore}.`;
      toast('Request submitted to command desk.', 'success');
      $('requestForm').reset();
      $('householdInput').value = 4;
      resetLocationPickerState();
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
        priorityScore: localTriage(payload).score,
        scoreBreakdown: localTriage(payload).breakdown,
        source: payload.source || 'WEB'
      });
    }
    saveLastTicketId(payload.id);
    renderAll();
  }

  function localTriage(p) {
    let score = 0;
    const breakdown = [];
    if (p.medical || p.need === 'MEDICAL') { score += 35; breakdown.push('Medical (+35)'); }
    if (p.children || p.elderly) {
      score += 25;
      breakdown.push(p.children && p.elderly ? 'Children and elderly present (+25)' : p.children ? 'Children present (+25)' : 'Elderly present (+25)');
    }
    if (p.need === 'RESCUE' || /TRAPPED|URGENT|NEED_WATER|WATER RISING/i.test(p.notes || '')) {
      score += 20;
      breakdown.push('Urgent / trapped need (+20)');
    }
    const household = Math.max(1, Number(p.householdSize || 1));
    const householdPoints = Math.min(10, Math.ceil(household / 3));
    score += householdPoints;
    breakdown.push(`Household size (${household}: +${householdPoints})`);
    breakdown.push('Wait 0m (+0)');
    return { score: Math.min(100, score), breakdown };
  }

  function parseSmsPreview(message) {
    if (!message || message.length > 160) throw new Error('Enter a message up to 160 characters.');
    const parts = message.trim().split('#');
    if (parts.length !== 5 || parts[0].trim().toUpperCase() !== 'RR') {
      throw new Error('Use RR#ZONE#PEOPLE#FLAGS#NEED format.');
    }
    const zone = parts[1].trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9 _-]{1,39}$/.test(zone)) throw new Error('Zone must be 2-40 letters/numbers.');
    const householdSize = Number(parts[2].trim());
    if (!Number.isInteger(householdSize) || householdSize < 1 || householdSize > 30) {
      throw new Error('People count must be between 1 and 30.');
    }
    const flags = parts[3].trim() ? parts[3].split(',').map(flag => flag.trim().toUpperCase()) : [];
    const allowed = new Set(['MED', 'KID', 'ELDERLY', 'TRAPPED', 'URGENT']);
    if (flags.some(flag => !allowed.has(flag)) || new Set(flags).size !== flags.length) {
      throw new Error('Flags may be MED, KID, ELDERLY, TRAPPED or URGENT (no duplicates).');
    }
    const needCode = parts[4].trim().toUpperCase();
    const needs = {
      NEED_WATER: 'RESCUE', NEED_RESCUE: 'RESCUE',
      NEED_MEDICAL: 'MEDICAL', NEED_FOOD: 'FOOD', NEED_SHELTER: 'SHELTER'
    };
    if (!needs[needCode]) throw new Error('Choose a supported NEED_* code.');
    const notes = `SMS bridge: ${needCode}${flags.includes('TRAPPED') ? '; TRAPPED' : ''}${flags.includes('URGENT') ? '; URGENT' : ''}`;
    return {
      location: zone, area: zone, householdSize, need: needs[needCode],
      medical: flags.includes('MED'), children: flags.includes('KID'),
      elderly: flags.includes('ELDERLY'), notes
    };
  }

  function previewSmsPayload() {
    const preview = $('smsPayloadPreview');
    try {
      const parsed = parseSmsPreview($('smsPayloadInput').value);
      const score = localTriage(parsed);
      preview.className = 'sms-preview valid';
      preview.textContent = `Parsed: ${parsed.area} · ${parsed.householdSize} people · ${parsed.need} · ${score.score}/100. ${score.breakdown.join(' · ')}`;
      $('submitSmsBtn').disabled = false;
      return parsed;
    } catch (error) {
      preview.className = 'sms-preview invalid';
      preview.textContent = `Cannot parse: ${error.message}`;
      $('submitSmsBtn').disabled = true;
      return null;
    }
  }

  async function submitSmsPayload() {
    const parsed = previewSmsPayload();
    if (!parsed) return;
    const smsPayload = $('smsPayloadInput').value.trim();
    const payload = { id: uid(), ...parsed, source: 'SMS_BRIDGE', smsPayload };
    if (!state.online) {
      queueLocalTicket(payload);
      toast('SMS demo request saved to the local outbox.', 'warn');
      showPage('tracker');
      return;
    }
    try {
      const response = await api('/api/sms-bridge', {
        method: 'POST',
        body: JSON.stringify({ id: payload.id, message: smsPayload })
      });
      saveLastTicketId(response.request.id);
      await loadAll();
      toast(`SMS demo request created: ${shortId(response.request.id)}.`, 'success');
      showPage('tracker');
    } catch (error) {
      queueLocalTicket(payload);
      toast(`Server unavailable. SMS demo request queued locally (${error.message}).`, 'warn');
      showPage('tracker');
    }
  }

  async function recommendAndAssign() {
    if (!isSignedIn() || !hasPerm('requests.assign')) {
      showPage('account');
      toast('Sign in as a coordinator or admin to use recommendations.', 'warn');
      return;
    }
    const requestId = $('assignRequestSelect').value;
    const button = $('recommendAssignBtn');
    const message = $('recommendedResourceText');
    if (!requestId) {
      message.textContent = 'Select a pending request first.';
      return;
    }
    button.disabled = true;
    message.textContent = 'Finding the best available team…';
    try {
      const result = await api(`/api/requests/${encodeURIComponent(requestId)}/recommend-resource`);
      const recommendation = result.recommendation;
      if (!recommendation) {
        message.textContent = 'No available resource can be recommended right now.';
        return;
      }
      message.textContent = `${recommendation.name} (${recommendation.type}) — ${recommendation.reason}`;
      $('assignResourceSelect').value = recommendation.id;
      await assignSelected();
    } catch (error) {
      message.textContent = `Recommendation unavailable: ${error.message}`;
    } finally {
      button.disabled = false;
    }
  }

  function updateSurgeStatus(status) {
    const banner = $('surgeStatus');
    const button = $('runSurgeBtn');
    if (!banner || !button) return;
    banner.className = 'surge-status' + (status.slaAlerts ? ' invalid' : status.active ? ' checking' : '');
    banner.textContent = `${status.message} (${status.submitted}/${status.planned} added; ${status.slaAlerts} SLA alerts)`;
    button.disabled = status.active || !hasPerm('demo.surge');
    button.textContent = status.active ? 'Surge running…' : 'Run Crisis Surge';
  }

  async function refreshSurgeStatus() {
    if (!isSignedIn() || !hasPerm('demo.surge')) return;
    try {
      updateSurgeStatus(await api('/api/demo/surge/status'));
    } catch (error) {
      $('surgeStatus').textContent = `Could not load surge status: ${error.message}`;
    }
  }

  async function runCrisisSurge() {
    const button = $('runSurgeBtn');
    if (!isSignedIn() || !hasPerm('demo.surge')) {
      showPage('account');
      toast('Sign in as a coordinator or admin to run the crisis demo.', 'warn');
      return;
    }
    button.disabled = true;
    $('surgeStatus').textContent = 'Starting the crisis surge…';
    try {
      updateSurgeStatus(await api('/api/demo/surge', { method: 'POST', body: '{}' }));
      await loadAll();
    } catch (error) {
      button.disabled = false;
      $('surgeStatus').textContent = `Crisis surge could not start: ${error.message}`;
      toast('Crisis surge could not start: ' + error.message, 'error');
    }
  }

  async function syncOutbox(manual=false) {
    if (!state.outbox.length) { if (manual) toast('Outbox is empty.', 'warn'); return; }
    if (!state.online) { toast('Still offline. Cannot sync.', 'warn'); return; }
    let ok = 0, fail = 0;
    const remaining = [];
    for (const item of state.outbox) {
      try {
        if (item.source === 'SMS_BRIDGE' && item.smsPayload) {
          await api('/api/sms-bridge', { method:'POST', body: JSON.stringify({ id: item.id, message: item.smsPayload }) });
        } else {
          await api('/api/requests', { method:'POST', body: JSON.stringify(item) });
        }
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

  async function completeRequest(requestId) {
    if (!isSignedIn() || !hasPerm('requests.assign')) {
      showPage('account');
      toast('Sign in as a coordinator or admin to complete requests.', 'warn');
      return;
    }
    try {
      await api(`/api/requests/${encodeURIComponent(requestId)}/complete`, { method:'POST', body:'{}' });
      toast(`Marked ${shortId(requestId)} completed and released its team.`, 'success');
      await loadAll();
    } catch (err) {
      toast('Could not complete request: ' + (err.message || 'error'), 'error');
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
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'rahatrelay-requests.csv';
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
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
      { id: 'font-urdu', family: 'Noto Nastaliq Urdu', sample: '16px "Noto Nastaliq Urdu"', text: 'اردو' },
    ];
    let loadedCount = 0;
    for (const c of checks) {
      let loaded = false;
      try {
        if (document.fonts && document.fonts.check) {
          // Trigger load attempt then check (Urdu needs an actual Urdu sample).
          const sampleText = c.text || 'BESbswy';
          await document.fonts.load(c.sample, sampleText);
          loaded = document.fonts.check(c.sample, sampleText);
          // Some browsers return true for fallback; do a width compare for Latin fonts.
          if (loaded && c.id !== 'font-urdu') loaded = fontWidthDiffers(c.family);
        }
      } catch {}
      const el = $(c.id);
      if (el) { el.textContent = loaded ? 'LOADED' : 'FALLBACK'; el.className = 'font-badge ' + (loaded ? 'loaded' : 'fallback'); }
      if (loaded) loadedCount++;
    }
    const mini = $('fontStatusMini');
    if (mini) mini.textContent = `Fonts: ${loadedCount}/4 loaded`;
  }

  function fontWidthDiffers(family, sample) {
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const text = sample || 'mmmmmmmmmmlliWWWWW';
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

  // -------------------- Auth --------------------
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
    const canVerify = signedIn && hasPerm('audit.verify');
    const canRunSurge = signedIn && hasPerm('demo.surge');
    $('assignBtn').disabled = !canAssign;
    $('assignBtn').title = canAssign ? '' : 'Sign in as coordinator/admin to assign.';
    if ($('recommendAssignBtn')) {
      $('recommendAssignBtn').disabled = !canAssign;
      $('recommendAssignBtn').title = canAssign ? '' : 'Sign in as coordinator/admin to use recommendations.';
    }
    if ($('verifyLedgerBtn')) {
      $('verifyLedgerBtn').disabled = !canVerify;
      $('verifyLedgerBtn').title = canVerify ? '' : 'Sign in as coordinator/admin to verify the ledger.';
    }
    if ($('generateSitrepBtn')) {
      const canSitrep = canAssign || canVerify;
      $('generateSitrepBtn').disabled = !canSitrep;
      $('generateSitrepBtn').title = canSitrep ? 'Generate printable SITREP report' : 'Sign in as coordinator or admin to generate a SITREP.';
    }
    if ($('coordinatorInput')) {
      $('coordinatorInput').value = signedIn ? `${state.auth.username} (${state.auth.role})` : 'Not signed in';
    }
    $('assignSignInBtn').hidden = canAssign;
    $('runSurgeBtn').disabled = !canRunSurge;
    if (!canRunSurge && !$('surgeStatus').textContent.includes('SLA alert')) {
      $('surgeStatus').textContent = 'Sign in as a coordinator or admin to run this demo.';
    }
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

  // -------------------- Scroll progress --------------------
  function initScrollProgress() {
    const bar = $('scrollProgress');
    if (!bar) return;
    let queued = false;
    function update() {
      queued = false;
      const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      const pct = Math.min(100, Math.max(0, (window.scrollY / max) * 100));
      bar.style.width = pct.toFixed(2) + '%';
    }
    window.addEventListener('scroll', () => {
      if (!queued) { queued = true; requestAnimationFrame(update); }
    }, { passive: true });
    window.addEventListener('resize', update, { passive: true });
    update();
  }

  // -------------------- 3D Tilt & Glass Sheen --------------------
  function initTiltCards() {
    const prefersReduced = () =>
      document.body.classList.contains('reduce-motion') ||
      (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    const selector = '.hero-visual, .capability-card, .story-card, .kpi, .info-card, .paper-card, .hero-copy-main';
    document.querySelectorAll(selector).forEach((el) => {
      if (el.dataset.tiltBound) return;
      el.dataset.tiltBound = '1';
      el.addEventListener('pointermove', (e) => {
        if (prefersReduced()) return;
        const rect = el.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const px = (e.clientX - rect.left) / rect.width;
        const py = (e.clientY - rect.top) / rect.height;
        el.style.setProperty('--mx', (px * 100).toFixed(1) + '%');
        el.style.setProperty('--my', (py * 100).toFixed(1) + '%');
        const strength = el.classList.contains('hero-visual') ? 5.5
          : el.classList.contains('paper-card') || el.classList.contains('hero-copy-main') ? 0
          : 4.5;
        if (strength > 0) {
          el.classList.add('tilt-card');
          el.style.setProperty('--rx', ((0.5 - py) * strength).toFixed(2) + 'deg');
          el.style.setProperty('--ry', ((px - 0.5) * strength).toFixed(2) + 'deg');
        }
      }, { passive: true });
      el.addEventListener('pointerleave', () => {
        el.style.removeProperty('--rx');
        el.style.removeProperty('--ry');
        el.classList.remove('tilt-card');
      });
    });
  }

  // -------------------- Interactive Location Picker & Current GPS --------------------
  const LOCATION_PRESETS = [
    { id: 'sec-a-school', area: 'Sector A', label: 'Street 4, near Govt School', x: 145, y: 58 },
    { id: 'sec-a-canal', area: 'Sector A', label: 'Canal View Point', x: 235, y: 92 },
    { id: 'sec-b-bridge', area: 'Sector B', label: 'Main Market Bridge', x: 420, y: 58 },
    { id: 'sec-b-clinic', area: 'Sector B', label: 'Riverbank Clinic Gate', x: 520, y: 92 },
    { id: 'sec-c-stand', area: 'Sector C', label: 'Highland Bus Stand', x: 145, y: 162 },
    { id: 'sec-c-bakery', area: 'Sector C', label: 'City Bakery Relief Point', x: 235, y: 194 },
    { id: 'sec-d-mosque', area: 'Sector D', label: 'Mosque Courtyard, Block D', x: 420, y: 162 },
    { id: 'sec-d-pump', area: 'Sector D', label: 'Drainage Pumping Station', x: 520, y: 194 }
  ];
  let detectedGpsRecord = null;

  function extractGpsCoords(text) {
    const match = String(text || '').match(/(-?\d{1,2}\.\d{3,7})\s*,\s*(-?\d{1,3}\.\d{3,7})/);
    if (!match) return null;
    const lat = Number(match[1]);
    const lng = Number(match[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
    return { lat, lng };
  }

  function inferSectorFromPoint(x, y) {
    const right = Number(x) >= 320;
    const bottom = Number(y) >= 120;
    if (!right && !bottom) return 'Sector A';
    if (right && !bottom) return 'Sector B';
    if (!right && bottom) return 'Sector C';
    return 'Sector D';
  }

  function inferSectorFromPlace(placeText, fallbackArea) {
    const match = String(placeText || '').toUpperCase().match(/SECTOR\s*([ABCD])\b/);
    return match ? `Sector ${match[1]}` : (fallbackArea || 'Sector A');
  }

  function formatGpsLocation(lat, lng, accuracyMeters, placeName) {
    const latStr = Number(lat).toFixed(5);
    const lngStr = Number(lng).toFixed(5);
    const shortCoords = `(${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)})`;
    const cleanPlace = String(placeName || '').replace(/\s+/g, ' ').trim();
    if (cleanPlace) {
      const combined = `${cleanPlace} ${shortCoords}`;
      if (combined.length <= 80) return combined;
      const room = Math.max(12, 80 - shortCoords.length - 2);
      return `${cleanPlace.slice(0, room).trim()}… ${shortCoords}`;
    }
    const acc = Number.isFinite(Number(accuracyMeters)) && Number(accuracyMeters) > 0
      ? ` (±${Math.round(Number(accuracyMeters))}m)`
      : '';
    return `GPS ${latStr}, ${lngStr}${acc}`.slice(0, 80);
  }

  function mergeGpsNotes(existingNotes, lat, lng, accuracyMeters) {
    const latStr = Number(lat).toFixed(5);
    const lngStr = Number(lng).toFixed(5);
    const acc = Number.isFinite(Number(accuracyMeters)) && Number(accuracyMeters) > 0
      ? ` ±${Math.round(Number(accuracyMeters))}m`
      : '';
    const gpsTag = `[GPS: ${latStr}, ${lngStr}${acc}]`;
    const stripped = String(existingNotes || '').replace(/\[GPS:[^\]]+\]/gi, '').replace(/\s+/g, ' ').trim();
    if (!stripped) return gpsTag;
    const joined = `${stripped} ${gpsTag}`;
    return joined.length <= 400 ? joined : `${stripped.slice(0, Math.max(0, 399 - gpsTag.length)).trim()} ${gpsTag}`;
  }

  async function reverseGeocodeNominatim(lat, lng) {
    if (!state.online) return '';
    const controller = typeof AbortController === 'function' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 3500) : null;
    try {
      const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=16`;
      const res = await fetch(url, { headers: { Accept: 'application/json' }, signal: controller?.signal });
      if (!res.ok) return '';
      const data = await res.json();
      const addr = data?.address || {};
      const primary = addr.road || addr.neighbourhood || addr.suburb || addr.village || addr.town || addr.hamlet || '';
      const secondary = addr.city || addr.county || addr.state_district || '';
      const joined = [primary, secondary].filter(Boolean).join(', ');
      return joined || String(data?.display_name || '').split(',').slice(0, 2).join(', ').trim();
    } catch {
      return '';
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function setPickerStatus(text, tone = '') {
    const el = $('locationPickerStatus');
    if (!el) return;
    el.textContent = text;
    el.className = 'location-status-text' + (tone ? ` tone-${tone}` : '');
  }

  function moveLocationPin(x, y, area) {
    const pin = $('locationPinGroup');
    if (pin) pin.setAttribute('transform', `translate(${Math.round(x)}, ${Math.round(y)})`);
    if ($('activeLocationSector')) $('activeLocationSector').textContent = area || $('areaInput').value;
  }

  function renderLocationPresets() {
    const list = $('locationPresetList');
    if (!list) return;
    const currentLoc = $('locationInput')?.value.trim() || '';
    list.innerHTML = LOCATION_PRESETS.map(p => `
      <button type="button" class="location-preset-chip ${currentLoc === p.label ? 'active' : ''}" data-preset-id="${esc(p.id)}">
        <span>${esc(p.area)}</span>
        <strong>${esc(p.label)}</strong>
      </button>
    `).join('');
    qsa('[data-preset-id]', list).forEach(btn => {
      btn.addEventListener('click', () => {
        const preset = LOCATION_PRESETS.find(item => item.id === btn.dataset.presetId);
        if (!preset) return;
        $('locationInput').value = preset.label;
        $('areaInput').value = preset.area;
        moveLocationPin(preset.x, preset.y, preset.area);
        setPickerStatus(`Selected ${preset.label} (${preset.area})`, 'success');
        renderLocationPresets();
      });
    });
  }

  function toggleLocationDrawer(forceOpen) {
    const drawer = $('locationPickerDrawer');
    const toggleBtn = $('openLocationPickerBtn');
    if (!drawer || !toggleBtn) return;
    const nextOpen = typeof forceOpen === 'boolean' ? forceOpen : drawer.style.display === 'none';
    drawer.style.display = nextOpen ? 'grid' : 'none';
    toggleBtn.setAttribute('aria-expanded', String(nextOpen));
    const dict = window.RahatFeatures?.CITIZEN_I18N?.[state.lang];
    toggleBtn.innerHTML = nextOpen
      ? `<span aria-hidden="true">◎</span> ${esc(dict?.closeLocation || 'Close location')}`
      : `<span aria-hidden="true">◎</span> ${esc(dict?.openLocation || 'Open location')}`;
    if (nextOpen) renderLocationPresets();
  }

  function setLocatingUi(busy) {
    ['useCurrentLocationBtn', 'drawerDetectGpsBtn'].forEach(id => {
      const btn = $(id);
      if (!btn) return;
      btn.disabled = busy;
    });
    if ($('useCurrentLocationBtn')) {
      const dict = window.RahatFeatures?.CITIZEN_I18N?.[state.lang];
      $('useCurrentLocationBtn').innerHTML = busy
        ? '<span aria-hidden="true">⌖</span> Detecting location…'
        : `<span aria-hidden="true">⌖</span> ${esc(dict?.useCurrentLoc || 'Use current location')}`;
    }
    if ($('drawerDetectGpsBtn')) {
      $('drawerDetectGpsBtn').textContent = busy ? 'Finding GPS…' : (detectedGpsRecord ? 'Refresh current location' : 'Select current location');
    }
  }

  function applyDetectedGpsToForm() {
    if (!detectedGpsRecord) return;
    const currentArea = $('areaInput').value;
    const nextArea = inferSectorFromPlace(detectedGpsRecord.placeName, currentArea);
    $('locationInput').value = detectedGpsRecord.formatted;
    $('areaInput').value = nextArea;
    $('notesInput').value = mergeGpsNotes($('notesInput').value, detectedGpsRecord.lat, detectedGpsRecord.lng, detectedGpsRecord.accuracy);
    renderLocationPresets();
    toast('Current GPS location applied to your request.', 'success');
  }

  function detectCurrentLocation(openDrawerToo = false) {
    if (openDrawerToo) toggleLocationDrawer(true);
    if (!navigator.geolocation) {
      toggleLocationDrawer(true);
      setPickerStatus('Browser geolocation is unavailable here. Tap any sector on the pad or pick a landmark.', 'warning');
      toast('Geolocation unavailable; pick a sector or landmark below.', 'warn');
      return;
    }
    setLocatingUi(true);
    setPickerStatus('Requesting current location permission from your device…');

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const accuracy = pos.coords.accuracy;
        const placeName = await reverseGeocodeNominatim(lat, lng);
        const formatted = formatGpsLocation(lat, lng, accuracy, placeName);
        const nextArea = inferSectorFromPlace(placeName, $('areaInput').value);

        const fracX = Math.abs(Math.round(lng * 1000)) % 250;
        const fracY = Math.abs(Math.round(lat * 1000)) % 88;
        const secLetter = (nextArea.match(/([ABCD])$/) || [])[1] || 'A';
        const baseOrigins = { A: [24, 16], B: [344, 16], C: [24, 134], D: [344, 134] };
        const [bx, by] = baseOrigins[secLetter];

        detectedGpsRecord = { lat, lng, accuracy, placeName, formatted };
        $('locationInput').value = formatted;
        $('areaInput').value = nextArea;
        $('notesInput').value = mergeGpsNotes($('notesInput').value, lat, lng, accuracy);

        if ($('gpsStatusChip') && $('gpsCoordText') && $('gpsOsmLink')) {
          $('gpsStatusChip').style.display = 'flex';
          $('gpsCoordText').innerHTML = `GPS lock: <strong>${lat.toFixed(5)}, ${lng.toFixed(5)}</strong>${accuracy ? ` (±${Math.round(accuracy)}m)` : ''}`;
          $('gpsOsmLink').href = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`;
        }
        if ($('applyGpsLocationBtn')) $('applyGpsLocationBtn').style.display = 'inline-flex';

        moveLocationPin(bx + fracX, by + fracY, nextArea);
        renderLocationPresets();
        setLocatingUi(false);
        setPickerStatus(
          placeName ? `Current location selected: ${formatted}` : `Current GPS selected: ${lat.toFixed(5)}, ${lng.toFixed(5)}`,
          'success'
        );
        toast('Current location selected and added to your request.', 'success');
      },
      (err) => {
        setLocatingUi(false);
        toggleLocationDrawer(true);
        const reason = err?.code === 1
          ? 'Location permission denied. Allow location in your browser bar or select a spot below.'
          : err?.code === 3
            ? 'GPS lookup timed out. Move near a window or select a spot below.'
            : 'Could not read GPS signal. Tap any sector or landmark below.';
        setPickerStatus(reason, 'warning');
        toast(reason, 'warn');
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
    );
  }

  function initLocationPicker() {
    renderLocationPresets();
    if ($('useCurrentLocationBtn')) $('useCurrentLocationBtn').addEventListener('click', () => detectCurrentLocation(false));
    if ($('openLocationPickerBtn')) $('openLocationPickerBtn').addEventListener('click', () => toggleLocationDrawer());
    if ($('closeLocationPickerBtn')) $('closeLocationPickerBtn').addEventListener('click', () => toggleLocationDrawer(false));
    if ($('drawerDetectGpsBtn')) $('drawerDetectGpsBtn').addEventListener('click', () => detectCurrentLocation(true));
    if ($('applyGpsLocationBtn')) $('applyGpsLocationBtn').addEventListener('click', applyDetectedGpsToForm);
    if ($('areaInput')) {
      $('areaInput').addEventListener('change', () => {
        if ($('activeLocationSector')) $('activeLocationSector').textContent = $('areaInput').value;
      });
    }
    if ($('locationInput')) {
      $('locationInput').addEventListener('input', () => renderLocationPresets());
    }
    if ($('locationPadSvg')) {
      $('locationPadSvg').addEventListener('click', (e) => {
        const rect = $('locationPadSvg').getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const x = Math.max(16, Math.min(624, Math.round(((e.clientX - rect.left) / rect.width) * 640)));
        const y = Math.max(16, Math.min(224, Math.round(((e.clientY - rect.top) / rect.height) * 240)));
        const pickedArea = inferSectorFromPoint(x, y);
        const label = `${pickedArea} Pin (${Math.round((x / 640) * 100)}%, ${Math.round((y / 240) * 100)}%)`;
        $('locationInput').value = label;
        $('areaInput').value = pickedArea;
        moveLocationPin(x, y, pickedArea);
        setPickerStatus(`Pinned ${label}`, 'success');
        renderLocationPresets();
      });
    }
  }

  // -------------------- Voice Control, EN/UR Accessibility, SITREP & Offline QR Pass --------------------
  let activeVoiceRecognition = null;
  let activeVoiceMode = null;

  function applyLanguage(langCode) {
    const code = langCode === 'ur' ? 'ur' : 'en';
    state.lang = code;
    try { localStorage.setItem('rr_lang', code); } catch {}
    const dict = window.RahatFeatures?.CITIZEN_I18N?.[code];
    if (!dict) return;

    if ($('langToggleBtn')) $('langToggleBtn').textContent = dict.toggleLabel;
    ['page-resident', 'page-tracker'].forEach(pid => {
      const sec = $(pid);
      if (!sec) return;
      sec.setAttribute('dir', dict.dir);
      sec.classList.toggle('citizen-rtl', code === 'ur');
    });

    const map = {
      resEyebrow: dict.residentEyebrow,
      resTitle: dict.residentTitle,
      resDesc: dict.residentDesc,
      resFormHeading: dict.formHeading,
      draftStatus: dict.savedOffline,
      resWhereLabel: dict.whereLabel,
      resPeopleLabel: dict.peopleLabel,
      resAreaLabel: dict.areaLabel,
      resNeedLabel: dict.needLabel,
      resExtraLegend: dict.extraHelpLegend,
      resMedicalLabel: dict.medicalCheck,
      resChildrenLabel: dict.childrenCheck,
      resElderlyLabel: dict.elderlyCheck,
      resNotesLabel: dict.notesLabel,
      clearFormBtn: dict.clearBtn,
      submitRequestBtn: dict.sendBtn,
      resMyTicketsTitle: dict.myTicketsHeading,
      refreshStatusBtn: dict.refreshBtn,
      resEmptyCopy: dict.emptyTickets,
      resColLoc: dict.locationCol,
      resColNeed: dict.needCol,
      resColPri: dict.priorityCol,
      resColStat: dict.statusCol,
      trkEyebrow: dict.trackerEyebrow,
      trkTitle: dict.trackerTitle,
      trkDesc: dict.trackerDesc,
      trkEmptyTitle: dict.trackerEmptyTitle,
      trkEmptyCopy: dict.trackerEmptyCopy,
      trkRequestHelpBtn: dict.requestHelpCta,
      trkTicketLabel: dict.ticketLabel,
      trkLblLoc: dict.locationCol,
      trkLblNeed: dict.needCol,
      trkLblPri: dict.priorityCol,
      trkLblStat: dict.statusCol,
      trkLblTeam: dict.assignedTeamCol,
      viewTrackerPassBtn: dict.viewPassBtn
    };
    Object.entries(map).forEach(([id, txt]) => {
      if ($(id) && txt) $(id).textContent = txt;
    });
    if ($('locationInput')) $('locationInput').placeholder = dict.wherePlaceholder;
    if ($('notesInput')) $('notesInput').placeholder = dict.notesPlaceholder;
    if ($('useCurrentLocationBtn')) $('useCurrentLocationBtn').innerHTML = `<span aria-hidden="true">⌖</span> ${esc(dict.useCurrentLoc)}`;
    if ($('openLocationPickerBtn')) {
      const open = $('locationPickerDrawer')?.style.display !== 'none';
      $('openLocationPickerBtn').innerHTML = `<span aria-hidden="true">◎</span> ${esc(open ? dict.closeLocation : dict.openLocation)}`;
    }
    if ($('voiceIntakeBtn')) {
      const busy = activeVoiceMode === 'intake';
      $('voiceIntakeBtn').innerHTML = `<span aria-hidden="true">🎙</span> ${esc(busy ? dict.listeningBtn : dict.speakBtn)}`;
    }
    qsa('#needInput option').forEach(opt => {
      if (dict.needs?.[opt.value]) opt.textContent = dict.needs[opt.value];
    });
    renderMyRequests();
    renderTracker();
  }

  function applyParsedVoiceToForm(transcript) {
    const parser = window.RahatFeatures?.parseVoiceTranscript;
    if (!parser) return;
    const parsed = parser(transcript);
    if (parsed.area && $('areaInput')) $('areaInput').value = parsed.area;
    if (parsed.householdSize && $('householdInput')) $('householdInput').value = parsed.householdSize;
    if (parsed.need && $('needInput')) $('needInput').value = parsed.need;
    if ($('medicalInput')) $('medicalInput').checked = Boolean(parsed.medical);
    if ($('childrenInput')) $('childrenInput').checked = Boolean(parsed.children);
    if ($('elderlyInput')) $('elderlyInput').checked = Boolean(parsed.elderly);
    if ($('notesInput')) $('notesInput').value = parsed.notes;
    if ($('locationInput') && !$('locationInput').value.trim() && parsed.locationHint) {
      $('locationInput').value = parsed.locationHint;
    }
    previewPriority();
    const banner = $('voiceIntakeStatus');
    if (banner) {
      banner.hidden = false;
      banner.className = 'voice-transcript-banner active';
      banner.innerHTML = `<strong>Voice filled:</strong> "${esc(parsed.notes)}" · <span>Review fields above and press Send request.</span>`;
    }
    toast('Voice request parsed into form — review before submitting.', 'success');
  }

  async function executeVoiceCommand(transcript) {
    const matcher = window.RahatFeatures?.matchVoiceCommand;
    if (!matcher) return;
    const cmd = matcher(transcript);
    if (cmd.type === 'NAVIGATE') {
      showPage(cmd.page);
      toast(`Voice command: ${cmd.label}`, 'success');
      return;
    }
    if (cmd.type === 'SET_FLOOD') {
      setSeverity(cmd.severity, true);
      toast(`Voice command: ${cmd.label}`, 'success');
      return;
    }
    if (cmd.type === 'RUN_SURGE') {
      if (!isSignedIn() || !hasPerm('demo.surge')) {
        showPage('account');
        toast('Voice blocked by RBAC: sign in as coordinator/admin to run crisis surge.', 'warn');
        return;
      }
      showPage('command');
      await runCrisisSurge();
      return;
    }
    if (cmd.type === 'VERIFY_LEDGER') {
      showPage('logbook');
      if (!isSignedIn() || !hasPerm('audit.verify')) {
        toast('Voice opened Logbook. Sign in with audit.verify permission to run verification.', 'warn');
        return;
      }
      await verifyLedger();
      return;
    }
    if (cmd.type === 'GENERATE_SITREP') {
      await openSitrepModal();
      return;
    }
    toast(`Voice command not recognized: "${cmd.raw}"`, 'warn');
  }

  function stopActiveVoice() {
    if (activeVoiceRecognition) {
      try { activeVoiceRecognition.stop(); } catch {}
      activeVoiceRecognition = null;
    }
    activeVoiceMode = null;
    if ($('voiceCmdBtn')) {
      $('voiceCmdBtn').setAttribute('aria-pressed', 'false');
      $('voiceCmdBtn').classList.remove('voice-listening');
      $('voiceCmdBtn').innerHTML = '<span aria-hidden="true">🎙</span> Voice Cmd';
    }
    if ($('voiceIntakeBtn')) {
      const dict = window.RahatFeatures?.CITIZEN_I18N?.[state.lang];
      $('voiceIntakeBtn').setAttribute('aria-pressed', 'false');
      $('voiceIntakeBtn').classList.remove('voice-listening');
      $('voiceIntakeBtn').innerHTML = `<span aria-hidden="true">🎙</span> ${esc(dict?.speakBtn || 'Speak Your Request')}`;
    }
  }

  function startSpeechCapture(mode) {
    if (activeVoiceMode === mode) { stopActiveVoice(); return; }
    stopActiveVoice();
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      if (mode === 'intake' && $('voiceIntakeStatus')) {
        $('voiceIntakeStatus').hidden = false;
        $('voiceIntakeStatus').className = 'voice-transcript-banner warn';
        $('voiceIntakeStatus').textContent = 'Browser SpeechRecognition is unavailable here (use Chrome/Edge) — you can still type or use GPS location.';
      }
      toast('Speech recognition is not supported by this browser.', 'warn');
      return;
    }
    const rec = new SpeechRec();
    rec.lang = 'en-US';
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    activeVoiceRecognition = rec;
    activeVoiceMode = mode;

    if (mode === 'command' && $('voiceCmdBtn')) {
      $('voiceCmdBtn').setAttribute('aria-pressed', 'true');
      $('voiceCmdBtn').classList.add('voice-listening');
      $('voiceCmdBtn').innerHTML = '<span aria-hidden="true">◉</span> Listening…';
    }
    if (mode === 'intake' && $('voiceIntakeBtn')) {
      const dict = window.RahatFeatures?.CITIZEN_I18N?.[state.lang];
      $('voiceIntakeBtn').setAttribute('aria-pressed', 'true');
      $('voiceIntakeBtn').classList.add('voice-listening');
      $('voiceIntakeBtn').innerHTML = `<span aria-hidden="true">◉</span> ${esc(dict?.listeningBtn || 'Listening…')}`;
      if ($('voiceIntakeStatus')) {
        $('voiceIntakeStatus').hidden = false;
        $('voiceIntakeStatus').className = 'voice-transcript-banner active';
        $('voiceIntakeStatus').textContent = 'Speak clearly: e.g. "6 people trapped in Sector B, children and urgent medicine"';
      }
    }

    let finalTranscript = '';
    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const chunk = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalTranscript += ' ' + chunk;
        else interim += ' ' + chunk;
      }
      const previewText = (finalTranscript + ' ' + interim).trim();
      if (mode === 'intake' && $('voiceIntakeStatus') && previewText) {
        $('voiceIntakeStatus').textContent = `Heard: "${previewText}"`;
      }
      if (finalTranscript.trim()) {
        if (mode === 'intake') applyParsedVoiceToForm(finalTranscript.trim());
        else executeVoiceCommand(finalTranscript.trim());
      }
    };
    rec.onerror = (ev) => {
      if (ev?.error && ev.error !== 'no-speech' && ev.error !== 'aborted') {
        toast('Voice capture notice: ' + ev.error, 'warn');
      }
      stopActiveVoice();
    };
    rec.onend = () => stopActiveVoice();
    try {
      rec.start();
    } catch (err) {
      stopActiveVoice();
      toast('Could not start microphone: ' + (err.message || 'denied'), 'warn');
    }
  }

  function showPrintModal(title, htmlBody) {
    const backdrop = $('printModalBackdrop');
    if (!backdrop) return;
    $('printModalTitle').textContent = title;
    $('printSheetBody').innerHTML = htmlBody;
    backdrop.hidden = false;
    document.body.classList.add('has-print-modal');
  }

  function closePrintModal() {
    if ($('printModalBackdrop')) $('printModalBackdrop').hidden = true;
    document.body.classList.remove('has-print-modal');
  }

  async function openSitrepModal() {
    if (!isSignedIn() || (!hasPerm('requests.assign') && !hasPerm('audit.verify'))) {
      showPage('account');
      toast('Sign in as coordinator or admin to generate a SITREP.', 'warn');
      return;
    }
    let auditVerify = { valid: null, totalRecords: state.audit.length, message: 'Not checked' };
    try { auditVerify = await api('/api/audit/verify'); } catch (e) { auditVerify.message = e.message; }
    let surge = { slaAlerts: 0, message: 'None active' };
    if (hasPerm('demo.surge')) {
      try { surge = await api('/api/demo/surge/status'); } catch {}
    }

    const total = state.requests.length;
    const pending = state.requests.filter(r => r.status === 'PENDING' || r.status === 'QUEUED_OFFLINE').length;
    const assigned = state.requests.filter(r => r.status === 'ASSIGNED').length;
    const completed = state.requests.filter(r => r.status === 'COMPLETED').length;
    const critical = state.requests.filter(r => Number(r.priorityScore || 0) >= 80 && r.status !== 'COMPLETED').length;

    const freeUnits = state.resources.filter(r => r.available).length;
    const totalBoxes = state.donations.reduce((s, d) => s + Number(d.remainingBoxes || 0), 0);
    const soonBoxes = state.donations.filter(d => d.expiryStatus === 'EXPIRING_SOON').reduce((s, d) => s + Number(d.remainingBoxes || 0), 0);
    const expiredCount = state.donations.filter(d => d.expiryStatus === 'EXPIRED').length;

    const sectorRows = ['Sector A', 'Sector B', 'Sector C', 'Sector D'].map(sec => {
      const list = state.requests.filter(r => String(r.area || '').toLowerCase().includes(sec.toLowerCase()));
      const p = list.filter(r => r.status === 'PENDING' || r.status === 'QUEUED_OFFLINE').length;
      const a = list.filter(r => r.status === 'ASSIGNED').length;
      return `<tr><td><strong>${sec}</strong></td><td>${p}</td><td>${a}</td><td>${list.length}</td></tr>`;
    }).join('');

    const html = `
      <div class="sitrep-doc">
        <header class="sitrep-header">
          <div>
            <p class="sitrep-kicker">RAHATRELAY EMERGENCY OPERATIONS SITREP</p>
            <h2>Flood Response Situation Report</h2>
            <p class="sitrep-meta">Generated: ${esc(new Date().toLocaleString())} (${esc(nowIso())}) · Org: Demo Org / Demo District · Prepared by: <strong>${esc(authDisplay())}</strong></p>
          </div>
          <div class="sitrep-flood-badge">Flood Alert: <strong>${esc(severityLabels[state.severity] || 'Calm')}</strong></div>
        </header>
        <section class="sitrep-kpis">
          <div><span>Total Tickets</span><strong>${total}</strong></div>
          <div><span>Pending / Queued</span><strong>${pending}</strong></div>
          <div><span>Assigned</span><strong>${assigned}</strong></div>
          <div><span>Completed</span><strong>${completed}</strong></div>
          <div><span>Critical (≥80)</span><strong>${critical}</strong></div>
        </section>
        <div class="sitrep-two-col">
          <section>
            <h3>Sector Demand Breakdown</h3>
            <table class="sitrep-table">
              <thead><tr><th>Sector</th><th>Pending</th><th>Assigned</th><th>Total</th></tr></thead>
              <tbody>${sectorRows}</tbody>
            </table>
          </section>
          <section>
            <h3>Fleet &amp; Relief Readiness</h3>
            <table class="sitrep-table">
              <tbody>
                <tr><td>Units Available / Total</td><td><strong>${freeUnits} / ${state.resources.length}</strong></td></tr>
                <tr><td>Edible Boxes Remaining</td><td><strong>${totalBoxes} boxes</strong></td></tr>
                <tr><td>Expiring Soon (≤ 2h)</td><td><strong>${soonBoxes} boxes</strong></td></tr>
                <tr><td>Expired Batches Locked</td><td><strong>${expiredCount} batch(es)</strong></td></tr>
              </tbody>
            </table>
          </section>
        </div>
        <section class="sitrep-integrity">
          <h3>SHA-256 Audit Ledger &amp; SLA Status</h3>
          <p><strong>Audit Chain:</strong> ${auditVerify.valid ? 'VERIFIED INTACT' : 'ATTENTION NEEDED'} — ${esc(auditVerify.message)} (${esc(auditVerify.totalRecords)} records)</p>
          <p><strong>SLA Escalations:</strong> ${esc(surge.slaAlerts || 0)} active alert(s) — ${esc(surge.message || '')}</p>
        </section>
      </div>
    `;
    showPrintModal('RahatRelay Situation Report (SITREP)', html);
  }

  function authDisplay() {
    return state.auth.username ? `${state.auth.username} (${state.auth.role})` : 'Guest';
  }

  function openRescuePassById(ticketId) {
    const ticket = state.requests.find(r => r.id === ticketId) || state.requests[0];
    if (!ticket) { toast('Select or create a request first.', 'warn'); return; }
    const payload = window.RahatFeatures.buildRescuePassPayload(ticket);
    const qrSvg = window.RahatFeatures.renderQrSvgMarkup(payload, 196);
    const gps = extractGpsCoords(`${ticket.location || ''} ${ticket.notes || ''}`);
    const html = `
      <div class="rescue-pass-card">
        <div class="pass-info">
          <p class="sitrep-kicker">RAHATRELAY OFFLINE FIELD WAYBILL</p>
          <h2>Rescue Dispatch Pass</h2>
          <div class="pass-grid">
            <div><span>Ticket ID</span><strong class="mono">${esc(ticket.id)}</strong></div>
            <div><span>Sector / Area</span><strong>${esc(ticket.area || '—')}</strong></div>
            <div><span>Location / Landmark</span><strong>${esc(ticket.location)}</strong></div>
            <div><span>Assigned Unit</span><strong>${esc(ticket.assignedResourceId || 'PENDING ASSIGNMENT')}</strong></div>
            <div><span>Household Size</span><strong>${esc(ticket.householdSize)} people</strong></div>
            <div><span>Need &amp; Status</span><strong>${esc(ticket.need)} · ${esc(statusLabel(ticket.status))}</strong></div>
          </div>
          ${gps ? `<p class="sitrep-meta">Pinned GPS: <code>${gps.lat.toFixed(5)}, ${gps.lng.toFixed(5)}</code></p>` : ''}
        </div>
        <div class="pass-qr-box">
          ${qrSvg}
          <code class="pass-payload">${esc(payload)}</code>
          <span class="sitrep-meta">Scan offline to verify field relief handoff</span>
        </div>
      </div>
    `;
    showPrintModal('Printable Rescue Waybill (QR Pass)', html);
  }

  function resetLocationPickerState() {
    detectedGpsRecord = null;
    if ($('gpsStatusChip')) $('gpsStatusChip').style.display = 'none';
    if ($('applyGpsLocationBtn')) $('applyGpsLocationBtn').style.display = 'none';
    renderLocationPresets();
  }

  // -------------------- Wiring / Init --------------------
  function bindEvents() {
    initLocationPicker();
    if ($('langToggleBtn')) $('langToggleBtn').addEventListener('click', () => applyLanguage(state.lang === 'ur' ? 'en' : 'ur'));
    if ($('voiceCmdBtn')) $('voiceCmdBtn').addEventListener('click', () => startSpeechCapture('command'));
    if ($('voiceIntakeBtn')) $('voiceIntakeBtn').addEventListener('click', () => startSpeechCapture('intake'));
    if ($('generateSitrepBtn')) $('generateSitrepBtn').addEventListener('click', openSitrepModal);
    if ($('viewTrackerPassBtn')) $('viewTrackerPassBtn').addEventListener('click', () => {
      const id = $('viewTrackerPassBtn').dataset.ticketId || state.lastTicketId || (state.requests[0] && state.requests[0].id);
      openRescuePassById(id);
    });
    if ($('closePrintModalBtn')) $('closePrintModalBtn').addEventListener('click', closePrintModal);
    if ($('printModalBackdrop')) $('printModalBackdrop').addEventListener('click', (e) => {
      if (e.target === $('printModalBackdrop')) closePrintModal();
    });
    if ($('printSheetBtn')) $('printSheetBtn').addEventListener('click', () => window.print());
    if ($('assignRequestSelect')) $('assignRequestSelect').addEventListener('change', (e) => {
      state.selectedTicketId = e.target.value;
      renderCommandQueue();
      refreshCommandRoute();
    });
    if ($('assignResourceSelect')) $('assignResourceSelect').addEventListener('change', refreshCommandRoute);

    $('requestForm').addEventListener('submit', submitRequest);
    $('clearFormBtn').addEventListener('click', () => {
      $('requestForm').reset();
      $('householdInput').value=4;
      $('formMessage').textContent='';
      $('formMessage').className='form-message';
      if ($('voiceIntakeStatus')) $('voiceIntakeStatus').hidden = true;
      resetLocationPickerState();
      previewPriority();
    });
    $('refreshStatusBtn').addEventListener('click', loadAll);
    $('refreshAuditBtn').addEventListener('click', loadAll);
    $('verifyLedgerBtn').addEventListener('click', verifyLedger);
    $('assignBtn').addEventListener('click', assignSelected);
    $('statusFilter').addEventListener('change', renderCommandQueue);
    $('exportCsvBtn').addEventListener('click', exportCsv);
    $('syncBtn').addEventListener('click', () => syncOutbox(true));
    $('loadDemoBtn').addEventListener('click', loadDemoScenario);
    $('parseSmsBtn').addEventListener('click', previewSmsPayload);
    $('smsPayloadInput').addEventListener('input', previewSmsPayload);
    $('submitSmsBtn').addEventListener('click', submitSmsPayload);
    $('recommendAssignBtn').addEventListener('click', recommendAndAssign);
    $('runSurgeBtn').addEventListener('click', runCrisisSurge);
    const cue = $('scrollCueBtn');
    if (cue) cue.addEventListener('click', () => {
      const target = $('howItWorks') || $('landingDetails');
      if (target) target.scrollIntoView({ behavior: document.body.classList.contains('reduce-motion') ? 'auto' : 'smooth', block: 'start' });
    });
    $('loginBtn').addEventListener('click', () => showPage('account'));
    $('loginForm').addEventListener('submit', loginSubmit);
    $('logoutBtn').addEventListener('click', logout);

    // reduce motion
    $('reduceMotionBtn').addEventListener('click', () => {
      const on = !document.body.classList.contains('reduce-motion');
      document.body.classList.toggle('reduce-motion', on);
      $('reduceMotionBtn').setAttribute('aria-pressed', String(on));
    });

    // keyboard shortcut
    window.addEventListener('keydown', (e) => {
      if (e.key === 'g' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); showPage('command'); }
    });
    // keep gliding nav pill aligned when groups toggle or viewport resizes
    qsa('.nav-group').forEach(group => group.addEventListener('toggle', () => requestAnimationFrame(updateNavGlide)));
    window.addEventListener('resize', () => requestAnimationFrame(updateNavGlide), { passive: true });
  }

  async function init() {
    bindEvents();
    applyLanguage(state.lang);
    showPage('home');
    renderNetwork();
    previewPriority();
    setSeverity('CALM');
    renderAuth();
    initScrollProgress();
    initTiltCards();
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