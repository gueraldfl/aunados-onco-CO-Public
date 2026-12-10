/* Oncontigo · motor de reglas (sin DOM). Funciona en navegador (window.OC) y en Node (tests). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OC = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MIN = 60000, HOUR = 3600000, DAY = 86400000;
  const RANK = { 'Crítico': 0, 'Escalar': 1, 'Normal': 2, 'Resuelto': 3 };
  const STATUS = { abierta: 'Abierta', en_atencion: 'En atención', pendiente: 'Pendiente', escalada: 'Escalada', resuelta: 'Resuelta', archivada: 'Archivada' };
  const AI_STATES = {
    atendiendo: 'IA atendiendo', necesita_info: 'IA necesita más información', derivando: 'IA derivando a un especialista',
    humano_solicitado: 'Atención humana solicitada', pausada: 'IA pausada', humano_activo: 'Atención humana activa'
  };
  const ROLES = { admin: 'Administrador', supervisor: 'Supervisor', medico: 'Médico', enfermera: 'Enfermera oncológica' };
  const PERM = {
    assign: ['supervisor', 'admin'], changeTeam: ['supervisor', 'admin'], lowerCritical: ['medico', 'supervisor', 'admin'],
    viewClinical: ['medico', 'enfermera', 'supervisor'], editClinical: ['medico', 'supervisor'],
    manageTeams: ['supervisor', 'admin'], manageAgents: ['supervisor', 'admin'], deleteTag: ['supervisor', 'admin'],
    manageTags: ['enfermera', 'medico', 'supervisor', 'admin'], configAI: ['supervisor', 'admin'],
    respond: ['enfermera', 'medico', 'supervisor'], viewAudit: ['supervisor', 'admin']
  };
  const NOTIF_TYPES = {
    mensaje: 'Nuevo mensaje', nueva: 'Nueva conversación', asignacion: 'Asignación', escalamiento: 'Escalamiento',
    critico: 'Prioridad crítica', mencion: 'Mención', equipo: 'Cambio de equipo', desatendida: 'Conversación sin atender', sla: 'Incumplimiento de SLA'
  };

  /* ---------- utilidades ---------- */
  const norm = t => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const ok = x => Object.assign({ ok: true }, x || {});
  const fail = e => ({ ok: false, error: e });
  const uid = (S, p) => p + (S.seq++);
  const now = o => (o && o.at) || Date.now();
  const first = n => String(n || '').replace(/^(Dra?\.)\s*/, '').split(' ')[0];
  const fmtDate = ts => new Date(ts).toLocaleString('es-CO', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });

  const getConv = (S, id) => S.conversations.find(c => c.id === id);
  const getAgent = (S, id) => S.agents.find(a => a.id === id);
  const getPatient = (S, id) => S.patients.find(p => p.id === id);
  const getTeam = (S, id) => S.teams.find(t => t.id === id);
  const can = (S, userId, perm) => { const a = getAgent(S, userId); return !!a && (PERM[perm] || []).includes(a.role); };
  const isOpen = c => !['resuelta', 'archivada'].includes(c.status);
  const load = (S, agentId) => S.conversations.filter(c => c.agentId === agentId && isOpen(c)).length;
  const covers = (S, agent, teamId) => {
    if (!agent || agent.role === 'admin') return false;
    const t = getTeam(S, teamId);
    return agent.role === 'supervisor' || agent.teamIds.includes(teamId) || !!(t && (t.coverage || []).includes(agent.id));
  };

  /* ---------- configuración por defecto ---------- */
  function defaultSettings() {
    return {
      ai: {
        enabled: true, feverThreshold: 38.0,
        alarmKeywords: ['dolor de pecho', 'no orino', 'rigidez de cuello'],
        sla: { 'Crítico': 15, 'Escalar': 60, 'Normal': 240 }, maxLoad: 12
      },
      automations: { autoAssign: true, alarmEscalation: true, slaAlerts: true, reopenRule: 'reopen' },
      protocolsApproved: false,
      protocols: {
        alarm: 'Gracias por avisarnos, {{nombre}}. Lo que describes necesita valoración del equipo de salud lo antes posible. Ya estamos avisando a tu equipo oncológico y una persona te escribirá en breve. Si sientes que es una emergencia, comunícate de inmediato con la línea de emergencias de tu centro de atención o acude a urgencias.',
        human: 'Claro, {{nombre}}. Te estoy comunicando con tu equipo de {{equipo}}. Una persona te responderá por este mismo chat.',
        nausea: 'Gracias por contarme, {{nombre}}. Las náuseas y el cansancio pueden presentarse durante algunos tratamientos y es importante que tu equipo lo sepa. Puedes comer porciones pequeñas, tomar líquidos en pequeños sorbos y descansar. No suspendas ni cambies ningún medicamento por tu cuenta. Si vomitas varias veces, no logras tomar líquidos o sientes que empeoras, avísame de inmediato. ¿Desde cuándo lo tienes y qué tan intenso es?',
        dizzy: 'Lamento que te sientas así, {{nombre}}. Mientras lo valora tu equipo, siéntate o recuéstate, evita levantarte de golpe y no manejes. No cambies ni suspendas tus medicamentos. Si el mareo es muy fuerte, te desmayas o aparece otro síntoma, avísame de inmediato. ¿Desde cuándo lo sientes?',
        symptoms: 'Es importante que avises a tu equipo si presentas fiebre, dificultad para respirar, sangrado, vómitos que no ceden, dolor intenso, mareos fuertes o confusión. Cuéntame qué sientes y desde cuándo y lo registro para tu enfermera.',
        bring: 'Para tu consulta lleva tu documento de identidad, tu carné o código de afiliación, tus exámenes recientes y la lista de tus medicamentos actuales. Si tu equipo te pidió algo adicional, te lo confirmará una enfermera.',
        pain: 'Siento que tengas dolor, {{nombre}}. Para registrarlo bien: ¿en qué parte lo sientes y qué tan intenso es del 0 al 10?',
        followup: 'Gracias, {{nombre}}. Dejo todo registrado y lo paso a tu enfermera del equipo de {{equipo}} para que haga seguimiento. Si empeoras o aparece fiebre, dificultad para respirar o sangrado, avísame de inmediato.',
        noInfo: 'No tengo información validada para responderte eso con seguridad, {{nombre}}. Voy a pasar tu consulta al equipo de {{equipo}} para que una persona te responda.',
        noVisit: 'No encuentro una cita validada en tu historial, {{nombre}}. Le pediré a tu enfermera que la confirme y te escriba por aquí.',
        unknown: 'Hola, soy el asistente de Oncontigo. Aún no logro identificarte. ¿Podrías escribirme tu nombre completo y tu número de documento? Un integrante del equipo te ayudará.'
      },
      whatsapp: { connected: false, phoneNumberId: '', webhookPath: '/functions/v1/whatsapp-webhook', note: 'Modo demostración: sin credenciales de WhatsApp Business.' }
    };
  }

  /* ---------- registro / notificaciones ---------- */
  function log(S, o) {
    S.activity.unshift(Object.assign({ id: uid(S, 'log'), at: Date.now() }, o));
    if (S.activity.length > 700) S.activity.length = 700;
  }
  function event(S, c, text, at) {
    c.messages.push({ id: uid(S, 'm'), type: 'event', text, at: at || Date.now() });
  }
  function notify(S, userId, type, text, convId, at) {
    if (!userId || !getAgent(S, userId)) return;
    const pref = (S.prefs[userId] || {})[type];
    if (pref === false) return;
    S.notifications.unshift({ id: uid(S, 'n'), userId, type, text, convId: convId || null, at: at || Date.now(), read: false });
    if (S.notifications.length > 400) S.notifications.length = 400;
  }
  function teamMembers(S, teamId) {
    return S.agents.filter(a => covers(S, a, teamId));
  }
  function notifyTeam(S, teamId, type, text, convId, at, exceptId) {
    teamMembers(S, teamId).forEach(a => { if (a.id !== exceptId) notify(S, a.id, type, text, convId, at); });
  }
  function notifySupervisors(S, type, text, convId, at) {
    S.agents.filter(a => a.role === 'supervisor').forEach(a => notify(S, a.id, type, text, convId, at));
  }

  /* ---------- etiquetas ---------- */
  function ensureTag(S, name, kind) {
    let t = S.tags.find(x => norm(x.name) === norm(name));
    if (!t) { t = { id: uid(S, 'tag'), name, kind: kind || 'clinica', color: kind === 'operativa' ? '#6B7280' : '#0094A8' }; S.tags.push(t); }
    return t;
  }
  function addTagByName(S, c, name) {
    const t = ensureTag(S, name);
    if (!c.tags.includes(t.id)) c.tags.push(t.id);
    return t;
  }

  /* ---------- SLA / espera ---------- */
  function waitingSince(c) {
    if (!isOpen(c)) return null;
    const ms = c.messages.filter(m => m.type === 'patient' || m.type === 'agent');
    let i = ms.length - 1, since = null;
    while (i >= 0 && ms[i].type === 'patient') { since = ms[i].at; i--; }
    if (since === null) return null;
    const needsHuman = ['derivando', 'humano_solicitado', 'humano_activo'].includes(c.aiState) || c.priority !== 'Normal';
    return needsHuman ? since : null;
  }
  function slaInfo(S, c, t) {
    t = t || Date.now();
    const since = waitingSince(c);
    if (since === null) return { waiting: false };
    const limit = (S.settings.ai.sla[c.priority] || S.settings.ai.sla.Normal) * MIN;
    const elapsed = t - since;
    return { waiting: true, since, elapsed, limit, remaining: limit - elapsed, breached: elapsed > limit };
  }
  function checkSla(S, t) {
    t = t || Date.now();
    if (!S.settings.automations.slaAlerts) return 0;
    let n = 0;
    S.conversations.forEach(c => {
      const s = slaInfo(S, c, t);
      if (!s.waiting) { c.slaNotified = false; return; }
      if (s.breached && !c.slaNotified) {
        c.slaNotified = true; n++;
        const p = getPatient(S, c.patientId);
        const txt = `SLA vencido: ${p.name} espera respuesta (${c.priority})`;
        if (c.agentId) notify(S, c.agentId, 'sla', txt, c.id, t); else notifyTeam(S, c.teamId, 'desatendida', `Conversación sin atender: ${p.name}`, c.id, t);
        notifySupervisors(S, 'sla', txt, c.id, t);
        log(S, { convId: c.id, by: 'sistema', action: 'sla', detail: txt, at: t });
      }
    });
    return n;
  }

  /* ---------- triage de IA (reglas seguras, sin diagnóstico) ---------- */
  function fill(S, txt, p, c) {
    const team = c && getTeam(S, c.teamId || p.teamId);
    return txt.replace(/\{\{nombre\}\}/g, first(p.name)).replace(/\{\{equipo\}\}/g, team ? team.name : 'atención al paciente');
  }
  function triage(S, text, p, c) {
    const t = norm(text), ai = S.settings.ai, P = S.settings.protocols;
    const r = { intent: 'desconocido', alarm: [], humanRequested: null, reply: null, basic: false, needsInfo: false, tags: [], symptoms: [], pending: null, feverBelow: false };

    // 1) señales de alarma: siempre tienen prioridad sobre cualquier otra intención
    const temp = t.match(/(\d{2}(?:[.,]\d)?)\s*(?:°|º|grados|c\b)/);
    const v = temp ? parseFloat(temp[1].replace(',', '.')) : null;
    if (/fiebre|calentura|escalofri|temperatura/.test(t)) {
      r.tags.push('Fiebre');
      if (v === null || v >= ai.feverThreshold) { r.alarm.push(v ? `fiebre (${v} °C)` : 'fiebre'); r.symptoms.push(v ? `fiebre ${v} °C` : 'fiebre'); }
      else { r.feverBelow = true; r.symptoms.push(`temperatura ${v} °C`); }
    }
    if (/no puedo respirar|falta (de |el )?aire|dificultad (para )?respirar|me ahogo|ahogo|respiro muy mal/.test(t)) { r.alarm.push('dificultad respiratoria'); r.symptoms.push('dificultad respiratoria'); }
    if (/sangrado|sangrando|hemorragia|vomit\w* sangre|sangre (abundante|en la|en el|mucha)|heces con sangre|orina con sangre/.test(t)) { r.alarm.push('sangrado'); r.symptoms.push('sangrado'); }
    if (/desmay|inconsciente|confus|no reacciona|convuls|no responde|alteracion de conciencia/.test(t)) { r.alarm.push('alteración de conciencia'); r.symptoms.push('alteración de conciencia'); }
    (ai.alarmKeywords || []).forEach(k => { if (k && t.includes(norm(k))) { r.alarm.push(k); r.symptoms.push(k); } });
    if (r.alarm.length) { r.intent = 'alarma'; r.reply = fill(S, P.alarm, p, c); return r; }

    // 2) solicitud de atención humana
    if (/(hablar|comunic\w*|contactar|pasame|pasar|quiero|necesito|me atienda|atiendan).{0,40}(enfermer|medic|doctor|persona|humano|asesor|agente|especialista)/.test(t)) {
      r.intent = 'humano'; r.humanRequested = /medic|doctor/.test(t) ? 'medico' : 'enfermera';
      r.reply = fill(S, P.human, p, c); return r;
    }
    // 3) respuesta de seguimiento a una pregunta previa de la IA
    if (c && c.pending) {
      const n = t.match(/\b(10|[0-9])\b(?:\s*(?:de|\/)\s*10)?/);
      if (c.pending.intent === 'dolor' && n && +n[1] >= 7) { r.intent = 'dolor_intenso'; r.symptoms.push(`dolor intensidad ${n[1]}/10`); r.humanRequested = 'enfermera'; r.reply = fill(S, P.human, p, c); r.tags.push('Dolor'); return r; }
      r.intent = 'followup'; r.reply = fill(S, P.followup, p, c); r.tags.push('Requiere seguimiento'); if (n && c.pending.intent === 'dolor') r.symptoms.push(`dolor intensidad ${n[1]}/10`); return r;
    }
    // 4) consultas básicas con información validada
    if (/(cuando|que dia|fecha|hora).{0,40}(cita|consulta|control|quimio|sesion)|proxima cita|mi cita/.test(t)) {
      r.intent = 'cita';
      if (p.nextVisit && p.nextValidated) { r.reply = `Tu próxima cita es el ${fmtDate(p.nextVisit)}. ${p.site ? 'Debes acudir a: ' + p.site + '.' : ''}`; r.basic = true; }
      else { r.reply = fill(S, P.noVisit, p, c); r.tags.push('Cita pendiente'); }
      return r;
    }
    if (/donde (debo|tengo que|queda|es)|a donde (debo|voy)|direccion|sede|ubicacion|acudir/.test(t)) {
      r.intent = 'donde';
      if (p.site) { r.reply = `Debes acudir a: ${p.site}.`; r.basic = true; } else r.reply = fill(S, P.noInfo, p, c);
      return r;
    }
    if (/que (debo|tengo que) llevar|que llevo|documentos? (para|a)|llevar a (mi )?(consulta|cita)/.test(t)) { r.intent = 'llevar'; r.reply = fill(S, P.bring, p, c); r.basic = true; return r; }
    if (/nausea|ganas de vomitar|vomit/.test(t)) { r.intent = 'nausea'; r.tags.push('Náuseas'); r.symptoms.push('náuseas'); r.reply = fill(S, P.nausea, p, c); r.basic = true; r.pending = { intent: 'nausea' }; return r; }
    if (/mareo|mareada|mareado|vertigo/.test(t)) { r.intent = 'mareo'; r.tags.push('Mareos'); r.symptoms.push('mareos'); r.reply = fill(S, P.dizzy, p, c); r.basic = true; r.pending = { intent: 'mareo' }; return r; }
    if (/que sintomas|sintomas (debo|tengo)|cuando (debo )?avisar/.test(t)) { r.intent = 'sintomas'; r.reply = fill(S, P.symptoms, p, c); r.basic = true; return r; }
    if (/dolor|duele|me duele/.test(t)) { r.intent = 'dolor'; r.tags.push('Dolor'); r.symptoms.push('dolor'); r.reply = fill(S, P.pain, p, c); r.needsInfo = true; r.pending = { intent: 'dolor' }; return r; }
    // 5) no hay información suficiente → reconocerlo y derivar
    r.intent = 'sin_info'; r.reply = fill(S, P.noInfo, p, c);
    return r;
  }

  /* ---------- enrutamiento y asignación ---------- */
  function pickAgent(S, teamId, prio) {
    const max = S.settings.ai.maxLoad || 99;
    const cands = S.agents.filter(a => a.available && ['enfermera', 'medico'].includes(a.role) && covers(S, a, teamId) && load(S, a.id) < max);
    const pref = prio === 'Crítico' ? 'medico' : 'enfermera';
    cands.sort((a, b) => load(S, a.id) - load(S, b.id) || (a.role === pref ? -1 : 1) - (b.role === pref ? -1 : 1));
    return cands[0] || null;
  }
  function assignInternal(S, c, agent, by, reason, at) {
    const p = getPatient(S, c.patientId);
    c.agentId = agent.id; c.queue = false;
    event(S, c, `Asignada a ${agent.name}${reason ? ' · ' + reason : ''}`, at);
    log(S, { convId: c.id, by, action: 'asignacion', detail: `→ ${agent.name}${reason ? ' (' + reason + ')' : ''}`, at });
    if (by !== agent.id) notify(S, agent.id, 'asignacion', `Se te asignó la conversación de ${p.name}`, c.id, at);
  }
  function routeConversation(S, c, reason, at) {
    const p = getPatient(S, c.patientId);
    if (p.teamId && c.teamId !== p.teamId) c.teamId = p.teamId; // nunca se deriva fuera de la especialidad sin regla de cobertura
    if (!c.teamId) {
      c.queue = true; c.agentId = null;
      event(S, c, 'Paciente sin especialidad registrada: queda en cola para un supervisor', at);
      notifySupervisors(S, 'nueva', `Contacto sin identificar: ${p.name}`, c.id, at); return;
    }
    const cur = c.agentId && getAgent(S, c.agentId);
    if (cur && cur.available && covers(S, cur, c.teamId)) return;
    if (!S.settings.automations.autoAssign) {
      c.agentId = null; c.queue = true;
      notifyTeam(S, c.teamId, 'nueva', `Conversación sin asignar: ${p.name}`, c.id, at); return;
    }
    const ag = pickAgent(S, c.teamId, c.priority);
    if (ag) assignInternal(S, c, ag, 'sistema', 'Asignación automática: ' + reason, at);
    else {
      c.agentId = null; c.queue = true;
      event(S, c, `Sin especialistas disponibles en ${getTeam(S, c.teamId).name}. Queda en la cola del equipo y se avisó al supervisor`, at);
      notifyTeam(S, c.teamId, 'nueva', `En cola (sin disponibilidad): ${p.name}`, c.id, at);
      notifySupervisors(S, 'escalamiento', `Sin disponibilidad en ${getTeam(S, c.teamId).name}: ${p.name} en cola`, c.id, at);
      log(S, { convId: c.id, by: 'sistema', action: 'cola', detail: 'Sin especialistas disponibles', at });
    }
  }
  function raisePriority(S, c, prio, by, reason, at) {
    if (RANK[prio] >= RANK[c.priority]) return false; // solo sube: la IA nunca baja una prioridad
    c.escalations.push({ at, by, from: c.priority, to: prio, reason });
    log(S, { convId: c.id, by, action: 'prioridad', detail: `${c.priority} → ${prio}: ${reason}`, at });
    c.priority = prio; return true;
  }
  function buildSummary(c, reason) {
    const pm = c.messages.filter(m => m.type === 'patient'), am = c.messages.filter(m => m.type === 'ai');
    const all = norm(pm.map(m => m.text).join(' . '));
    const on = all.match(/desde (anoche|ayer|hoy|hace [a-z0-9 ]{3,18}|el [a-z0-9 ]{3,14})/);
    const cut = (t, n) => t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t;
    const key = /^Señal de alarma/.test(reason) ? pm[pm.length - 1] : pm[0];
    return {
      motivo: key ? cut(key.text, 160) : '', sintomas: c.symptoms.slice(), inicio: on ? on[0] : 'No indicado',
      urgencia: c.priority, preguntas: pm.slice(-3).map(m => cut(m.text, 120)),
      respuestas: am.slice(-3).map(m => cut(m.text, 90)), derivacion: reason
    };
  }
  function summaryEvent(S, c, reason, at) {
    c.messages.push({ id: uid(S, 'm'), type: 'summary', data: buildSummary(c, reason), at: at + 1 });
  }

  function applyTriage(S, c, p, r, at) {
    r.symptoms.forEach(s => { if (!c.symptoms.includes(s)) c.symptoms.push(s); });
    r.tags.forEach(n => addTagByName(S, c, n));
    const aiMsg = txt => c.messages.push({ id: uid(S, 'm'), type: 'ai', text: txt, at, author: 'ia' });
    c.pending = null;
    if (r.alarm.length && S.settings.automations.alarmEscalation) {
      raisePriority(S, c, 'Crítico', 'ia', 'Señal de alarma: ' + r.alarm.join(', '), at);
      c.status = 'escalada'; c.aiState = 'derivando'; aiMsg(r.reply);
      event(S, c, `Señal de alarma detectada por la IA (${r.alarm.join(', ')}). Escalamiento inmediato`, at + 1);
      summaryEvent(S, c, 'Señal de alarma: ' + r.alarm.join(', '), at + 1);
      routeConversation(S, c, 'señal de alarma', at + 2);
      notifyTeam(S, c.teamId, 'critico', `CRÍTICO: ${p.name} reporta ${r.alarm.join(', ')}`, c.id, at + 2);
      notifySupervisors(S, 'critico', `CRÍTICO: ${p.name} reporta ${r.alarm.join(', ')}`, c.id, at + 2);
      log(S, { convId: c.id, by: 'ia', action: 'alarma', detail: 'Escalamiento inmediato: ' + r.alarm.join(', '), at });
    } else if (r.humanRequested || r.alarm.length || r.feverBelow) {
      const kind = r.humanRequested || 'enfermera';
      raisePriority(S, c, 'Escalar', 'ia', r.feverBelow ? 'Temperatura bajo el umbral: revisión humana' : 'El paciente solicitó atención humana', at);
      c.aiState = 'humano_solicitado'; if (c.status === 'abierta') c.status = 'pendiente';
      aiMsg(r.reply || fill(S, S.settings.protocols.human, p, c));
      addTagByName(S, c, kind === 'medico' ? 'Solicita médico' : 'Solicita enfermera');
      summaryEvent(S, c, kind === 'medico' ? 'Solicitud de médico' : 'Solicitud de enfermera', at);
      routeConversation(S, c, 'solicitud de atención humana', at + 2);
      log(S, { convId: c.id, by: 'ia', action: 'derivacion', detail: 'Atención humana solicitada → ' + getTeam(S, c.teamId).name, at });
    } else if (r.needsInfo) {
      c.aiState = 'necesita_info'; c.pending = r.pending; aiMsg(r.reply);
      log(S, { convId: c.id, by: 'ia', action: 'ia', detail: `Consulta "${r.intent}": solicita más información`, at });
    } else if (r.basic) {
      c.aiState = 'atendiendo'; c.pending = r.pending || null; aiMsg(r.reply);
      log(S, { convId: c.id, by: 'ia', action: 'ia', detail: `Consulta "${r.intent}" respondida con información validada`, at });
    } else {
      c.aiState = 'derivando'; aiMsg(r.reply);
      summaryEvent(S, c, r.intent === 'followup' ? 'Seguimiento solicitado por la IA' : 'Sin información suficiente para responder', at);
      routeConversation(S, c, 'derivación por IA', at + 2);
      log(S, { convId: c.id, by: 'ia', action: 'derivacion', detail: `Consulta "${r.intent}" derivada a ${getTeam(S, c.teamId) ? getTeam(S, c.teamId).name : 'supervisor'}`, at });
    }
  }

  /* ---------- conversaciones ---------- */
  function newConversation(S, patientId, at, extra) {
    const p = getPatient(S, patientId);
    const c = Object.assign({
      id: uid(S, 'c'), patientId, channel: 'Colombia WhatsApp', site: p.site ? p.site.split(' – ')[0] : 'Montería', teamId: p.teamId || null, agentId: null, queue: false,
      status: 'abierta', priority: 'Normal', aiState: 'atendiendo', pending: null, tags: [], symptoms: [], messages: [], lastAt: at, unread: 0,
      escalations: [], participants: [], mentions: [], slaNotified: false, createdAt: at
    }, extra || {});
    S.conversations.push(c);
    if (p.teamId) addTagByName(S, c, p.cancer.charAt(0).toUpperCase() + p.cancer.slice(1));
    return c;
  }
  function receiveMessage(S, convId, text, o) {
    o = o || {};
    const at = now(o);
    let c = getConv(S, convId); if (!c) return fail('Conversación no encontrada');
    const p = getPatient(S, c.patientId);
    text = String(text || '').trim();
    if (!text && !o.attachment) return fail('El mensaje está vacío');
    if (text.length > 4000) return fail('El mensaje supera los 4000 caracteres');
    if (!isOpen(c)) {
      if (S.settings.automations.reopenRule === 'new') {
        const prev = c; c = newConversation(S, p.id, at, { prevId: prev.id });
        event(S, c, 'Nueva conversación: el historial anterior se conserva', at);
        notifyTeam(S, c.teamId, 'nueva', `Nueva conversación de ${p.name}`, c.id, at);
      } else {
        c.status = 'abierta'; c.priority = c.prevPriority && c.prevPriority !== 'Resuelto' ? c.prevPriority : 'Normal'; c.resolvedAt = null;
        event(S, c, 'Conversación reabierta por nuevo mensaje del paciente', at);
        log(S, { convId: c.id, by: 'sistema', action: 'reabrir', detail: 'Nuevo mensaje del paciente', at });
      }
    }
    c.messages.push({ id: uid(S, 'm'), type: 'patient', text, at, attachment: o.attachment || null, waId: o.waId || null });
    c.lastAt = at; c.unread = (c.unread || 0) + 1;
    if (c.agentId) notify(S, c.agentId, 'mensaje', `Nuevo mensaje de ${p.name}`, c.id, at);
    const ai = S.settings.ai;
    if (!ai.enabled || ['humano_activo', 'pausada'].includes(c.aiState)) {
      // la IA no responde, pero una señal de alarma nunca debe pasar inadvertida
      const r = triage(S, text, p, c);
      if (r.alarm.length) {
        raisePriority(S, c, 'Crítico', 'ia', 'Señal de alarma: ' + r.alarm.join(', '), at);
        event(S, c, `Alerta automática: el paciente reporta ${r.alarm.join(', ')}. La IA no responde porque hay atención humana`, at + 1);
        r.symptoms.forEach(s => { if (!c.symptoms.includes(s)) c.symptoms.push(s); });
        notifyTeam(S, c.teamId, 'critico', `CRÍTICO: ${p.name} reporta ${r.alarm.join(', ')}`, c.id, at + 1);
        notifySupervisors(S, 'critico', `CRÍTICO: ${p.name} reporta ${r.alarm.join(', ')}`, c.id, at + 1);
      }
      if (!c.agentId && !c.queue) routeConversation(S, c, 'mensaje nuevo', at + 1);
      return ok({ convId: c.id, aiReplied: false });
    }
    const r = triage(S, text, p, c);
    applyTriage(S, c, p, r, at + 1500);
    return ok({ convId: c.id, aiReplied: true, triage: r });
  }
  function sendAgentMessage(S, convId, byId, text, o) {
    o = o || {}; const at = now(o);
    const c = getConv(S, convId), a = getAgent(S, byId);
    if (!c) return fail('Conversación no encontrada');
    if (!can(S, byId, 'respond')) return fail('Tu rol no puede responder a pacientes');
    text = String(text || '').trim();
    if (!text && !o.attachment) return fail('Escribe un mensaje antes de enviar');
    if (text.length > 4000) return fail('El mensaje supera los 4000 caracteres');
    if (!covers(S, a, c.teamId) && a.role !== 'supervisor') return fail('No perteneces al equipo de esta conversación');
    if (c.aiState !== 'humano_activo') { event(S, c, `${a.name} tomó la conversación. La IA queda en pausa`, at); c.aiState = 'humano_activo'; }
    if (!c.agentId) assignInternal(S, c, a, byId, 'Respondió primero', at);
    if (c.status === 'abierta' || c.status === 'pendiente') c.status = 'en_atencion';
    c.messages.push({ id: uid(S, 'm'), type: 'agent', text, at, author: byId, status: 'sent', attachment: o.attachment || null });
    c.lastAt = at; c.unread = 0; c.slaNotified = false; c.queue = false; c.pending = null;
    if (!c.participants.includes(byId)) c.participants.push(byId);
    return ok({ convId: c.id });
  }
  function addNote(S, convId, byId, text, o) {
    o = o || {}; const at = now(o);
    const c = getConv(S, convId), a = getAgent(S, byId);
    if (!c) return fail('Conversación no encontrada');
    text = String(text || '').trim();
    if (!text) return fail('Escribe la nota antes de guardarla');
    const mentions = [];
    S.agents.forEach(x => {
      const full = '@' + norm(x.name), fn = '@' + norm(first(x.name));
      if (norm(text).includes(full) || new RegExp(fn + '\\b').test(norm(text))) mentions.push(x.id);
    });
    c.messages.push({ id: uid(S, 'm'), type: 'note', text, at, author: byId, mentions });
    mentions.forEach(id => { if (!c.mentions.includes(id)) c.mentions.push(id); if (id !== byId) notify(S, id, 'mencion', `${a.name} te mencionó en la conversación de ${getPatient(S, c.patientId).name}`, c.id, at); });
    if (!c.participants.includes(byId)) c.participants.push(byId);
    log(S, { convId: c.id, by: byId, action: 'nota', detail: 'Nota privada' + (mentions.length ? ` (menciona a ${mentions.length})` : ''), at });
    return ok({ mentions });
  }
  function setAI(S, convId, byId, active) {
    const c = getConv(S, convId); if (!c) return fail('Conversación no encontrada');
    if (!can(S, byId, 'respond')) return fail('Tu rol no puede cambiar el estado de la IA');
    c.aiState = active ? 'atendiendo' : 'pausada';
    event(S, c, active ? 'IA reanudada' : 'IA pausada por un agente');
    log(S, { convId, by: byId, action: 'ia', detail: active ? 'IA reanudada' : 'IA pausada' });
    return ok();
  }
  function assign(S, convId, agentId, byId, reason, o) {
    const at = now(o), c = getConv(S, convId), ag = getAgent(S, agentId), by = getAgent(S, byId);
    if (!c || !ag) return fail('Datos no válidos');
    if (agentId !== byId && !can(S, byId, 'assign')) return fail('Solo un supervisor puede asignar a otra persona');
    if (agentId === byId && !can(S, byId, 'respond')) return fail('Tu rol no puede atender conversaciones');
    if (!covers(S, ag, c.teamId)) return fail(`${ag.name} no pertenece al equipo ${getTeam(S, c.teamId).name} ni tiene una regla de cobertura`);
    if (c.agentId === agentId) return fail('La conversación ya está asignada a esa persona');
    const prev = c.agentId && getAgent(S, c.agentId);
    assignInternal(S, c, ag, byId, reason || '', at);
    if (prev && prev.id !== byId) notify(S, prev.id, 'asignacion', `Tu conversación con ${getPatient(S, c.patientId).name} fue reasignada a ${ag.name}`, c.id, at);
    return ok();
  }
  function changeTeam(S, convId, teamId, byId, reason, o) {
    const at = now(o), c = getConv(S, convId), t = getTeam(S, teamId);
    if (!c || !t) return fail('Datos no válidos');
    if (!can(S, byId, 'changeTeam')) return fail('Solo un supervisor puede cambiar el equipo');
    if (!reason || reason.trim().length < 5) return fail('Indica el motivo del cambio de equipo');
    if (c.teamId === teamId) return fail('La conversación ya pertenece a ese equipo');
    const p = getPatient(S, c.patientId);
    const prev = getTeam(S, c.teamId);
    if (p.teamId && p.teamId !== teamId && !t.crossCover) return fail(`El paciente pertenece a ${prev ? prev.name : 'otra especialidad'}. ${t.name} no tiene una regla de cobertura explícita para esta conversación`);
    c.teamId = teamId; c.agentId = null; c.queue = false;
    event(S, c, `Equipo cambiado de ${prev ? prev.name : '—'} a ${t.name} · ${reason}`, at);
    log(S, { convId, by: byId, action: 'equipo', detail: `${prev ? prev.name : '—'} → ${t.name}: ${reason}`, at });
    notifyTeam(S, teamId, 'equipo', `Conversación de ${p.name} transferida a ${t.name}`, c.id, at, byId);
    routeConversation(S, c, 'cambio de equipo', at);
    return ok();
  }
  function setPriority(S, convId, prio, byId, reason, o) {
    const at = now(o), c = getConv(S, convId);
    if (!c) return fail('Conversación no encontrada');
    if (!(prio in RANK) || prio === 'Resuelto') return fail('Prioridad no válida');
    if (!can(S, byId, 'respond') && !can(S, byId, 'assign')) return fail('Tu rol no puede cambiar la prioridad');
    if (prio === c.priority) return fail('La conversación ya tiene esa prioridad');
    const lowering = RANK[prio] > RANK[c.priority];
    if (lowering) {
      if (!reason || reason.trim().length < 5) return fail('Indica el motivo para reducir la prioridad');
      if (c.priority === 'Crítico' && !can(S, byId, 'lowerCritical')) return fail('Solo un médico o supervisor puede reducir una prioridad crítica');
    }
    c.escalations.push({ at, by: byId, from: c.priority, to: prio, reason: reason || '' });
    log(S, { convId, by: byId, action: 'prioridad', detail: `${c.priority} → ${prio}${reason ? ': ' + reason : ''}`, at });
    event(S, c, `Prioridad: ${c.priority} → ${prio}${reason ? ' · ' + reason : ''}`, at);
    c.priority = prio;
    if (prio === 'Crítico') { notifyTeam(S, c.teamId, 'critico', `CRÍTICO: ${getPatient(S, c.patientId).name}`, c.id, at, byId); c.status = 'escalada'; }
    else if (c.status === 'escalada' && prio === 'Normal') c.status = 'en_atencion';
    return ok();
  }
  function escalate(S, convId, byId, level, reason, o) {
    const at = now(o), c = getConv(S, convId);
    if (!c) return fail('Conversación no encontrada');
    if (!can(S, byId, 'respond')) return fail('Tu rol no puede escalar conversaciones');
    if (!reason || reason.trim().length < 5) return fail('Indica el motivo del escalamiento');
    if (!['Escalar', 'Crítico'].includes(level)) return fail('Nivel no válido');
    raisePriority(S, c, level, byId, reason, at);
    c.status = 'escalada';
    event(S, c, `Escalada (${level}) por ${getAgent(S, byId).name} · ${reason}`, at);
    log(S, { convId, by: byId, action: 'escalamiento', detail: `${level}: ${reason}`, at });
    const p = getPatient(S, c.patientId);
    const type = level === 'Crítico' ? 'critico' : 'escalamiento';
    notifySupervisors(S, type, `${level === 'Crítico' ? 'CRÍTICO' : 'Escalada'}: ${p.name} · ${reason}`, c.id, at);
    notifyTeam(S, c.teamId, type, `${level === 'Crítico' ? 'CRÍTICO' : 'Escalada'}: ${p.name}`, c.id, at, byId);
    return ok();
  }
  function resolve(S, convId, byId, note, o) {
    const at = now(o), c = getConv(S, convId);
    if (!c) return fail('Conversación no encontrada');
    if (!can(S, byId, 'respond')) return fail('Tu rol no puede resolver conversaciones');
    if (!isOpen(c)) return fail('La conversación ya está resuelta');
    c.prevPriority = c.priority; c.priority = 'Resuelto'; c.status = 'resuelta'; c.resolvedAt = at; c.resolvedBy = byId; c.resolutionNote = (note || '').trim(); c.queue = false; c.pending = null;
    event(S, c, `Resuelta por ${getAgent(S, byId).name}${c.resolutionNote ? ' · ' + c.resolutionNote : ''}`, at);
    log(S, { convId, by: byId, action: 'resolver', detail: c.resolutionNote || 'Sin nota', at });
    return ok();
  }
  function reopen(S, convId, byId, reason, o) {
    const at = now(o), c = getConv(S, convId);
    if (!c) return fail('Conversación no encontrada');
    if (!can(S, byId, 'respond')) return fail('Tu rol no puede reabrir conversaciones');
    if (c.status !== 'resuelta' && c.status !== 'archivada') return fail('La conversación ya está abierta');
    c.status = 'abierta'; c.priority = c.prevPriority && c.prevPriority !== 'Resuelto' ? c.prevPriority : 'Normal'; c.resolvedAt = null;
    event(S, c, `Reabierta por ${getAgent(S, byId).name}${reason ? ' · ' + reason : ''}`, at);
    log(S, { convId, by: byId, action: 'reabrir', detail: reason || '', at });
    return ok();
  }
  function archive(S, convId, byId, archived) {
    const c = getConv(S, convId);
    if (!c) return fail('Conversación no encontrada');
    if (!can(S, byId, 'respond') && !can(S, byId, 'assign')) return fail('Tu rol no puede archivar');
    if (archived) { if (c.status !== 'resuelta') return fail('Solo se pueden archivar conversaciones resueltas'); c.status = 'archivada'; }
    else { if (c.status !== 'archivada') return fail('La conversación no está archivada'); c.status = 'resuelta'; }
    log(S, { convId, by: byId, action: archived ? 'archivar' : 'desarchivar', detail: '' });
    event(S, c, archived ? 'Archivada' : 'Desarchivada');
    return ok();
  }
  function addTag(S, convId, tagId, byId) {
    const c = getConv(S, convId), t = S.tags.find(x => x.id === tagId);
    if (!c || !t) return fail('Etiqueta no válida');
    if (c.tags.includes(tagId)) return fail('La conversación ya tiene esa etiqueta');
    c.tags.push(tagId); log(S, { convId, by: byId, action: 'etiqueta', detail: '+ ' + t.name }); return ok();
  }
  function removeTag(S, convId, tagId, byId) {
    const c = getConv(S, convId), t = S.tags.find(x => x.id === tagId);
    if (!c || !t) return fail('Etiqueta no válida');
    c.tags = c.tags.filter(x => x !== tagId); log(S, { convId, by: byId, action: 'etiqueta', detail: '− ' + t.name }); return ok();
  }
  function markRead(S, convId) { const c = getConv(S, convId); if (c) c.unread = 0; }

  /* ---------- administración ---------- */
  function createTag(S, name, kind, color, byId) {
    name = String(name || '').trim();
    if (!can(S, byId, 'manageTags')) return fail('Sin permisos para gestionar etiquetas');
    if (name.length < 2) return fail('El nombre debe tener al menos 2 caracteres');
    if (name.length > 30) return fail('El nombre no puede superar 30 caracteres');
    if (S.tags.some(t => norm(t.name) === norm(name))) return fail('Ya existe una etiqueta con ese nombre');
    const t = { id: uid(S, 'tag'), name, kind: kind || 'operativa', color: color || '#6B7280' }; S.tags.push(t);
    log(S, { by: byId, action: 'etiqueta', detail: 'Etiqueta creada: ' + name }); return ok({ tag: t });
  }
  function updateTag(S, id, patch, byId) {
    const t = S.tags.find(x => x.id === id); if (!t) return fail('Etiqueta no encontrada');
    if (!can(S, byId, 'manageTags')) return fail('Sin permisos para gestionar etiquetas');
    const name = String(patch.name || t.name).trim();
    if (name.length < 2) return fail('El nombre debe tener al menos 2 caracteres');
    if (S.tags.some(x => x.id !== id && norm(x.name) === norm(name))) return fail('Ya existe una etiqueta con ese nombre');
    Object.assign(t, { name, kind: patch.kind || t.kind, color: patch.color || t.color });
    log(S, { by: byId, action: 'etiqueta', detail: 'Etiqueta editada: ' + name }); return ok();
  }
  function deleteTag(S, id, byId) {
    if (!can(S, byId, 'deleteTag')) return fail('Solo un supervisor o administrador puede eliminar etiquetas');
    const t = S.tags.find(x => x.id === id); if (!t) return fail('Etiqueta no encontrada');
    S.tags = S.tags.filter(x => x.id !== id); S.conversations.forEach(c => { c.tags = c.tags.filter(x => x !== id); });
    log(S, { by: byId, action: 'etiqueta', detail: 'Etiqueta eliminada: ' + t.name }); return ok();
  }
  function saveTeam(S, data, byId) {
    if (!can(S, byId, 'manageTeams')) return fail('Solo un supervisor o administrador gestiona equipos');
    const name = String(data.name || '').trim();
    if (name.length < 3) return fail('El nombre del equipo debe tener al menos 3 caracteres');
    if (S.teams.some(t => t.id !== data.id && norm(t.name) === norm(name))) return fail('Ya existe un equipo con ese nombre');
    if (data.id) { const t = getTeam(S, data.id); Object.assign(t, { name, desc: data.desc || '' }); log(S, { by: byId, action: 'equipo', detail: 'Equipo editado: ' + name }); return ok({ team: t }); }
    const t = { id: uid(S, 't'), name, desc: data.desc || '', color: data.color || '#0094A8', coverage: [] }; S.teams.push(t);
    log(S, { by: byId, action: 'equipo', detail: 'Equipo creado: ' + name }); return ok({ team: t });
  }
  function addMember(S, teamId, agentId, byId) {
    if (!can(S, byId, 'manageTeams')) return fail('Solo un supervisor o administrador gestiona equipos');
    const a = getAgent(S, agentId), t = getTeam(S, teamId); if (!a || !t) return fail('Datos no válidos');
    if (a.teamIds.includes(teamId)) return fail(`${a.name} ya es integrante de ${t.name}`);
    a.teamIds.push(teamId); log(S, { by: byId, action: 'equipo', detail: `${a.name} se añadió a ${t.name}` }); return ok();
  }
  function removeMember(S, teamId, agentId, byId) {
    if (!can(S, byId, 'manageTeams')) return fail('Solo un supervisor o administrador gestiona equipos');
    const a = getAgent(S, agentId); if (!a) return fail('Datos no válidos');
    const open = S.conversations.filter(c => c.agentId === agentId && c.teamId === teamId && isOpen(c));
    open.forEach(c => { c.agentId = null; c.queue = true; event(S, c, `${a.name} salió del equipo: la conversación vuelve a la cola`); });
    a.teamIds = a.teamIds.filter(x => x !== teamId);
    log(S, { by: byId, action: 'equipo', detail: `${a.name} salió de ${getTeam(S, teamId).name}` }); return ok({ released: open.length });
  }
  function saveAgent(S, data, byId) {
    if (!can(S, byId, 'manageAgents')) return fail('Sin permisos para gestionar agentes');
    const name = String(data.name || '').trim();
    if (name.length < 3) return fail('Escribe el nombre completo');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.email || '')) return fail('Escribe un correo válido');
    if (!ROLES[data.role]) return fail('Selecciona un rol');
    if (S.agents.some(a => norm(a.email) === norm(data.email))) return fail('Ya existe una persona con ese correo');
    const a = { id: uid(S, 'a'), name, role: data.role, teamIds: data.teamId ? [data.teamId] : [], available: true, email: data.email, initials: name.split(' ').map(x => x[0]).slice(0, 2).join('').toUpperCase() };
    S.agents.push(a); log(S, { by: byId, action: 'agente', detail: 'Agente creado: ' + name }); return ok({ agent: a });
  }
  function setAvailability(S, agentId, available, byId) {
    const a = getAgent(S, agentId); if (!a) return fail('Agente no encontrado');
    if (agentId !== byId && !can(S, byId, 'manageAgents')) return fail('Solo puedes cambiar tu propia disponibilidad');
    a.available = !!available; log(S, { by: byId, action: 'agente', detail: `${a.name}: ${available ? 'disponible' : 'no disponible'}` }); return ok();
  }
  function savePatient(S, id, patch, byId) {
    const p = getPatient(S, id); if (!p) return fail('Paciente no encontrado');
    if (!can(S, byId, 'respond') && !can(S, byId, 'manageAgents')) return fail('Sin permisos para editar datos del paciente');
    if (patch.email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(patch.email)) return fail('Correo no válido');
    if (patch.phone && !/^\+?[\d\s()-]{7,20}$/.test(patch.phone)) return fail('Teléfono no válido');
    const before = { phone: p.phone, email: p.email, city: p.city };
    ['phone', 'email', 'city'].forEach(k => { if (patch[k] !== undefined) p[k] = patch[k]; });
    log(S, { by: byId, action: 'paciente', detail: `Datos de contacto de ${p.name} editados`, patientId: id, before });
    return ok();
  }
  function viewClinical(S, patientId, byId) {
    if (!can(S, byId, 'viewClinical')) return fail('Tu rol no tiene acceso a información clínica');
    const p = getPatient(S, patientId);
    log(S, { by: byId, action: 'auditoria', detail: `Consultó información clínica de ${p.name}`, patientId });
    return ok({ patient: p });
  }
  function saveClinical(S, id, patch, byId) {
    const p = getPatient(S, id); if (!p) return fail('Paciente no encontrado');
    if (!can(S, byId, 'editClinical')) return fail('Solo un médico o supervisor puede editar información clínica');
    if (patch.treatment !== undefined) { if (String(patch.treatment).trim().length < 3) return fail('Describe el tratamiento registrado'); p.treatment = String(patch.treatment).trim(); }
    if (patch.nextVisit !== undefined) {
      if (patch.nextVisit === '') { p.nextVisit = null; p.nextValidated = false; }
      else { const t = new Date(patch.nextVisit).getTime(); if (isNaN(t)) return fail('La fecha de la cita no es válida'); p.nextVisit = t; p.nextValidated = !!patch.nextValidated; }
    }
    log(S, { by: byId, action: 'auditoria', detail: `Editó información clínica de ${p.name}`, patientId: id });
    return ok();
  }
  function addQuickReply(S, title, text, byId) {
    title = String(title || '').trim(); text = String(text || '').trim();
    if (title.length < 2) return fail('Escribe un título'); if (text.length < 5) return fail('El texto es muy corto');
    S.quickReplies.push({ id: uid(S, 'q'), title, text }); log(S, { by: byId, action: 'respuesta', detail: 'Respuesta rápida creada: ' + title }); return ok();
  }

  /* ---------- métricas ---------- */
  function responseTimes(c) {
    const out = []; let since = null;
    c.messages.forEach(m => {
      if (m.type === 'patient' && since === null) since = m.at;
      if (m.type === 'agent' && since !== null) { out.push(m.at - since); since = null; }
    });
    return out;
  }
  function teamStats(S, teamId, t) {
    t = t || Date.now();
    const cs = S.conversations.filter(c => c.teamId === teamId);
    const open = cs.filter(isOpen), times = [].concat(...cs.map(responseTimes));
    return {
      assigned: open.filter(c => c.agentId).length, queue: open.filter(c => !c.agentId).length,
      pending: open.filter(c => slaInfo(S, c, t).waiting).length, escalated: open.filter(c => c.status === 'escalada').length,
      avgResponseMin: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length / MIN) : null,
      available: teamMembers(S, teamId).filter(a => a.available && a.role !== 'supervisor').length
    };
  }

  /* ---------- WhatsApp Business: adaptador preparado (sin credenciales reales) ---------- */
  function parseWebhook(payload) {
    const out = [];
    ((payload && payload.entry) || []).forEach(e => (e.changes || []).forEach(ch => {
      const v = ch.value || {};
      (v.messages || []).forEach(m => out.push({
        type: 'message', id: m.id, from: m.from, text: (m.text && m.text.body) || `[${m.type || 'mensaje'}]`, ts: (+m.timestamp || 0) * 1000,
        name: ((v.contacts || []).find(c => c.wa_id === m.from) || {}).profile && (v.contacts.find(c => c.wa_id === m.from).profile.name)
      }));
      (v.statuses || []).forEach(s => out.push({ type: 'status', id: s.id, status: s.status, to: s.recipient_id, ts: (+s.timestamp || 0) * 1000 }));
    }));
    return out;
  }
  function ingestWebhook(S, payload, o) {
    const evs = parseWebhook(payload), res = { messages: 0, duplicates: 0, statuses: 0, created: 0, errors: [] };
    evs.forEach(ev => {
      try {
        if (ev.type === 'status') {
          let hit = false;
          S.conversations.forEach(c => c.messages.forEach(m => { if (m.waId === ev.id) { m.status = ev.status === 'read' ? 'read' : ev.status === 'delivered' ? 'delivered' : ev.status === 'failed' ? 'failed' : 'sent'; hit = true; } }));
          if (hit) res.statuses++; return;
        }
        if (S.seenWa[ev.id]) { res.duplicates++; return; }
        S.seenWa[ev.id] = 1;
        const digits = String(ev.from).replace(/\D/g, '').slice(-10);
        let p = S.patients.find(x => String(x.phone).replace(/\D/g, '').slice(-10) === digits);
        if (!p) {
          p = { id: uid(S, 'p'), code: 'ONC-NUEVO', name: ev.name || '+' + ev.from, phone: '+' + ev.from, email: '', city: '', cancer: 'por identificar', teamId: null, treatment: '', unidentified: true };
          S.patients.push(p); res.created++;
        }
        let c = S.conversations.filter(x => x.patientId === p.id).sort((a, b) => b.lastAt - a.lastAt)[0];
        if (!c) c = newConversation(S, p.id, ev.ts || Date.now());
        const r = receiveMessage(S, c.id, ev.text, { at: ev.ts || Date.now(), waId: ev.id });
        if (p.unidentified && r.ok) { const cc = getConv(S, r.convId); cc.messages.push({ id: uid(S, 'm'), type: 'ai', text: S.settings.protocols.unknown, at: Date.now(), author: 'ia' }); cc.aiState = 'necesita_info'; }
        r.ok ? res.messages++ : res.errors.push(r.error);
      } catch (err) { res.errors.push(String(err.message || err)); }
    });
    return res;
  }

  /* ---------- datos de demostración (ficticios) ---------- */
  function seed(t0) {
    t0 = t0 || Date.now();
    const S = { v: 1, seq: 1000, currentUserId: 'a1', teams: [], agents: [], patients: [], conversations: [], tags: [], notifications: [], activity: [], quickReplies: [], prefs: {}, seenWa: {}, settings: defaultSettings(), demo: true };
    const T = [['t_mama', 'Cáncer de mama', 'Atención a pacientes con cáncer de mama', '#D946A8'], ['t_prost', 'Cáncer de próstata', 'Atención a pacientes con cáncer de próstata', '#2563EB'],
      ['t_pulm', 'Cáncer pulmonar', 'Atención a pacientes con cáncer de pulmón', '#0D9488'], ['t_snc', 'Cáncer cerebral / SNC', 'Tumores del sistema nervioso central', '#7C3AED'],
      ['t_gastro', 'Cáncer gastrointestinal', 'Cáncer de colon, estómago e hígado', '#D97706']];
    T.forEach(x => S.teams.push({ id: x[0], name: x[1], desc: x[2], color: x[3], coverage: [] }));
    const A = [['a1', 'Guerald Fiorentini', 'enfermera', ['t_mama']], ['a2', 'Paula Romero', 'medico', ['t_mama']], ['a3', 'Diego Torres', 'enfermera', ['t_prost']],
      ['a4', 'Andrés Navarro', 'medico', ['t_prost']], ['a5', 'Elena Sánchez', 'enfermera', ['t_pulm']], ['a6', 'Javier López', 'medico', ['t_pulm']],
      ['a7', 'Marta Vélez', 'enfermera', ['t_snc']], ['a8', 'Sergio Cano', 'medico', ['t_snc']], ['a9', 'Laura Montoya', 'enfermera', ['t_gastro']], ['a10', 'Iván Duque', 'medico', ['t_gastro']],
      ['a11', 'Carolina Rey', 'supervisor', []], ['a12', 'Admin Oncontigo', 'admin', []]];
    A.forEach(x => S.agents.push({ id: x[0], name: x[1], role: x[2], teamIds: x[3], available: x[0] !== 'a7', email: norm(x[1]).replace(/\s+/g, '.') + '@auna.org', initials: x[1].split(' ').map(w => w[0]).slice(0, 2).join('') }));
    const PA = [
      ['Isabel Moreno', 'mama', 'Montería'], ['Alicia Peña', 'mama', 'Montería'], ['Marina Cordero', 'mama', 'Montería'], ['Gabriela Ponce', 'mama', 'Montería'],
      ['Hugo Villanueva', 'prost', 'Montería'], ['Mauricio Salgado', 'prost', 'Montería'], ['Ramiro Ocampo', 'prost', 'Montería'], ['Fernando Lozada', 'prost', 'Montería'],
      ['Renata Ibarra', 'pulm', 'Montería'], ['Camila Restrepo', 'pulm', 'Montería'], ['Óscar Beltrán', 'pulm', 'Montería'], ['Lucía Mejía', 'pulm', 'Montería'],
      ['Julián Arango', 'snc', 'Montería'], ['Valentina Cruz', 'snc', 'Montería'], ['Tomás Herrera', 'snc', 'Montería'], ['Sofía Quintero', 'snc', 'Montería'],
      ['Andrés Pardo', 'gastro', 'Montería'], ['Natalia Gómez', 'gastro', 'Montería'], ['Luis Carvajal', 'gastro', 'Montería'], ['Diana Ortiz', 'gastro', 'Montería']];
    const nurse = { mama: 'a1', prost: 'a3', pulm: 'a5', snc: 'a7', gastro: 'a9' }, doc = { mama: 'a2', prost: 'a4', pulm: 'a6', snc: 'a8', gastro: 'a10' };
    const dx = { mama: 'cáncer de mama', prost: 'cáncer de próstata', pulm: 'cáncer pulmonar', snc: 'cáncer cerebral / SNC', gastro: 'cáncer gastrointestinal' };
    const tx = { mama: 'Quimioterapia (ciclo 3 de 6)', prost: 'Terapia hormonal', pulm: 'Inmunoterapia', snc: 'Radioterapia', gastro: 'Quimioterapia (ciclo 2 de 8)' };
    const sites = ['Sede Montería – Piso 3, Consultorio 3', 'Sede Las Américas – Oncología, Piso 2', 'Sede Porto Azul – Torre B, Piso 1'];
    PA.forEach((x, i) => {
      const k = x[1], validated = i % 4 !== 3;
      S.patients.push({
        id: 'p' + (i + 1), code: 'ONC-' + String(1001 + i), name: x[0], phone: '+57 (604) ' + (322 + i * 7) + '-' + String(7900 + i * 13).slice(0, 4), email: norm(x[0]).replace(/\s+/g, '.') + '@correo.com', city: x[2] + ', Colombia',
        cancer: dx[k], teamId: 't_' + k, doctorId: doc[k], nurseId: nurse[k], treatment: tx[k], lastVisit: t0 - (6 + i) * DAY,
        nextVisit: validated ? t0 + (2 + (i % 9)) * DAY + 9 * HOUR : null, nextValidated: validated, site: sites[i % 3]
      });
    });
    const tg = (n, k, c) => S.tags.push({ id: 'tg_' + norm(n).replace(/[^a-z]+/g, '_'), name: n, kind: k, color: c });
    [['Cáncer de mama', 'clinica', '#D946A8'], ['Cáncer de próstata', 'clinica', '#2563EB'], ['Cáncer pulmonar', 'clinica', '#0D9488'], ['Cáncer cerebral / SNC', 'clinica', '#7C3AED'], ['Cáncer gastrointestinal', 'clinica', '#D97706'],
      ['Náuseas', 'clinica', '#16A34A'], ['Fiebre', 'clinica', '#DC2626'], ['Mareos', 'clinica', '#9333EA'], ['Dolor', 'clinica', '#EA580C'],
      ['Requiere seguimiento', 'operativa', '#0094A8'], ['Esperando respuesta', 'operativa', '#6B7280'], ['Cita pendiente', 'operativa', '#CA8A04'], ['Solicita enfermera', 'operativa', '#0E7490'], ['Solicita médico', 'operativa', '#1D4ED8'], ['Documentación pendiente', 'operativa', '#78716C']
    ].forEach(x => tg(x[0], x[1], x[2]));
    S.quickReplies.push(
      { id: 'q1', title: 'Saludo', text: 'Hola, soy parte del equipo de enfermería de Oncontigo. ¿En qué puedo ayudarte?' },
      { id: 'q2', title: 'Contactar al médico', text: 'No suspendas el tratamiento por tu cuenta. Contacta hoy a tu médico. Si empeoras, acude a urgencias.' },
      { id: 'q3', title: 'Confirmar cita', text: 'Te confirmo tu próxima cita. Por favor llega 30 minutos antes con tu documento y exámenes recientes.' },
      { id: 'q4', title: 'Cierre', text: 'Quedo atenta. Si tienes cualquier cambio o duda, escríbenos por aquí.' });
    S.notifications.push({ id: 'n_w', userId: 'a1', type: 'asignacion', text: 'Bienvenida: te asignaron conversaciones de tu equipo de cáncer de mama', convId: null, at: t0 - 2 * HOUR, read: false });

    const mk = (pi, mins) => { const p = S.patients[pi]; const c = newConversation(S, p.id, t0 - mins * MIN); return c; };
    const R = (c, text, ago) => receiveMessage(S, c.id, text, { at: t0 - ago * MIN });
    const G = (c, who, text, ago) => sendAgentMessage(S, c.id, who, text, { at: t0 - ago * MIN });

    // 1) Isabel Moreno: tal como en la captura (nausea, Escalar, atendida por Guerald)
    let c = mk(0, 160);
    R(c, 'Hola, desde que empecé el tratamiento tengo náuseas y mucho cansancio. ¿Es normal?', 160);
    assign(S, c.id, 'a1', 'a11', 'Seguimiento de tratamiento', { at: t0 - 158 * MIN });
    G(c, 'a1', 'Hola, Isabel. Algunos tratamientos pueden causar esos síntomas. ¿Desde cuándo los tienes y qué tan intensos son?', 155);
    R(c, 'Empezaron hace tres días. Las náuseas son leves, pero el cansancio no me deja hacer mis actividades.', 150);
    G(c, 'a1', 'No suspendas el tratamiento por tu cuenta. Contacta hoy a tu médico. Si empeoras, acude a urgencias.', 148);
    R(c, 'De acuerdo, pediré una cita. Gracias.', 145);
    c.priority = 'Escalar'; c.status = 'escalada'; c.escalations.push({ at: t0 - 156 * MIN, by: 'a1', from: 'Normal', to: 'Escalar', reason: 'Cansancio que limita actividades' });
    addTagByName(S, c, 'Náuseas'); addTagByName(S, c, 'Requiere seguimiento');
    // 2) consulta básica: cita
    c = mk(1, 186); R(c, 'Buenos días, ¿cuándo es mi próxima cita?', 186);
    // 3) náuseas atendidas por IA
    c = mk(2, 193); R(c, 'Hola, tengo náuseas desde la quimio, ¿es normal sentirme así?', 193);
    // 4) fiebre → crítico
    c = mk(3, 24); R(c, 'Buenas noches, tengo fiebre de 38.6 desde anoche y escalofríos', 24);
    // 5) solicitud humana (próstata) → asignación automática
    c = mk(4, 262); R(c, 'Quiero hablar con una enfermera', 262);
    // 6) dolor: IA pide información
    c = mk(5, 40); R(c, 'Me duele mucho la espalda baja desde ayer', 40);
    // 7) dolor con respuesta intensa → escalar
    c = mk(6, 95); R(c, 'Me duele el hueso de la cadera', 95); R(c, 'Como un 8 de 10', 90);
    // 8) sintomas y qué llevar
    c = mk(7, 130); R(c, '¿Qué debo llevar a mi consulta?', 130);
    // 9) pulmón: dificultad respiratoria
    c = mk(8, 659); R(c, 'Me falta el aire y me siento muy débil', 659);
    // 10) humano activo (pulmón)
    c = mk(9, 80); R(c, 'Quiero hablar con una enfermera', 80); G(c, 'a5', 'Hola Camila, soy Elena de enfermería. Cuéntame qué necesitas.', 70); R(c, 'Tengo una duda con la fecha de mi inmunoterapia', 62);
    // 11) mareos
    c = mk(10, 52); R(c, 'Tengo mareos desde esta mañana', 52);
    // 12) resuelta
    c = mk(11, 600); R(c, '¿Dónde debo acudir para mi control?', 600); R(c, 'Quiero hablar con una enfermera para confirmar el horario', 590); G(c, 'a5', 'Confirmado: te esperamos en la sede indicada. ¡Gracias, Lucía!', 570); resolve(S, c.id, 'a5', 'Horario confirmado con la paciente', { at: t0 - 560 * MIN });
    // 13) SNC (Marta no disponible → médico asignado)
    c = mk(12, 30); R(c, 'Necesito hablar con un médico sobre mis dolores de cabeza', 30);
    // 14) SNC alteración de conciencia familiar
    c = mk(13, 12); R(c, 'Mi esposa está muy confusa y no responde bien', 12);
    // 15) gastro: cita sin validar
    c = mk(15, 210); R(c, 'Hola, ¿cuándo es mi cita?', 210);
    // 16) gastro: sin información → derivar
    c = mk(19, 340); R(c, 'Quisiera saber si puedo viajar el mes próximo', 340);
    // 17) gastro: sangrado
    c = mk(16, 18); R(c, 'Tuve sangrado al ir al baño esta mañana', 18);
    // 18) cita normal respondida
    c = mk(17, 500); R(c, '¿Cuándo es mi próxima cita?', 500);
    // 19) resuelta y archivada
    c = mk(18, 1500); R(c, 'Quiero hablar con una enfermera sobre mi receta', 1500); G(c, 'a9', 'Hola Luis, ya revisé tu solicitud. Todo en orden.', 1490); resolve(S, c.id, 'a9', 'Consulta administrativa', { at: t0 - 1480 * MIN }); archive(S, c.id, 'a9', true);
    // 20) mama: documentos
    c = mk(0, 2000); R(c, 'Gracias por la información de la semana pasada', 2000); resolve(S, c.id, 'a1', 'Sin pendientes', { at: t0 - 1990 * MIN });
    // 21) otra mama: síntomas
    c = mk(1, 75); R(c, '¿Qué síntomas debo reportar?', 75);
    // 22) próstata humano solicitado médico
    c = mk(7, 20); R(c, 'Necesito un médico urgente para hablar de mis resultados', 20);

    S.notifications.forEach(n => { n.at = Math.min(n.at, t0); });
    S.conversations.forEach(x => { x.messages.sort((a, b) => a.at - b.at); if (x.status === 'resuelta' || x.status === 'archivada') x.unread = 0; });
    S.activity.sort((a, b) => b.at - a.at);
    return S;
  }

  return {
    RANK, STATUS, AI_STATES, ROLES, PERM, NOTIF_TYPES, MIN, HOUR, DAY, norm, first, fmtDate, defaultSettings, seed, uid,
    getConv, getAgent, getPatient, getTeam, can, isOpen, load, covers, teamMembers, slaInfo, waitingSince, checkSla,
    triage, receiveMessage, sendAgentMessage, addNote, setAI, assign, changeTeam, setPriority, escalate, resolve, reopen, archive,
    addTag, removeTag, markRead, createTag, updateTag, deleteTag, saveTeam, addMember, removeMember, saveAgent, setAvailability,
    savePatient, viewClinical, saveClinical, addQuickReply, teamStats, newConversation, routeConversation, pickAgent, parseWebhook, ingestWebhook, notify, log, responseTimes
  };
});
