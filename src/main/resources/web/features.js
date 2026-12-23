/**
 * Shared modular offline capabilities for RahatRelay UI:
 * - Zero-dependency ISO/IEC 18004 QR Code SVG encoder (Versions 1-6, EC Level L)
 * - Deterministic Voice-to-Ticket Intake parser & Hands-Free Voice Command matcher
 * - Static English / Urdu (اردو) accessibility dictionary
 */
(() => {
  'use strict';

  const QR_VERSIONS = [
    { version: 1, size: 21, dataBytes: 19, ecPerBlock: 7, blocks: 1, align: [] },
    { version: 2, size: 25, dataBytes: 34, ecPerBlock: 10, blocks: 1, align: [6, 18] },
    { version: 3, size: 29, dataBytes: 55, ecPerBlock: 15, blocks: 1, align: [6, 22] },
    { version: 4, size: 33, dataBytes: 80, ecPerBlock: 20, blocks: 1, align: [6, 26] },
    { version: 5, size: 37, dataBytes: 108, ecPerBlock: 26, blocks: 1, align: [6, 30] },
    { version: 6, size: 41, dataBytes: 136, ecPerBlock: 18, blocks: 2, align: [6, 34] }
  ];

  const GF_EXP = new Uint8Array(512);
  const GF_LOG = new Uint8Array(256);
  (() => {
    let x = 1;
    for (let i = 0; i < 255; i++) {
      GF_EXP[i] = x;
      GF_LOG[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
  })();

  function gfMul(a, b) {
    return (a === 0 || b === 0) ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];
  }

  function rsGeneratorPoly(degree) {
    let poly = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(poly.length + 1).fill(0);
      const factor = GF_EXP[i];
      for (let j = 0; j < poly.length; j++) {
        next[j] ^= poly[j];
        next[j + 1] ^= gfMul(poly[j], factor);
      }
      poly = next;
    }
    return poly;
  }

  function rsEncode(data, ecCount) {
    const gen = rsGeneratorPoly(ecCount);
    const work = new Uint8Array(data.length + ecCount);
    work.set(data, 0);
    for (let i = 0; i < data.length; i++) {
      const factor = work[i];
      if (factor === 0) continue;
      for (let j = 0; j < gen.length; j++) work[i + j] ^= gfMul(gen[j], factor);
    }
    return Array.from(work.slice(data.length));
  }

  function toUtf8Bytes(text) {
    if (typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(String(text || '')));
    return Array.from(unescape(encodeURIComponent(String(text || ''))), ch => ch.charCodeAt(0));
  }

  function formatBits(mask) {
    const data = (1 << 3) | (mask & 7);
    let d = data << 10;
    for (let shift = 4; shift >= 0; shift--) {
      if (d & (1 << (shift + 10))) d ^= 0x537 << shift;
    }
    return ((data << 10) | d) ^ 0x5412;
  }

  function applyMaskPattern(mask, r, c) {
    switch (mask) {
      case 0: return (r + c) % 2 === 0;
      case 1: return r % 2 === 0;
      case 2: return c % 3 === 0;
      case 3: return (r + c) % 3 === 0;
      case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
      default: return false;
    }
  }

  function scorePenalty(modules) {
    const size = modules.length;
    let score = 0;
    for (let r = 0; r < size; r++) {
      let runH = 1, runV = 1;
      for (let c = 1; c < size; c++) {
        if (modules[r][c] === modules[r][c - 1]) runH++;
        else { if (runH >= 5) score += 3 + (runH - 5); runH = 1; }
        if (modules[c][r] === modules[c - 1][r]) runV++;
        else { if (runV >= 5) score += 3 + (runV - 5); runV = 1; }
      }
      if (runH >= 5) score += 3 + (runH - 5);
      if (runV >= 5) score += 3 + (runV - 5);
    }
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = modules[r][c];
        if (v === modules[r][c + 1] && v === modules[r + 1][c] && v === modules[r + 1][c + 1]) score += 3;
      }
    }
    let dark = 0;
    for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) if (modules[r][c]) dark++;
    score += Math.floor(Math.abs(((dark * 100) / (size * size)) - 50) / 5) * 10;
    return score;
  }

  function buildRescuePassPayload(ticket) {
    const id = String(ticket?.id || 'RR-0000').trim();
    const sector = String(ticket?.area || 'Sector').trim().replace(/#/g, '-').slice(0, 24);
    const unit = String(ticket?.assignedResourceId || 'PENDING').trim().replace(/#/g, '-').slice(0, 16);
    const people = Math.max(1, Number(ticket?.householdSize || 1));
    return `RRPASS#${id}#${sector}#${unit}#${people}`;
  }

  function encodeQrMatrix(text) {
    let bytes = toUtf8Bytes(text);
    if (bytes.length > 134) bytes = bytes.slice(0, 134);
    const spec = QR_VERSIONS.find(v => bytes.length + 2 <= v.dataBytes) || QR_VERSIONS[QR_VERSIONS.length - 1];
    const bits = [];
    const pushBits = (val, width) => { for (let i = width - 1; i >= 0; i--) bits.push((val >> i) & 1); };
    pushBits(0b0100, 4);
    pushBits(bytes.length, 8);
    for (const b of bytes) pushBits(b, 8);
    const cap = spec.dataBytes * 8;
    const term = Math.min(4, cap - bits.length);
    for (let i = 0; i < term; i++) bits.push(0);
    while (bits.length % 8 !== 0) bits.push(0);

    const dataCodewords = [];
    for (let i = 0; i < bits.length; i += 8) {
      let cw = 0;
      for (let j = 0; j < 8; j++) cw = (cw << 1) | bits[i + j];
      dataCodewords.push(cw);
    }
    const padBytes = [0xec, 0x11];
    let padIdx = 0;
    while (dataCodewords.length < spec.dataBytes) {
      dataCodewords.push(padBytes[padIdx++ % 2]);
    }

    const blockSize = Math.floor(spec.dataBytes / spec.blocks);
    const dataBlocks = [], ecBlocks = [];
    for (let b = 0; b < spec.blocks; b++) {
      const slice = dataCodewords.slice(b * blockSize, (b + 1) * blockSize);
      dataBlocks.push(slice);
      ecBlocks.push(rsEncode(slice, spec.ecPerBlock));
    }
    const finalCodewords = [];
    for (let i = 0; i < blockSize; i++) for (let b = 0; b < spec.blocks; b++) finalCodewords.push(dataBlocks[b][i]);
    for (let i = 0; i < spec.ecPerBlock; i++) for (let b = 0; b < spec.blocks; b++) finalCodewords.push(ecBlocks[b][i]);

    const size = spec.size;
    const baseModules = Array.from({ length: size }, () => Array(size).fill(false));
    const reserved = Array.from({ length: size }, () => Array(size).fill(false));
    const setFinder = (topRow, leftCol) => {
      for (let dr = -1; dr <= 7; dr++) {
        for (let dc = -1; dc <= 7; dc++) {
          const r = topRow + dr, c = leftCol + dc;
          if (r < 0 || r >= size || c < 0 || c >= size) continue;
          const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6 && (dr === 0 || dr === 6 || dc === 0 || dc === 6);
          const inCore = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          baseModules[r][c] = inOuter || inCore;
          reserved[r][c] = true;
        }
      }
    };
    setFinder(0, 0);
    setFinder(0, size - 7);
    setFinder(size - 7, 0);

    for (let i = 8; i < size - 8; i++) {
      baseModules[6][i] = i % 2 === 0; reserved[6][i] = true;
      baseModules[i][6] = i % 2 === 0; reserved[i][6] = true;
    }

    for (const r0 of spec.align) {
      for (const c0 of spec.align) {
        if ((r0 <= 8 && c0 <= 8) || (r0 <= 8 && c0 >= size - 9) || (r0 >= size - 9 && c0 <= 8)) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            baseModules[r0 + dr][c0 + dc] = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
            reserved[r0 + dr][c0 + dc] = true;
          }
        }
      }
    }

    const formatCoordsA = [
      [8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8],
      [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]
    ];
    const formatCoordsB = [
      [size - 1, 8], [size - 2, 8], [size - 3, 8], [size - 4, 8], [size - 5, 8], [size - 6, 8], [size - 7, 8],
      [8, size - 8], [8, size - 7], [8, size - 6], [8, size - 5], [8, size - 4], [8, size - 3], [8, size - 2], [8, size - 1]
    ];
    for (const [r, c] of [...formatCoordsA, ...formatCoordsB]) reserved[r][c] = true;
    baseModules[size - 8][8] = true;
    reserved[size - 8][8] = true;

    const streamBits = [];
    for (const cw of finalCodewords) for (let i = 7; i >= 0; i--) streamBits.push((cw >> i) & 1);
    let bitIndex = 0, upward = true;
    for (let col = size - 1; col >= 1; col -= 2) {
      if (col === 6) col = 5;
      for (let step = 0; step < size; step++) {
        const r = upward ? size - 1 - step : step;
        for (let dx = 0; dx < 2; dx++) {
          const c = col - dx;
          if (reserved[r][c]) continue;
          baseModules[r][c] = bitIndex < streamBits.length ? Boolean(streamBits[bitIndex]) : false;
          bitIndex++;
        }
      }
      upward = !upward;
    }

    let bestMatrix = null, bestScore = Infinity;
    for (let mask = 0; mask < 8; mask++) {
      const candidate = baseModules.map(row => row.slice());
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          if (!reserved[r][c] && applyMaskPattern(mask, r, c)) candidate[r][c] = !candidate[r][c];
        }
      }
      const fmt = formatBits(mask);
      for (let i = 0; i < 15; i++) {
        const dark = Boolean((fmt >> (14 - i)) & 1);
        const [ra, ca] = formatCoordsA[i], [rb, cb] = formatCoordsB[i];
        candidate[ra][ca] = dark;
        candidate[rb][cb] = dark;
      }
      const pen = scorePenalty(candidate);
      if (pen < bestScore) { bestScore = pen; bestMatrix = candidate; }
    }
    return bestMatrix;
  }

  function renderQrSvgMarkup(text, sizePx = 196) {
    const matrix = encodeQrMatrix(text);
    const count = matrix.length, margin = 4, vb = count + margin * 2;
    const rects = [];
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (matrix[r][c]) rects.push(`<rect x="${c + margin}" y="${r + margin}" width="1" height="1" fill="#0B1324"/>`);
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${sizePx}" height="${sizePx}" viewBox="0 0 ${vb} ${vb}" shape-rendering="crispEdges" role="img" aria-label="Offline verification QR code"><rect width="${vb}" height="${vb}" fill="#FFFFFF" rx="2"/>${rects.join('')}</svg>`;
  }

  // -------------------- Voice Intake & Commands --------------------
  const NUMBER_WORDS = {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
    eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
    eighteen: 18, nineteen: 19, twenty: 20, thirty: 30
  };

  function parseVoiceTranscript(rawTranscript) {
    const text = String(rawTranscript || '').trim().replace(/\s+/g, ' ');
    const lower = text.toLowerCase();

    let area = null;
    const explicitSector = lower.match(/\bsector\s*([a-d])\b/);
    if (explicitSector) area = `Sector ${explicitSector[1].toUpperCase()}`;
    else if (/\b(canal|govt school|government school|riverbend|street 4)\b/.test(lower)) area = 'Sector A';
    else if (/\b(gulshan|market bridge|riverbank|depot)\b/.test(lower)) area = 'Sector B';
    else if (/\b(north market|bakery|highland|bus stand)\b/.test(lower)) area = 'Sector C';
    else if (/\b(mosque|school road|east park|drainage|pumping)\b/.test(lower)) area = 'Sector D';

    let householdSize = null;
    const digitWithUnit = lower.match(/\b(\d{1,3})\s*(?:people|persons|members|family|adults|residents)\b/);
    const familyOfDigit = lower.match(/\b(?:family|household|group)\s*(?:of)?\s*(\d{1,3})\b/);
    if (digitWithUnit) householdSize = Number(digitWithUnit[1]);
    else if (familyOfDigit) householdSize = Number(familyOfDigit[1]);
    else {
      const wordKeys = Object.keys(NUMBER_WORDS).join('|');
      const wordMatch = lower.match(new RegExp(`\\b(${wordKeys})\\s*(?:people|persons|members|family|adults|residents)\\b`));
      if (wordMatch) householdSize = NUMBER_WORDS[wordMatch[1]];
      else {
        const anyDigit = lower.match(/\b(\d{1,2})\b/);
        if (anyDigit && !/sector\s*\d/i.test(lower)) householdSize = Number(anyDigit[1]);
        else {
          const standalone = lower.match(new RegExp(`\\b(${wordKeys})\\b`));
          if (standalone) householdSize = NUMBER_WORDS[standalone[1]];
        }
      }
    }
    householdSize = (householdSize !== null && Number.isFinite(householdSize))
      ? Math.max(1, Math.min(30, householdSize))
      : null;

    const medical = /\b(medical|medicine|doctor|hospital|ambulance|injured|hurt|pregnant|bleeding|sick|insulin|fever|dialysis|oxygen)\b/.test(lower);
    const children = /\b(child|children|kid|kids|baby|babies|infant|toddler|newborn|son|daughter)\b/.test(lower);
    const elderly = /\b(elder|elderly|older|senior|aged|grandmother|grandfather|grandma|grandpa)\b/.test(lower);

    let need = null;
    if (medical || /\bfirst aid\b/.test(lower)) need = 'MEDICAL';
    else if (/\b(rescue|trapped|stuck|evacuat|boat|drown|roof|rooftop|water rising|flooded)\b/.test(lower)) need = 'RESCUE';
    else if (/\b(food|ration|hungry|meal|bread|milk|water bottle|drinking water|clean water|supplies)\b/.test(lower)) need = 'FOOD';
    else if (/\b(shelter|tent|camp|blanket|place to stay|homeless)\b/.test(lower)) need = 'SHELTER';

    return {
      area,
      householdSize,
      need,
      medical,
      children,
      elderly,
      locationHint: area ? `${area} (Voice intake)` : null,
      notes: text.slice(0, 400)
    };
  }

  function matchVoiceCommand(rawTranscript) {
    const raw = String(rawTranscript || '').trim();
    const n = raw.toLowerCase().replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!n) return { type: 'UNKNOWN', raw };

    if (/^(go to |open |show )?(command|dispatch|command desk|dispatch desk)$/.test(n) || n.includes('go to command') || n.includes('open dispatch')) return { type: 'NAVIGATE', page: 'command', label: 'Dispatch desk', raw };
    if (/^(go to |open |show )?(relief|food|supplies|food and supplies)$/.test(n) || n.includes('open relief') || n.includes('go to relief')) return { type: 'NAVIGATE', page: 'relief', label: 'Food & supplies', raw };
    if (/^(go to |open |show )?(tracker|track|track request)$/.test(n) || n.includes('open tracker') || n.includes('go to tracker')) return { type: 'NAVIGATE', page: 'tracker', label: 'Track request', raw };
    if (/^(go to |open |show )?(home|landing|overview)$/.test(n) || n.includes('open home') || n.includes('go to home')) return { type: 'NAVIGATE', page: 'home', label: 'Home', raw };
    if (/^(go to |open |show )?(logbook|audit|activity|activity record)$/.test(n) || n.includes('open logbook') || n.includes('go to logbook')) return { type: 'NAVIGATE', page: 'logbook', label: 'Activity record', raw };
    if (/^(go to |open |show )?(resident|request help|help form)$/.test(n) || n.includes('open resident') || n.includes('go to resident')) return { type: 'NAVIGATE', page: 'resident', label: 'Request help', raw };
    if (/^(go to |open |show )?(account|sign in|login)$/.test(n) || n.includes('open account')) return { type: 'NAVIGATE', page: 'account', label: 'Team account', raw };
    if (n.includes('run crisis surge') || n.includes('start crisis surge') || n === 'crisis surge') return { type: 'RUN_SURGE', label: 'Run Crisis Surge', raw };
    if (n.includes('verify ledger') || n.includes('verify audit') || n.includes('check ledger')) return { type: 'VERIFY_LEDGER', label: 'Verify Ledger Integrity', raw };
    if (n.includes('generate sitrep') || n.includes('situation report') || n.includes('open sitrep')) return { type: 'GENERATE_SITREP', label: 'Generate SITREP', raw };
    if (/flood level (emergency|severe|critical|max)/.test(n)) return { type: 'SET_FLOOD', severity: 'EMERGENCY', label: 'Flood level: Severe flooding', raw };
    if (/flood level (high|warning)/.test(n)) return { type: 'SET_FLOOD', severity: 'WARNING', label: 'Flood level: Flood warning', raw };
    if (/flood level (watch|medium|moderate)/.test(n)) return { type: 'SET_FLOOD', severity: 'WATCH', label: 'Flood level: Watch', raw };
    if (/flood level (normal|calm|low|dry|clear)/.test(n)) return { type: 'SET_FLOOD', severity: 'CALM', label: 'Flood level: Calm', raw };
    return { type: 'UNKNOWN', raw };
  }

  // -------------------- EN / UR Static Dictionary --------------------
  const CITIZEN_I18N = {
    en: {
      toggleLabel: 'اردو',
      dir: 'ltr',
      residentEyebrow: 'Request help',
      residentTitle: 'Tell us what help is needed.',
      residentDesc: 'No account is needed. Add a nearby landmark so the response team can find you.',
      formHeading: 'Your help request',
      savedOffline: 'Can be saved if internet drops',
      whereLabel: 'Where are you?',
      wherePlaceholder: 'Street, village, nearby landmark — or tap Use current location',
      useCurrentLoc: 'Use current location',
      openLocation: 'Open location',
      closeLocation: 'Close location',
      peopleLabel: 'How many people need help?',
      areaLabel: 'Area / Sector',
      needLabel: 'What help is needed most?',
      extraHelpLegend: 'Does anyone need extra help?',
      medicalCheck: 'Someone needs urgent medical care',
      childrenCheck: 'Children are present',
      elderlyCheck: 'An older person is present',
      notesLabel: 'Anything else the team should know? (optional)',
      notesPlaceholder: 'Water level, someone trapped, road blocked...',
      speakBtn: 'Speak Your Request',
      listeningBtn: 'Listening… Tap to stop',
      clearBtn: 'Clear form',
      sendBtn: 'Send request',
      myTicketsHeading: 'My Tickets',
      refreshBtn: 'Refresh',
      emptyTickets: 'No tickets yet. Submit the form to create one.',
      needs: { RESCUE: 'Help getting to safety', MEDICAL: 'Medical help', FOOD: 'Food or supplies', SHELTER: 'A safe place to stay' },
      trackerEyebrow: 'Request progress',
      trackerTitle: 'Check your latest request.',
      trackerDesc: 'This page shows the most recent request sent from this browser.',
      trackerEmptyTitle: 'No request yet',
      trackerEmptyCopy: 'Send a help request first. Its latest update will appear here.',
      requestHelpCta: 'Request help',
      ticketLabel: 'Request ticket',
      locationCol: 'Location',
      needCol: 'Need',
      priorityCol: 'Priority',
      statusCol: 'Status',
      assignedTeamCol: 'Assigned team',
      viewPassBtn: 'View Rescue Pass',
      statuses: { PENDING: 'Pending', QUEUED_OFFLINE: 'Queued offline', ASSIGNED: 'Assigned', ENROUTE: 'En route', COMPLETED: 'Completed', EXPIRED: 'Expired', REJECTED: 'Rejected' },
      steps: ['Received', 'Assigned', 'En route', 'Completed']
    },
    ur: {
      toggleLabel: 'EN',
      dir: 'rtl',
      residentEyebrow: 'عوامی امدادی درخواست',
      residentTitle: 'ہمیں بتائیں کہ آپ کو کس مدد کی ضرورت ہے۔',
      residentDesc: 'اکاؤنٹ کی ضرورت نہیں۔ قریب کی کوئی معروف جگہ لکھیں تاکہ امدادی ٹیم آپ تک پہنچ سکے۔',
      formHeading: 'آپ کی امدادی درخواست',
      savedOffline: 'انٹرنیٹ بند ہونے پر محفوظ رہتی ہے',
      whereLabel: 'آپ اس وقت کہاں ہیں؟',
      wherePlaceholder: 'گلی، محلہ، قریبی نشانی لکھیں — یا موجودہ لوکیشن منتخب کریں',
      useCurrentLoc: 'موجودہ لوکیشن منتخب کریں',
      openLocation: 'لوکیشن کھولیں',
      closeLocation: 'لوکیشن بند کریں',
      peopleLabel: 'کتنے افراد کو مدد چاہیے؟',
      areaLabel: 'علاقہ / سیکٹر',
      needLabel: 'سب سے اہم ضرورت',
      extraHelpLegend: 'کیا کسی کو فوری اضافی مدد چاہیے؟',
      medicalCheck: 'فوری طبی امداد درکار ہے',
      childrenCheck: 'بچے موجود ہیں',
      elderlyCheck: 'بزرگ فرد موجود ہیں',
      notesLabel: 'مزید ضروری تفصیل (اختیاری)',
      notesPlaceholder: 'پانی کی سطح، کوئی پھنسا ہو، یا راستہ بند ہو…',
      speakBtn: 'بول کر درخواست درج کریں',
      listeningBtn: 'سن رہے ہیں… روکنے کے لیے کلک کریں',
      clearBtn: 'فارم صاف کریں',
      sendBtn: 'درخواست بھیجیں',
      myTicketsHeading: 'میری درخواستیں',
      refreshBtn: 'تازہ کریں',
      emptyTickets: 'ابھی تک کوئی درخواست موجود نہیں۔ فارم بھر کر بھیجیں۔',
      needs: { RESCUE: 'محفوظ مقام تک منتقلی / ریسکیو', MEDICAL: 'طبی امداد', FOOD: 'خوراک اور پینے کا پانی', SHELTER: 'محفوظ پناہ گاہ' },
      trackerEyebrow: 'درخواست کی صورتحال',
      trackerTitle: 'اپنی تازہ ترین درخواست کا حال دیکھیں۔',
      trackerDesc: 'یہ صفحہ آپ کے براؤزر سے بھیجی گئی حالیہ درخواست کی کیفیت دکھاتا ہے۔',
      trackerEmptyTitle: 'ابھی تک کوئی درخواست موجود نہیں',
      trackerEmptyCopy: 'پہلے امدادی درخواست بھیجیں، اس کا ٹکٹ نمبر اور تازہ صورتحال یہاں نظر آئے گی۔',
      requestHelpCta: 'مدد مانگیں',
      ticketLabel: 'درخواست نمبر',
      locationCol: 'مقام',
      needCol: 'ضرورت',
      priorityCol: 'ترجیح',
      statusCol: 'حالت',
      assignedTeamCol: 'مقرر کردہ ٹیم',
      viewPassBtn: 'ریسکیو پاس / QR دیکھیں',
      statuses: { PENDING: 'درخواست موصول', QUEUED_OFFLINE: 'آف لائن محفوظ', ASSIGNED: 'ٹیم تفویض ہوگئی', ENROUTE: 'ٹیم راستے میں ہے', COMPLETED: 'مدد مکمل ہوگئی', EXPIRED: 'مدت ختم', REJECTED: 'مسترد' },
      steps: ['درخواست موصول', 'ٹیم تفویض', 'راستے میں', 'مکمل']
    }
  };

  window.RahatFeatures = {
    buildRescuePassPayload,
    encodeQrMatrix,
    renderQrSvgMarkup,
    parseVoiceTranscript,
    matchVoiceCommand,
    CITIZEN_I18N
  };
})();
