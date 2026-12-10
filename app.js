/* Oncontigo · interfaz. Usa OC (engine.js) y persiste en localStorage (modo demostración). */
(function () {
  'use strict';
  const OC = window.OC, KEY = 'oncontigo.demo.v1';
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = n => `<svg class="i" aria-hidden="true"><use href="#${n}"/></svg>`;

  /* ---------- persistencia ---------- */
  function load() {
    try { const raw = localStorage.getItem(KEY); if (raw) { const s = JSON.parse(raw); if (s && s.v === 1) return s; } } catch (e) { }
    return OC.seed(Date.now());
  }
  let S = load();
  function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('No se pudo guardar: almacenamiento lleno', 'err'); } }
  window.addEventListener('storage', e => { if (e.key === KEY) { S = load(); pollNotifs(); render(); } }); // "tiempo real" entre pestañas en modo demo

  /* ---------- estado de UI ---------- */
  const ui = { view: 'inbox', box: 'todas', chip: 'abiertas', q: '', sort: 'prioridad', tag: '', sel: null, pane: 'list', nav: false, mode: 'reply', menu: null, chatTab: 'msgs', infoBox: { actions: true, macros: false }, drafts: {}, att: null, loading: true, team: null, notifTab: 'todas', actFilter: 'todas', scrollEnd: true, sandbox: null };
  const me = () => OC.getAgent(S, S.currentUserId);
  const can = p => OC.can(S, S.currentUserId, p);
  const seenN = new Set(S.notifications.map(n => n.id));

  /* ---------- utilidades de formato ---------- */
  const dur = ms => { ms = Math.max(0, ms); const m = Math.floor(ms / 60000); if (m < 60) return m + 'm'; const h = Math.floor(m / 60); if (h < 24) return h + 'h • ' + (m % 60) + 'm'; return Math.floor(h / 24) + 'd • ' + (h % 24) + 'h'; };
  const fmtT = ts => { const d = new Date(ts), t = new Date(); const hm = d.toLocaleTimeString('es-CO', { hour: '2-digit', minute: '2-digit' }); return d.toDateString() === t.toDateString() ? hm : d.toLocaleDateString('es-CO', { day: '2-digit', month: 'short' }) + ', ' + hm; };
  const prioChip = p => `<span class="ch ${{ 'Crítico': 'k', 'Escalar': 'e', 'Normal': 'n', 'Resuelto': 'z' }[p]}">${p}</span>`;
  const tagChip = (id, rm) => { const t = S.tags.find(x => x.id === id); return t ? `<span class="ch t" style="box-shadow:inset 3px 0 0 ${esc(t.color)}">${esc(t.name)}${rm ? `<button data-act="rmtag" data-tag="${t.id}" aria-label="Quitar etiqueta ${esc(t.name)}">×</button>` : ''}</span>` : ''; };
  const avatar = (name, cls) => `<span class="av ${cls || ''}" aria-hidden="true">${esc(name.split(' ').map(w => w[0]).slice(0, 2).join('').toUpperCase())}</span>`;
  const conv = () => S.conversations.find(c => c.id === ui.sel);
  const lastMsg = c => { const ms = c.messages.filter(m => ['patient', 'ai', 'agent'].includes(m.type)); return ms[ms.length - 1]; };

  /* ---------- filtros de bandeja ---------- */
  function inBox(c, k) {
    const m = S.currentUserId, open = OC.isOpen(c);
    if (k === 'bandeja') return c.agentId === m && open && (OC.waitingSince(c) !== null || c.unread > 0);
    if (k === 'mias') return c.agentId === m && open;
    if (k === 'sin') return !c.agentId && open;
    if (k === 'todas') return c.status !== 'archivada';
    if (k === 'menciones') return c.mentions.includes(m) && c.status !== 'archivada';
    if (k === 'participar') return c.participants.includes(m) && c.agentId !== m && open;
    if (k === 'desatendidas') { const s = OC.slaInfo(S, c); return open && s.waiting && s.breached; }
    if (k === 'escaladas') return c.status === 'escalada';
    if (k === 'espera') { const l = lastMsg(c); return open && l && l.type === 'agent'; }
    if (k === 'pendientes') return c.status === 'pendiente';
    if (k === 'resueltas') return c.status === 'resuelta';
    if (k === 'archivadas') return c.status === 'archivada';
    if (k.startsWith('team:')) return c.teamId === k.slice(5) && c.status !== 'archivada';
    return true;
  }
  const chipOk = (c, k) => ({ todas: () => true, mias: () => c.agentId === S.currentUserId, sin: () => !c.agentId && OC.isOpen(c), abiertas: () => OC.isOpen(c), pendientes: () => c.status === 'pendiente', escaladas: () => c.status === 'escalada', resueltas: () => c.status === 'resuelta' }[k]());
  function visibleConvs() {
    const q = OC.norm(ui.q.trim());
    let list = S.conversations.filter(c => inBox(c, ui.box) && chipOk(c, ui.chip));
    if (ui.tag) list = list.filter(c => c.tags.includes(ui.tag));
    if (q) list = list.filter(c => { const p = OC.getPatient(S, c.patientId); return OC.norm([p.name, p.phone, p.cancer, p.code, c.messages.map(m => m.text || '').join(' ')].join(' ')).includes(q); });
    const w = c => { const s = OC.waitingSince(c); return s === null ? Infinity : s; };
    const by = { prioridad: (a, b) => OC.RANK[a.priority] - OC.RANK[b.priority] || w(a) - w(b) || b.lastAt - a.lastAt, antiguedad: (a, b) => a.createdAt - b.createdAt, ultimo: (a, b) => b.lastAt - a.lastAt, espera: (a, b) => w(a) - w(b) }[ui.sort];
    return list.sort(by);
  }

  /* ---------- plantillas ---------- */
  function sidebar() {
    const cnt = k => S.conversations.filter(c => inBox(c, k)).length;
    const item = (k, label, icon, hot) => `<button class="ni ${ui.view === 'inbox' && ui.box === k ? 'on' : ''}" data-act="box" data-k="${k}">${ic(icon)}<span>${label}</span><span class="cnt ${hot && cnt(k) ? 'hot' : ''}">${cnt(k)}</span></button>`;
    const nav = (v, label, icon) => `<button class="ni ${ui.view === v ? 'on' : ''}" data-act="view" data-v="${v}">${ic(icon)}<span>${label}</span></button>`;
    const unread = S.notifications.filter(n => n.userId === S.currentUserId && !n.read).length;
    const m = me();
    return `<aside class="side ${ui.nav ? 'open' : ''}" aria-label="Navegación principal">
      <div class="brand">${logo(22)}<span>Oncontigo</span><span class="sp"></span>
        <button class="ib" data-act="view" data-v="notifications" aria-label="Notificaciones: ${unread} sin leer">${ic('bell')}${unread ? `<span class="bdg">${unread > 99 ? '99+' : unread}</span>` : ''}</button></div>
      <nav class="nav">
        <div class="nh">Bandejas</div>
        ${item('bandeja', 'Mi bandeja de entrada', 'inbox', true)}${item('mias', 'Mis conversaciones', 'chat')}${item('sin', 'Sin asignar', 'user', true)}${item('todas', 'Todas las conversaciones', 'chat')}
        ${item('menciones', 'Menciones', 'at')}${item('participar', 'Participar', 'users')}${item('desatendidas', 'Desatendidas', 'clock', true)}${item('escaladas', 'Escaladas', 'zap', true)}
        <div class="nh">Carpetas</div>
        ${item('espera', 'En espera', 'hourglass')}${item('pendientes', 'Pendientes', 'clock')}${item('resueltas', 'Resueltas', 'check')}${item('archivadas', 'Archivadas', 'folder')}
        <div class="nh">Equipos</div>
        ${S.teams.map(t => item('team:' + t.id, esc(t.name), 'users')).join('')}
        <div class="nh">Administración</div>
        ${nav('agents', 'Agentes y especialistas', 'user')}${nav('teams', 'Gestión de equipos', 'users')}${nav('tags', 'Etiquetas', 'tag')}${nav('quick', 'Respuestas rápidas', 'chat')}
        ${nav('automations', 'Automatizaciones', 'zap')}${nav('ai', 'Configuración de IA', 'robot')}${nav('channels', 'Canales de comunicación', 'bank')}${nav('activity', 'Historial de actividad', 'activity')}
        <div class="nh">Demostración</div>
        <button class="ni ${ui.view === 'sim' ? 'on' : ''}" data-act="view" data-v="sim">${ic('robot')}<span>Simulador IA</span>${simRunningN() ? `<span class="cnt hot">${simRunningN()}</span>` : ''}</button>
        <button class="ni" data-act="simulate">${ic('plus')}<span>Simular mensaje entrante</span></button>
      </nav>
      <div class="mewrap"><button class="me" data-act="menu" data-m="user" aria-haspopup="menu">${avatar(m.name, m.available ? 'on' : 'off')}<div style="line-height:1.3;font-weight:500;font-size:13px;min-width:0">${esc(m.name)}<small>${OC.ROLES[m.role]}</small></div></button>
        ${ui.menu === 'user' ? `<div class="menu" style="right:auto;left:6px;bottom:100%;top:auto;margin-bottom:6px;width:280px;max-height:70vh;overflow:auto" role="menu" onclick="event.stopPropagation()">
          <button data-act="avail">${ic('check')}${m.available ? 'Marcarme como no disponible' : 'Marcarme como disponible'}</button><hr>
          <div class="lbl" style="padding:0 12px">Ver como (demostración de roles)</div>
          ${S.agents.map(a => `<button data-act="as" data-id="${a.id}">${avatar(a.name, 'sm')}<span>${esc(a.name)}<small style="display:block;color:var(--mut)">${OC.ROLES[a.role]}</small></span></button>`).join('')}<hr>
          <button data-act="reset">${ic('trash')}Restablecer datos de demostración</button></div>` : ''}</div>
    </aside>`;
  }
  function logo(sz) { return `<svg width="${sz}" height="${sz}" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M0 9.5V0H9.5V4.75C9.5 6.00805 9.00093 7.21472 8.11229 8.10523C7.22366 8.99574 6.01804 9.49735 4.76 9.5H0ZM19.27 14.5C18.6449 14.4987 18.0257 14.6205 17.4477 14.8585C16.8697 15.0965 16.3442 15.446 15.9012 15.8871C15.4583 16.3282 15.1066 16.8522 14.8662 17.4292C14.6257 18.0062 14.5013 18.6249 14.5 19.25V24H24V14.5H19.27Z" fill="#C2DF0A"/><path d="M9.5 19.09V24H0V14.5H4.81C6.03906 14.4919 7.22153 14.9698 8.09995 15.8295C8.97836 16.6891 9.48156 17.8611 9.5 19.09ZM24 9.5H19.2C17.97 9.50808 16.7865 9.03056 15.9065 8.17116C15.0265 7.31175 14.521 6.13986 14.5 4.91V0H24V9.5Z" fill="#00B0CA"/></svg>`; }
  function topbar() {
    const unread = S.notifications.filter(n => n.userId === S.currentUserId && !n.read).length;
    return `<header class="topbar"><button class="ib" data-act="nav" aria-label="Abrir menú">${ic('menu')}</button>${logo(22)}<div class="ttl">${titleOf()}</div>
      <button class="ib" data-act="view" data-v="notifications" aria-label="Notificaciones">${ic('bell')}${unread ? `<span class="bdg">${unread}</span>` : ''}</button></header>`;
  }
  const BOXN = { bandeja: 'Mi bandeja de entrada', mias: 'Mis conversaciones', sin: 'Sin asignar', todas: 'Conversaciones', menciones: 'Menciones', participar: 'Participar', desatendidas: 'Desatendidas', escaladas: 'Escaladas', espera: 'En espera', pendientes: 'Pendientes', resueltas: 'Resueltas', archivadas: 'Archivadas' };
  const VIEWN = { agents: 'Agentes y especialistas', teams: 'Equipos', tags: 'Etiquetas', quick: 'Respuestas rápidas', automations: 'Automatizaciones', ai: 'Configuración de IA', channels: 'Canales', activity: 'Historial de actividad', notifications: 'Notificaciones', team: 'Equipo', sim: 'Simulador IA' };
  function titleOf() { if (ui.view !== 'inbox') return VIEWN[ui.view]; if (ui.box.startsWith('team:')) return esc(OC.getTeam(S, ui.box.slice(5)).name); return BOXN[ui.box] || 'Conversaciones'; }

  function listPane() {
    const list = visibleConvs();
    const chips = [['abiertas', 'Abiertas'], ['todas', 'Todas'], ['mias', 'Mías'], ['sin', 'Sin asignar'], ['pendientes', 'Pendientes'], ['escaladas', 'Escaladas'], ['resueltas', 'Resueltas']];
    const body = ui.loading ? [1, 2, 3, 4, 5].map(() => `<div class="it"><div class="sk" style="width:38px;height:38px;border-radius:50%"></div><div style="flex:1;display:grid;gap:8px"><div class="sk" style="height:10px;width:60%"></div><div class="sk" style="height:12px;width:40%"></div><div class="sk" style="height:10px;width:85%"></div></div></div>`).join('')
      : list.length ? list.map(listItem).join('') : `<div class="empty"><b>No hay conversaciones</b><span>${ui.q || ui.tag ? 'Prueba con otra búsqueda o quita los filtros.' : 'Cuando lleguen mensajes aparecerán aquí.'}</span>${ui.q || ui.tag || ui.chip !== 'todas' ? '<button class="btn o sm" data-act="clearf">Quitar filtros</button>' : ''}</div>`;
    return `<section class="pane p-list" aria-label="Lista de conversaciones">
      <div class="lh"><h2>${titleOf()}</h2><span class="pill">${list.length}</span></div>
      <div class="chips" role="tablist" aria-label="Filtros">${chips.map(c => `<button class="chip-b ${ui.chip === c[0] ? 'on' : ''}" data-act="chip" data-k="${c[0]}" role="tab" aria-selected="${ui.chip === c[0]}">${c[1]}</button>`).join('')}</div>
      <div class="tools"><input id="q" type="search" placeholder="Buscar paciente, teléfono o ID" title="Busca por nombre, teléfono, diagnóstico o identificador" value="${esc(ui.q)}" aria-label="Buscar conversaciones"></div>
      <div class="tools" style="padding-top:0"><select data-change="sort" style="flex:1" aria-label="Ordenar por"><option value="prioridad" ${ui.sort === 'prioridad' ? 'selected' : ''}>Orden: prioridad</option><option value="antiguedad" ${ui.sort === 'antiguedad' ? 'selected' : ''}>Orden: antigüedad</option><option value="ultimo" ${ui.sort === 'ultimo' ? 'selected' : ''}>Orden: último mensaje</option><option value="espera" ${ui.sort === 'espera' ? 'selected' : ''}>Orden: tiempo de espera</option></select>
        <select data-change="tagf" style="flex:1" aria-label="Filtrar por etiqueta"><option value="">Etiqueta: todas</option>${S.tags.map(t => `<option value="${t.id}" ${ui.tag === t.id ? 'selected' : ''}>${esc(t.name)}</option>`).join('')}</select></div>
      <div class="items" id="items">${body}</div></section>`;
  }
  function listItem(c) {
    const p = OC.getPatient(S, c.patientId), a = c.agentId && OC.getAgent(S, c.agentId), l = lastMsg(c), s = OC.slaInfo(S, c);
    const who = a ? esc(a.name) : c.queue ? 'En cola' : (['atendiendo', 'necesita_info'].includes(c.aiState) ? 'IA' : 'Sin asignar');
    const ai = ['atendiendo', 'necesita_info'].includes(c.aiState);
    return `<button class="it ${c.id === ui.sel ? 'on' : ''}" data-act="open" data-id="${c.id}" aria-label="Conversación con ${esc(p.name)}, prioridad ${c.priority}">
      ${avatar(p.name)}<div class="b"><div class="r"><span>${esc(c.site)}, ${esc(c.channel)}</span><span>${ai && !a ? ic('robot') + ' ' : ''}${who}</span></div>
      <div class="nm"><strong>${c.unread ? '<i class="unr"></i>' : ''}${esc(p.name)}</strong><span>${dur(Date.now() - c.lastAt)}</span></div>
      <div class="pv">${l ? (l.type === 'patient' ? '' : '→ ') + esc(l.text || '[adjunto]') : ''}</div>
      <div class="tg">${prioChip(c.priority)}${c.tags.slice(0, 2).map(t => tagChip(t)).join('')}${c.tags.length > 2 ? `<span class="ch t">+${c.tags.length - 2}</span>` : ''}${s.waiting && s.breached ? '<span class="ch k">SLA vencido</span>' : ''}</div></div></button>`;
  }

  function chatPane() {
    const c = conv();
    if (!c) return `<section class="pane p-chat"><div class="empty">${ic('chat')}<b>Selecciona una conversación</b><span>Elige un paciente de la lista para ver su historial.</span></div></section>`;
    const p = OC.getPatient(S, c.patientId), s = OC.slaInfo(S, c), open = OC.isOpen(c);
    const sla = s.waiting ? `<span class="sla ${s.breached ? 'late' : s.remaining < s.limit * .25 ? 'warn' : ''}" title="Tiempo restante del SLA (${c.priority})">${ic('hourglass')}${s.breached ? 'Vencido ' + dur(-s.remaining) : dur(s.remaining)}</span>` : '';
    const hum = ['humano_solicitado', 'humano_activo'].includes(c.aiState);
    const m = ui.menu === 'conv' ? `<div class="menu" role="menu" onclick="event.stopPropagation()">
      <button data-act="m-assign">${ic('user')}${c.agentId ? 'Reasignar' : 'Asignar agente'}</button><button data-act="m-team">${ic('users')}Cambiar equipo</button>
      <button data-act="m-escalate">${ic('zap')}Escalar conversación</button><button data-act="m-prio">${ic('clock')}Cambiar prioridad</button><button data-act="m-tags">${ic('tag')}Añadir o quitar etiquetas</button><hr>
      <button data-act="ai-toggle">${ic('robot')}${c.aiState === 'pausada' ? 'Reanudar IA' : 'Pausar IA'}</button>
      ${c.status === 'archivada' ? `<button data-act="unarchive">${ic('folder')}Desarchivar</button>` : c.status === 'resuelta' ? `<button data-act="archive">${ic('folder')}Archivar</button>` : ''}
      <button data-act="chattab" data-t="panel">${ic('activity')}Ver historial del paciente</button></div>` : '';
    return `<section class="pane p-chat" aria-label="Conversación con ${esc(p.name)}">
      <div class="hd" style="flex-wrap:nowrap"><button class="ib back mo" data-act="back" aria-label="Volver a la lista">${ic('back')}</button>${avatar(p.name)}
        <div class="tt" style="min-width:0"><b style="font-weight:500;font-size:14px">${esc(p.name)}</b><br><small style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">#${esc(c.id.slice(1))} • ${esc(c.site)}, Colombia WhatsApp</small></div>
        ${open ? `<button class="btn o" data-act="m-resolve">Resolver</button>` : `<button class="btn o" data-act="m-reopen">Reabrir</button>`}
        <div class="rel"><button class="ib" data-act="menu" data-m="conv" aria-label="Más acciones" aria-haspopup="menu">${ic('more')}</button>${m}</div></div>
      <div class="hd2">${sla}<span class="aist ${hum ? 'hum' : ''}">${OC.AI_STATES[c.aiState]}</span>${prioChip(c.priority)}<button class="ib infotoggle" data-act="info" aria-label="Información del paciente" style="margin-left:auto;width:34px;height:34px">${ic('info')}</button></div>
      <div class="ctabs"><button class="${ui.chatTab === 'msgs' ? 'on' : ''}" data-act="chattab" data-t="msgs">Mensajes</button><button class="${ui.chatTab === 'panel' ? 'on' : ''}" data-act="chattab" data-t="panel">Panel del cliente</button></div>
      ${ui.chatTab === 'msgs' ? `<div class="msgs" id="msgs" role="log" aria-live="polite">${c.messages.map(msg => msgHtml(msg)).join('') || '<div class="empty">Sin mensajes todavía.</div>'}</div>${composer(c)}` : clientPanel(c, p)}
    </section>`;
  }
  function msgHtml(m) {
    if (m.type === 'event') return `<div class="evt">${esc(m.text)} · ${fmtT(m.at)}</div>`;
    if (m.type === 'summary') { const d = m.data; return `<div class="sum"><h4>${ic('robot')} Resumen de la IA para el especialista</h4><dl><dt>Motivo</dt><dd>${esc(d.motivo)}</dd><dt>Síntomas</dt><dd>${esc(d.sintomas.join(', ') || 'No mencionados')}</dd><dt>Inicio</dt><dd>${esc(d.inicio)}</dd><dt>Urgencia</dt><dd>${esc(d.urgencia)}</dd><dt>Preguntas</dt><dd>${esc(d.preguntas.join(' / '))}</dd><dt>Respuestas IA</dt><dd>${esc(d.respuestas.join(' / '))}</dd><dt>Derivación</dt><dd>${esc(d.derivacion)}</dd></dl></div>`; }
    const att = m.attachment ? (m.attachment.dataUrl && /^data:image\//.test(m.attachment.dataUrl) ? `<img src="${m.attachment.dataUrl}" alt="${esc(m.attachment.name)}">` : `<div class="att">${ic('clip')}${esc(m.attachment.name)} · ${Math.round((m.attachment.size || 0) / 1024)} KB</div>`) : '';
    if (m.type === 'note') { const a = OC.getAgent(S, m.author); return `<div class="note"><b>Nota privada · solo el equipo · ${esc(a ? a.name : '')} · ${fmtT(m.at)}</b>${esc(m.text).replace(/(@[\wÁÉÍÓÚáéíóúñÑ]+(?: [A-ZÁÉÍÓÚ][\wáéíóúñ]+)?)/g, '<strong>$1</strong>')}</div>`; }
    if (m.type === 'patient') return `<div class="row"><div class="m">${esc(m.text)}${att}<time>${fmtT(m.at)}</time></div></div>`;
    if (m.type === 'ai') return `<div class="row"><div class="m ai"><div class="who">${ic('robot')} IA de Oncontigo</div>${esc(m.text)}<time>${fmtT(m.at)}</time></div></div>`;
    const a = OC.getAgent(S, m.author), tk = m.status === 'read' ? '<span class="tick read" title="Leído">✓✓</span>' : m.status === 'delivered' ? '<span class="tick" title="Entregado">✓✓</span>' : m.status === 'failed' ? '<span class="tick" style="color:var(--red)" title="No entregado">!</span>' : '<span class="tick" title="Enviado">✓</span>';
    return `<div class="row o"><div class="m"><div class="who2">${esc(a ? a.name : '')}</div>${esc(m.text)}${att}<time>${fmtT(m.at)} ${tk}</time></div>${avatar(a ? a.name : '?', 'sm')}</div>`;
  }
  function composer(c) {
    const m = me(), canR = can('respond'), note = ui.mode === 'note';
    if (!canR) return `<div class="cmp"><div class="lock">${ic('lock')}Tu rol (${OC.ROLES[m.role]}) puede ver conversaciones pero no responder a pacientes.</div></div>`;
    if (!OC.isOpen(c)) return `<div class="cmp"><div class="lock">${ic('check')}La conversación está ${OC.STATUS[c.status].toLowerCase()}. Reábrela para responder.</div></div>`;
    return `<div class="cmp ${note ? 'note-m' : ''}"><div id="qr" class="qr" hidden></div>
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px"><div class="md" role="tablist"><button class="${!note ? 'on' : ''}" data-act="mode" data-k="reply" role="tab">Responder</button><button class="${note ? 'on' : ''}" data-act="mode" data-k="note" role="tab">Nota privada</button></div>
      ${note ? `<select data-change="mention" aria-label="Mencionar a un agente" style="border:1px solid #CFD3DA;border-radius:8px;padding:5px;max-width:140px"><option value="">@ Mencionar</option>${S.agents.filter(a => a.id !== m.id).map(a => `<option value="${esc(a.name)}">${esc(a.name)}</option>`).join('')}</select>` : ''}</div>
      ${note ? '<div style="font-size:11px;color:#8A6500;margin-top:6px">Las notas privadas nunca se envían al paciente.</div>' : ''}
      <textarea id="cmp" placeholder="${note ? 'Escribe una nota interna. Usa @ para mencionar.' : "Shift + enter para nueva línea. Escribe '/' para elegir una respuesta predefinida."}" aria-label="${note ? 'Nota privada' : 'Mensaje al paciente'}"></textarea>
      ${ui.att ? `<div class="att">${ic('clip')}${esc(ui.att.name)}<button data-act="rmatt" aria-label="Quitar adjunto" style="margin-left:auto">×</button></div>` : ''}
      <div class="ft"><div class="l"><button class="ib" data-act="attach" aria-label="Adjuntar archivo o imagen">${ic('clip')}</button><button class="ib" data-act="qrbtn" aria-label="Respuestas predefinidas">${ic('chat')}</button><input type="file" id="file" hidden accept="image/*,.pdf,.doc,.docx"></div>
      <button class="btn" data-act="send">${note ? 'Guardar nota' : 'Enviar'} ${ic('send')}</button></div></div>`;
  }
  function clientPanel(c, p) {
    const others = S.conversations.filter(x => x.patientId === p.id).sort((a, b) => b.createdAt - a.createdAt);
    const ai = c.messages.filter(m => m.type === 'ai').length;
    return `<div class="pbody"><div class="cb"><h3>${esc(p.name)}</h3><div class="lbl">Resumen de la conversación</div>
      <dl class="kv"><dt>Síntomas</dt><dd>${esc(c.symptoms.join(', ') || 'Ninguno registrado')}</dd><dt>Intervenciones IA</dt><dd>${ai}</dd><dt>Prioridad</dt><dd>${prioChip(c.priority)}</dd><dt>Estado</dt><dd>${OC.STATUS[c.status]}</dd><dt>Creada</dt><dd>${fmtT(c.createdAt)}</dd></dl>
      <h4>Conversaciones del paciente</h4><div class="hist">${others.map(o => `<div><button data-act="open" data-id="${o.id}" style="color:var(--teal);text-align:left">#${o.id.slice(1)} · ${OC.STATUS[o.status]} · ${o.priority}</button><small>${fmtT(o.createdAt)} · ${o.messages.length} mensajes</small></div>`).join('')}</div>
      <h4>Historial de escalamiento</h4>${c.escalations.length ? `<div class="hist">${c.escalations.slice().reverse().map(e => `<div>${esc(e.from)} → ${esc(e.to)}<small>${fmtT(e.at)} · ${e.by === 'ia' ? 'IA' : esc((OC.getAgent(S, e.by) || { name: e.by }).name)}${e.reason ? ' · ' + esc(e.reason) : ''}</small></div>`).join('')}</div>` : '<div class="lbl">Sin escalamientos.</div>'}</div></div>`;
  }
  function infoPane() {
    const c = conv();
    if (!c) return `<aside class="pane p-info"></aside>`;
    const p = OC.getPatient(S, c.patientId), a = c.agentId && OC.getAgent(S, c.agentId), t = OC.getTeam(S, c.teamId);
    const hist = S.activity.filter(x => x.convId === c.id).slice(0, 8);
    return `<aside class="pane p-info" aria-label="Información del paciente"><div class="hd" style="padding:12px 14px;justify-content:space-between"><b style="font-weight:500">Contacto</b><button class="ib" data-act="closeinfo" aria-label="Cerrar">${ic('x')}</button></div>
      <div class="pbody"><div class="cb"><h3>${esc(p.name)}</h3><div class="lbl" style="margin:2px 0 8px">${esc(p.code)}${p.unidentified ? ' · sin identificar' : ''}</div>
        <h4 style="margin-top:0">Datos del paciente</h4>
        <div class="ln">${ic('mail')}${esc(p.email || 'Sin correo')}</div><div class="ln">${ic('tel')}${esc(p.phone)}</div><div class="ln">${ic('pin')}${esc(p.city || 'Sin ciudad')}</div>
        <div style="display:flex;gap:8px;margin-top:8px"><button class="btn o sm" data-act="m-contact">${ic('pen')} Editar</button><a class="btn o sm" href="tel:${esc(p.phone.replace(/[^\d+]/g, ''))}" aria-label="Llamar">${ic('tel')} Llamar</a></div></div>
      <div class="box"><h4>Información clínica ${ic('lock')}</h4><div class="bi">${can('viewClinical') ? `<div class="lock" style="margin-top:10px">${ic('lock')}Protegida. Cada consulta queda registrada en la auditoría.</div><button class="btn o sm" style="margin-top:10px" data-act="m-clinical">Ver información clínica</button>` : `<div class="lock" style="margin-top:10px">${ic('lock')}Tu rol no tiene acceso a información clínica.</div>`}</div></div>
      <div class="box"><button class="box" style="border:0;margin:0;width:100%" data-act="tgl" data-k="actions"><h4 style="padding:12px;margin:0">Acciones de conversación ${ic(ui.infoBox.actions ? 'up' : 'down2')}</h4></button>
        ${ui.infoBox.actions ? `<div class="bi"><label>Agente asignado</label><button class="sel" data-act="m-assign"><span>${a ? esc(a.name) : c.queue ? 'En cola · sin asignar' : 'Sin asignar'}</span>${ic('down2')}</button>
          <label>Equipo asignado</label><button class="sel" data-act="m-team"><span>${t ? esc(t.name) : 'Sin equipo'}</span>${ic('down2')}</button>
          <label>Prioridad</label><button class="sel" data-act="m-prio"><span>${prioChip(c.priority)}</span>${ic('down2')}</button>
          <label>Estado</label><div class="ch t" style="padding:6px 10px">${OC.STATUS[c.status]}</div>
          <h4 style="font-size:14px;margin:16px 0 8px">Etiquetas de conversación</h4><div class="tg" style="margin:0">${c.tags.map(id => tagChip(id, true)).join('')}<button class="btn o sm" data-act="m-tags">Añadir etiquetas</button></div></div>` : ''}</div>
      <div class="box"><h4>Historial de cambios</h4><div class="bi">${hist.length ? `<div class="hist" style="margin-top:10px">${hist.map(h => `<div>${esc(h.detail || h.action)}<small>${fmtT(h.at)} · ${h.by === 'ia' ? 'IA' : h.by === 'sistema' ? 'Sistema' : esc((OC.getAgent(S, h.by) || { name: h.by }).name)}</small></div>`).join('')}</div>` : '<div class="lbl">Sin cambios registrados.</div>'}</div></div>
      <div class="box"><button class="box" style="border:0;margin:0;width:100%" data-act="tgl" data-k="macros"><h4 style="padding:12px;margin:0">Macros ${ic(ui.infoBox.macros ? 'up' : 'down2')}</h4></button>
        ${ui.infoBox.macros ? `<div class="bi">${S.quickReplies.map(q => `<button class="sel" style="margin-top:8px" data-act="usemacro" data-id="${q.id}"><span>${esc(q.title)}</span></button>`).join('') || '<div class="lbl">Sin respuestas.</div>'}</div>` : ''}</div></div></aside>`;
  }

  /* ---------- páginas de administración ---------- */
  const pg = (h, sub, body, bar) => `<main class="page"><h1>${h}</h1><div class="sub">${sub || ''}</div>${bar ? `<div class="bar">${bar}</div>` : ''}${body}</main>`;
  const sw = (on, act, extra, label, dis) => `<button class="sw" role="switch" aria-checked="${!!on}" aria-label="${esc(label)}" data-act="${act}" ${extra || ''} ${dis ? 'disabled' : ''}></button>`;

  function pageTeams() {
    const ok = can('manageTeams');
    return pg('Gestión de equipos', 'Cada equipo representa una especialidad oncológica y recibe las conversaciones de sus pacientes.',
      `<div class="grid">${S.teams.map(t => { const st = OC.teamStats(S, t.id), mem = OC.teamMembers(S, t.id).filter(a => a.role !== 'supervisor');
        return `<button class="card click" data-act="team" data-id="${t.id}" style="border-top:3px solid ${t.color}"><h3>${esc(t.name)}</h3><div class="lbl" style="margin:0">${esc(t.desc)}</div>
        <div class="stat"><div><b>${st.assigned}</b><span>Asignadas</span></div><div><b>${st.queue}</b><span>En cola</span></div><div><b>${st.escalated}</b><span>Escaladas</span></div><div><b>${st.pending}</b><span>Pendientes</span></div><div><b>${st.avgResponseMin === null ? '—' : st.avgResponseMin + 'm'}</b><span>Resp. promedio</span></div><div><b>${st.available}/${mem.length}</b><span>Disponibles</span></div></div></button>`; }).join('')}</div>`,
      `<button class="btn" data-act="m-newteam" ${ok ? '' : 'disabled title="Solo supervisor o administrador"'}>${ic('plus')} Crear equipo</button>`);
  }
  function pageTeam() {
    const t = OC.getTeam(S, ui.team); if (!t) { ui.view = 'teams'; return pageTeams(); }
    const ok = can('manageTeams'), mem = OC.teamMembers(S, t.id), st = OC.teamStats(S, t.id);
    const q = S.conversations.filter(c => c.teamId === t.id && OC.isOpen(c) && !c.agentId);
    return pg(esc(t.name), esc(t.desc) + ` · ${st.assigned} asignadas · ${st.queue} en cola · ${st.escalated} escaladas`,
      `<h3 style="margin-bottom:8px;font-weight:500">Integrantes</h3><div class="tblw"><table class="tbl"><thead><tr><th>Nombre</th><th>Rol</th><th>Disponible</th><th>Carga</th><th></th></tr></thead><tbody>
      ${mem.map(a => `<tr><td>${esc(a.name)}</td><td>${OC.ROLES[a.role]}${a.role === 'supervisor' ? ' (cobertura)' : ''}</td><td>${sw(a.available, 'avail2', `data-id="${a.id}"`, 'Disponibilidad de ' + a.name, a.id !== S.currentUserId && !can('manageAgents'))}</td><td>${OC.load(S, a.id)}</td><td>${a.role !== 'supervisor' && ok ? `<button class="btn o sm" data-act="rmmember" data-t="${t.id}" data-id="${a.id}">Quitar</button>` : ''}</td></tr>`).join('')}</tbody></table></div>
      <h3 style="margin:18px 0 8px;font-weight:500">Cola sin asignar (${q.length})</h3>${q.length ? `<div class="tblw">${q.map(c => `<button class="nrow" data-act="open" data-id="${c.id}"><div class="ic">${ic('chat')}</div><div><b style="font-weight:500">${esc(OC.getPatient(S, c.patientId).name)}</b> ${prioChip(c.priority)}<div class="lbl" style="margin:2px 0 0">${dur(Date.now() - c.lastAt)} desde el último mensaje</div></div></button>`).join('')}</div>` : '<div class="lbl">No hay conversaciones en cola.</div>'}`,
      `<button class="btn o" data-act="view" data-v="teams">${ic('back')} Equipos</button><button class="btn" data-act="m-member" data-id="${t.id}" ${ok ? '' : 'disabled'}>${ic('plus')} Añadir integrante</button><button class="btn o" data-act="m-editteam" data-id="${t.id}" ${ok ? '' : 'disabled'}>${ic('pen')} Editar equipo</button>`);
  }
  function pageAgents() {
    const ok = can('manageAgents');
    return pg('Agentes y especialistas', 'Personal de salud y administración. La disponibilidad define quién recibe asignaciones automáticas.',
      `<div class="tblw"><table class="tbl"><thead><tr><th>Nombre</th><th>Rol</th><th>Equipos</th><th>Disponible</th><th>Abiertas</th></tr></thead><tbody>${S.agents.map(a => `<tr><td><div style="display:flex;gap:8px;align-items:center">${avatar(a.name, 'sm ' + (a.available ? 'on' : 'off'))}<div>${esc(a.name)}<div class="lbl" style="margin:0">${esc(a.email)}</div></div></div></td><td>${OC.ROLES[a.role]}</td><td>${a.role === 'supervisor' ? 'Todos (cobertura)' : esc(a.teamIds.map(id => OC.getTeam(S, id).name).join(', ') || '—')}</td><td>${sw(a.available, 'avail2', `data-id="${a.id}"`, 'Disponibilidad de ' + a.name, a.id !== S.currentUserId && !ok)}</td><td>${OC.load(S, a.id)}</td></tr>`).join('')}</tbody></table></div>`,
      `<button class="btn" data-act="m-newagent" ${ok ? '' : 'disabled title="Solo supervisor o administrador"'}>${ic('plus')} Añadir agente</button>`);
  }
  function pageTags() {
    const sec = (k, h) => `<h3 style="margin:16px 0 8px;font-weight:500">${h}</h3><div class="grid">${S.tags.filter(t => t.kind === k).map(t => `<div class="card" style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:10px 12px"><div><span class="ch t" style="box-shadow:inset 3px 0 0 ${esc(t.color)}">${esc(t.name)}</span><div class="lbl" style="margin:4px 0 0">${S.conversations.filter(c => c.tags.includes(t.id)).length} conversaciones</div></div><div><button class="ib" data-act="m-edittag" data-id="${t.id}" aria-label="Editar ${esc(t.name)}">${ic('pen')}</button><button class="ib" data-act="deltag" data-id="${t.id}" aria-label="Eliminar ${esc(t.name)}">${ic('trash')}</button></div></div>`).join('') || '<div class="lbl">Sin etiquetas.</div>'}</div>`;
    return pg('Etiquetas', 'Clasifican y filtran conversaciones. Una conversación puede tener varias.',
      sec('clinica', 'Etiquetas clínicas') + sec('operativa', 'Etiquetas operativas') + `<h3 style="margin:16px 0 8px;font-weight:500">Prioridades (sistema)</h3><div class="tg" style="margin:0">${['Crítico', 'Escalar', 'Normal', 'Resuelto'].map(prioChip).join('')}</div><div class="lbl">Las prioridades se cambian desde cada conversación y quedan en el historial de escalamiento.</div>`,
      `<button class="btn" data-act="m-newtag">${ic('plus')} Crear etiqueta</button>`);
  }
  function pageQuick() {
    return pg('Respuestas rápidas', "Se insertan en el chat escribiendo '/' o desde Macros.", `<div class="grid">${S.quickReplies.map(q => `<div class="card"><h3>${esc(q.title)}</h3><div class="lbl" style="margin:4px 0 10px">${esc(q.text)}</div><button class="btn o sm" data-act="delquick" data-id="${q.id}">${ic('trash')} Eliminar</button></div>`).join('') || '<div class="empty"><b>Aún no hay respuestas rápidas</b></div>'}</div>`, `<button class="btn" data-act="m-newquick">${ic('plus')} Nueva respuesta</button>`);
  }
  function pageAutomations() {
    const A = S.settings.automations, ok = can('configAI');
    const row = (k, h, d) => `<div class="setrow"><div><b style="font-weight:500">${h}</b><small>${d}</small></div>${sw(A[k], 'auto', `data-k="${k}"`, h, !ok)}</div>`;
    return pg('Automatizaciones', 'Reglas que aplica el sistema sin intervención humana. Cada ejecución queda en el historial.',
      `${ok ? '' : '<div class="warnb">Solo un supervisor o administrador puede modificar las reglas.</div>'}<div class="card">${row('autoAssign', 'Asignación automática', 'Asigna al especialista disponible del equipo del paciente con menos carga.')}${row('alarmEscalation', 'Escalamiento por señales de alarma', 'Eleva a Crítico y avisa al equipo y al supervisor. Nunca se reduce sin validación humana.')}${row('slaAlerts', 'Alertas de SLA y conversaciones sin atender', 'Notifica una vez cuando vence el tiempo de respuesta.')}
      <div class="setrow"><div><b style="font-weight:500">Mensaje nuevo en conversación resuelta</b><small>Define si se reabre o se crea una conversación nueva conservando el historial.</small></div><select data-change="reopen" ${ok ? '' : 'disabled'} class="in"><option value="reopen" ${A.reopenRule === 'reopen' ? 'selected' : ''}>Reabrir la conversación</option><option value="new" ${A.reopenRule === 'new' ? 'selected' : ''}>Crear una conversación nueva</option></select></div></div>
      <h3 style="margin:18px 0 8px;font-weight:500">Reglas de distribución (orden)</h3><div class="card"><ol style="padding-left:18px;line-height:1.9"><li>Se identifica al paciente y su especialidad registrada.</li><li>Solo se considera personal del equipo (o con regla de cobertura explícita).</li><li>Se filtra por disponibilidad y carga máxima (${S.settings.ai.maxLoad}).</li><li>Se elige la menor carga; en casos críticos se prefiere al médico.</li><li>Sin disponibilidad: cola visible del equipo y aviso al supervisor.</li></ol></div>`);
  }
  function pageAI() {
    const a = S.settings.ai, P = S.settings.protocols, ok = can('configAI');
    const names = { alarm: 'Señal de alarma (emergencia)', human: 'Derivación a persona', nausea: 'Náuseas', dizzy: 'Mareos', symptoms: 'Síntomas a reportar', bring: 'Qué llevar a la consulta', pain: 'Dolor: pedir detalle', followup: 'Seguimiento', noInfo: 'Sin información suficiente', noVisit: 'Cita no validada', unknown: 'Contacto sin identificar' };
    return pg('Configuración de IA', 'La IA solo responde con protocolos aprobados por el equipo médico. No diagnostica, no cambia tratamientos ni dosis.',
      `${S.settings.protocolsApproved ? '' : `<div class="warnb"><b>Protocolos de ejemplo.</b> Los textos de abajo son de demostración y no han sido validados clínicamente. Un médico debe revisarlos y aprobarlos antes de usar la IA con pacientes reales.</div>`}${ok ? '' : '<div class="warnb">Solo un supervisor o administrador puede modificar esta configuración.</div>'}
      <form id="aiform" class="card" novalidate>
        <div class="setrow"><div><b style="font-weight:500">IA activa</b><small>Si se apaga, todas las conversaciones pasan a atención humana.</small></div>${sw(a.enabled, 'aienable', '', 'IA activa', !ok)}</div>
        <div class="setrow"><div><b style="font-weight:500">Umbral de fiebre (°C)</b><small>Valor configurable por el equipo médico. Sin número, "fiebre" siempre alerta.</small></div><input class="in" name="fever" type="number" step="0.1" min="35" max="42" value="${a.feverThreshold}" style="width:90px" ${ok ? '' : 'disabled'}></div>
        <div class="setrow"><div style="flex:1"><b style="font-weight:500">Palabras de alarma adicionales</b><small>Separadas por coma.</small><input class="in" name="kw" style="width:100%;margin-top:6px" value="${esc(a.alarmKeywords.join(', '))}" ${ok ? '' : 'disabled'}></div></div>
        <div class="setrow"><div><b style="font-weight:500">SLA (minutos) por prioridad</b><small>Tiempo máximo de espera de una persona.</small></div><div style="display:flex;gap:6px">${['Crítico', 'Escalar', 'Normal'].map(k => `<label style="font-size:11px;color:var(--mut)">${k}<input class="in" name="sla_${k}" type="number" min="1" max="2880" value="${a.sla[k]}" style="width:80px;display:block" ${ok ? '' : 'disabled'}></label>`).join('')}</div></div>
        <div class="setrow"><div><b style="font-weight:500">Carga máxima por especialista</b></div><input class="in" name="maxLoad" type="number" min="1" max="100" value="${a.maxLoad}" style="width:90px" ${ok ? '' : 'disabled'}></div>
        <h3 style="margin:16px 0 4px;font-weight:500">Protocolos (texto que envía la IA)</h3><div class="lbl" style="margin:0 0 6px">Usa {{nombre}} y {{equipo}} como variables.</div>
        ${Object.keys(names).map(k => `<div class="f" style="margin-top:10px"><label class="lbl" for="p_${k}">${names[k]}</label><textarea class="in" id="p_${k}" name="p_${k}" rows="3" style="width:100%" ${ok ? '' : 'disabled'}>${esc(P[k])}</textarea></div>`).join('')}
        <label class="chk" style="margin-top:12px"><input type="checkbox" name="approved" ${S.settings.protocolsApproved ? 'checked' : ''} ${ok ? '' : 'disabled'}> Estos protocolos fueron revisados y aprobados por el equipo médico</label>
        <div id="aierr"></div><button class="btn" type="submit" style="margin-top:12px" ${ok ? '' : 'disabled'}>Guardar configuración</button></form>
      <h3 style="margin:20px 0 8px;font-weight:500">Probar la IA (no modifica datos)</h3>
      <div class="card"><div style="display:flex;gap:8px;flex-wrap:wrap"><select id="sbp" class="in">${S.patients.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select><input id="sbt" class="in" style="flex:1;min-width:180px" placeholder="Ej: Tengo fiebre de 38.6"><button class="btn" data-act="sandbox">Probar</button></div>
      ${ui.sandbox ? `<div style="margin-top:12px"><div class="tg" style="margin:0"><span class="ch t">Intención: ${esc(ui.sandbox.intent)}</span>${ui.sandbox.alarm.length ? `<span class="ch k">Alarma: ${esc(ui.sandbox.alarm.join(', '))}</span>` : ''}${ui.sandbox.humanRequested ? '<span class="ch e">Solicita atención humana</span>' : ''}${ui.sandbox.basic ? '<span class="ch n">Respuesta básica</span>' : ''}</div><div class="m ai" style="margin-top:8px;max-width:100%">${esc(ui.sandbox.reply)}</div></div>` : ''}</div>`);
  }
  function pageActivity() {
    const all = can('viewAudit'), types = ['todas', ...new Set(S.activity.map(a => a.action))];
    const rows = S.activity.filter(a => (all || a.by === S.currentUserId) && (ui.actFilter === 'todas' || a.action === ui.actFilter)).slice(0, 150);
    return pg('Historial de actividad', all ? 'Registro de auditoría de toda la plataforma.' : 'Mostrando solo tus acciones. El registro completo es para supervisores y administradores.',
      `<div class="tblw"><table class="tbl"><thead><tr><th>Fecha</th><th>Quién</th><th>Acción</th><th>Detalle</th><th></th></tr></thead><tbody>${rows.map(a => `<tr><td style="white-space:nowrap">${fmtT(a.at)}</td><td>${a.by === 'ia' ? 'IA' : a.by === 'sistema' ? 'Sistema' : esc((OC.getAgent(S, a.by) || { name: a.by }).name)}</td><td><span class="ch t">${esc(a.action)}</span></td><td>${esc(a.detail)}</td><td>${a.convId ? `<button class="btn o sm" data-act="open" data-id="${a.convId}">Abrir</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5"><div class="empty">Sin actividad.</div></td></tr>'}</tbody></table></div>`,
      `<select data-change="actf" class="in" aria-label="Filtrar por acción">${types.map(t => `<option ${ui.actFilter === t ? 'selected' : ''}>${t}</option>`).join('')}</select>`);
  }
  function pageNotifs() {
    const mine = S.notifications.filter(n => n.userId === S.currentUserId), list = ui.notifTab === 'sin' ? mine.filter(n => !n.read) : mine, pr = S.prefs[S.currentUserId] || {};
    return pg('Notificaciones', `${mine.filter(n => !n.read).length} sin leer`,
      `<div class="tabs2"><button class="chip-b ${ui.notifTab === 'todas' ? 'on' : ''}" data-act="ntab" data-k="todas">Todas</button><button class="chip-b ${ui.notifTab === 'sin' ? 'on' : ''}" data-act="ntab" data-k="sin">Sin leer</button></div>
      <div class="tblw">${list.slice(0, 80).map(n => `<button class="nrow ${n.read ? '' : 'unread'} ${n.type === 'critico' ? 'crit' : ''}" data-act="nopen" data-id="${n.id}"><div class="ic">${ic(n.type === 'critico' ? 'zap' : n.type === 'mencion' ? 'at' : n.type === 'sla' || n.type === 'desatendida' ? 'clock' : 'bell')}</div><div style="flex:1"><div>${esc(n.text)}</div><div class="lbl" style="margin:2px 0 0">${OC.NOTIF_TYPES[n.type]} · ${fmtT(n.at)}</div></div>${n.read ? '' : '<i class="unr"></i>'}</button>`).join('') || '<div class="empty"><b>Todo al día</b><span>No tienes notificaciones pendientes.</span></div>'}</div>
      <h3 style="margin:18px 0 8px;font-weight:500">Preferencias</h3><div class="card">${Object.keys(OC.NOTIF_TYPES).map(k => `<div class="setrow"><div>${OC.NOTIF_TYPES[k]}</div>${sw(pr[k] !== false, 'npref', `data-k="${k}"`, OC.NOTIF_TYPES[k])}</div>`).join('')}</div>`,
      `<button class="btn" data-act="nreadall">${ic('check')} Marcar todas como leídas</button>`);
  }
  function pageChannels() {
    const w = S.settings.whatsapp;
    return pg('Canales de comunicación', 'Integración con WhatsApp Business Platform (Cloud API).',
      `<div class="card"><div style="display:flex;justify-content:space-between;gap:8px;align-items:center"><h3>WhatsApp Business</h3><span class="ch ${w.connected ? 'n' : 'e'}">${w.connected ? 'Conectado' : 'Modo demostración'}</span></div>
        <div class="warnb" style="margin-top:10px">${esc(w.note)} Esta versión <b>no envía ni recibe mensajes reales</b>: guarda todo en este navegador. La lógica de webhooks, deduplicación y estados de entrega ya está implementada y probada; falta conectarla a un backend seguro.</div>
        <dl class="kv"><dt>Webhook</dt><dd><code>${esc(w.webhookPath)}</code></dd><dt>Phone number ID</dt><dd>No configurado</dd><dt>Token de acceso</dt><dd>Se configura solo en el backend (nunca en el navegador)</dd></dl>
        <h4>Para pasar a producción</h4><ol style="padding-left:18px;line-height:1.8"><li>Crear la app en Meta y obtener Phone Number ID y token permanente.</li><li>Desplegar la función webhook (ver <code>supabase/schema.sql</code> y README) y registrar la URL en Meta.</li><li>Guardar los secretos en el backend y activar RLS.</li></ol></div>
      <h3 style="margin:18px 0 8px;font-weight:500">Probar el adaptador de webhook</h3><div class="card"><div class="lbl" style="margin:0 0 8px">Envía un payload con formato de WhatsApp Cloud API. Se envía dos veces para comprobar que no se duplica.</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><select id="whp" class="in">${S.patients.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('')}</select><input id="wht" class="in" style="flex:1;min-width:180px" value="¿Qué debo llevar a mi consulta?"><button class="btn" data-act="webhook">Simular webhook</button></div>${ui.whRes ? `<div class="lbl">${esc(ui.whRes)}</div>` : ''}</div>`);
  }

  /* ---------- render ---------- */
  function render() {
    const ta = $('#cmp'), hadFocus = ta && document.activeElement === ta, selA = ta ? ta.selectionStart : 0, qv = $('#q'), qFocus = qv && document.activeElement === qv;
    if (ta && ui.sel) ui.drafts[ui.sel + ui.mode] = ta.value;
    let main;
    if (ui.view === 'inbox') main = `<div class="main" data-pane="${ui.pane}">${listPane()}${chatPane()}${infoPane()}</div>`;
    else if (ui.view === 'sim') main = simMain();
    else main = `<div class="main">${{ teams: pageTeams, team: pageTeam, agents: pageAgents, tags: pageTags, quick: pageQuick, automations: pageAutomations, ai: pageAI, activity: pageActivity, notifications: pageNotifs, channels: pageChannels }[ui.view]()}</div>`;
    const keepSel = ['.sl-scroll', '.sa-scroll'], keepTop = keepSel.map(q => { const e = document.querySelector(q); return e ? e.scrollTop : 0; });
    const sm0 = $('#smsgs'), stick0 = sm0 ? sm0.scrollHeight - sm0.scrollTop - sm0.clientHeight < 90 : true, top0 = sm0 ? sm0.scrollTop : 0;
    $('#app').innerHTML = `${topbar()}<div class="shell">${sidebar()}${ui.nav ? '<div class="scrim" data-act="nav"></div>' : ''}${main}</div>`;
    const t2 = $('#cmp'); if (t2 && ui.sel) { t2.value = ui.drafts[ui.sel + ui.mode] || ''; if (hadFocus) { t2.focus(); t2.setSelectionRange(selA, selA); } }
    if (qFocus) { const q2 = $('#q'); q2.focus(); q2.setSelectionRange(q2.value.length, q2.value.length); }
    keepSel.forEach((q, i) => { const e = document.querySelector(q); if (e) e.scrollTop = keepTop[i]; });
    const sm1 = $('#smsgs'); if (sm1) { if (ui.sim.force || stick0) { sm1.scrollTop = sm1.scrollHeight; ui.sim.force = false; } else sm1.scrollTop = top0; }
    const ms = $('#msgs'); if (ms && ui.scrollEnd) { ms.scrollTop = ms.scrollHeight; ui.scrollEnd = false; }
    document.title = (S.notifications.filter(n => n.userId === S.currentUserId && !n.read).length ? '(' + S.notifications.filter(n => n.userId === S.currentUserId && !n.read).length + ') ' : '') + 'Aunados';
  }
  function commit(msg, type) { save(); pollNotifs(); render(); if (msg) toast(msg, type || 'ok'); }

  /* ---------- toasts / notificaciones en vivo ---------- */
  function toast(msg, type, action) {
    const el = document.createElement('div'); el.className = 'toast ' + (type || ''); el.setAttribute('role', type === 'err' ? 'alert' : 'status');
    el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button>${esc(action.label)}</button>` : ''}`;
    if (action) el.querySelector('button').onclick = () => { action.fn(); el.remove(); };
    $('#toast').appendChild(el); setTimeout(() => el.remove(), action ? 7000 : 3800);
  }
  function pollNotifs() {
    S.notifications.filter(n => !seenN.has(n.id)).slice(0, 3).reverse().forEach(n => {
      seenN.add(n.id);
      if (n.userId === S.currentUserId) toast(n.text, n.type === 'critico' ? 'err' : '', n.convId ? { label: 'Abrir', fn: () => openConv(n.convId) } : null);
    });
    S.notifications.forEach(n => seenN.add(n.id));
  }

  /* ---------- modales ---------- */
  function openModal(cfg) {
    const root = $('#modal-root'); let busy = false;
    const f = (cfg.fields || []).map(x => {
      const id = 'f_' + x.name, v = x.value == null ? '' : x.value;
      let inp;
      if (x.type === 'select') inp = `<select class="in" id="${id}" name="${x.name}">${x.options.map(o => `<option value="${esc(o.v)}" ${String(o.v) === String(v) ? 'selected' : ''}>${esc(o.l)}</option>`).join('')}</select>`;
      else if (x.type === 'textarea') inp = `<textarea id="${id}" name="${x.name}" placeholder="${esc(x.placeholder || '')}">${esc(v)}</textarea>`;
      else if (x.type === 'checks') inp = x.options.map(o => `<label class="chk"><input type="checkbox" name="${x.name}" value="${esc(o.v)}" ${o.on ? 'checked' : ''}> ${esc(o.l)}</label>`).join('');
      else if (x.type === 'check') inp = `<label class="chk"><input type="checkbox" name="${x.name}" ${v ? 'checked' : ''}> ${esc(x.label2 || '')}</label>`;
      else inp = `<input class="in" id="${id}" name="${x.name}" type="${x.type || 'text'}" value="${esc(v)}" placeholder="${esc(x.placeholder || '')}" ${x.max ? `maxlength="${x.max}"` : ''}>`;
      return `<div class="f"><label for="${id}">${esc(x.label)}${x.required ? ' *' : ''}</label>${inp}<div class="fe" data-fe="${x.name}" role="alert"></div></div>`;
    }).join('');
    root.innerHTML = `<div class="ov" data-ov><form class="dlg" role="dialog" aria-modal="true" aria-labelledby="mt" novalidate><h2 id="mt">${esc(cfg.title)}</h2>${cfg.desc ? `<div class="d">${cfg.desc}</div>` : ''}${cfg.body || ''}${f}<div id="merr"></div>
      <div class="acts"><button type="button" class="btn g" data-close>${cfg.submit ? 'Cancelar' : 'Cerrar'}</button>${cfg.submit ? `<button type="submit" class="btn ${cfg.danger ? 'd' : ''}" id="msub">${esc(cfg.submit)}</button>` : ''}</div></form></div>`;
    const form = root.querySelector('form'), close = () => { root.innerHTML = ''; document.removeEventListener('keydown', onKey); };
    const onKey = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    root.querySelector('[data-close]').onclick = close;
    root.querySelector('[data-ov]').addEventListener('mousedown', e => { if (e.target.dataset.ov !== undefined) close(); });
    const first = form.querySelector('input,select,textarea'); if (first) first.focus();
    form.onsubmit = e => {
      e.preventDefault(); if (busy || !cfg.submit) return;
      const vals = {}, errs = {};
      (cfg.fields || []).forEach(x => {
        if (x.type === 'checks') vals[x.name] = [...form.querySelectorAll(`[name="${x.name}"]:checked`)].map(i => i.value);
        else if (x.type === 'check') vals[x.name] = form.querySelector(`[name="${x.name}"]`).checked;
        else vals[x.name] = form.querySelector(`[name="${x.name}"]`).value.trim();
        if (x.required && !vals[x.name]) errs[x.name] = 'Este campo es obligatorio';
      });
      form.querySelectorAll('[data-fe]').forEach(el => { el.textContent = errs[el.dataset.fe] || ''; });
      form.querySelectorAll('.in').forEach(el => el.classList.toggle('bad', !!errs[el.name]));
      if (Object.keys(errs).length) return;
      busy = true; const b = $('#msub'), lbl = b.textContent; b.disabled = true; b.innerHTML = '<span class="spin"></span> Procesando…'; $('#merr').innerHTML = '';
      setTimeout(() => {
        let r; try { r = cfg.onSubmit(vals); } catch (err) { r = { ok: false, error: 'Ocurrió un error inesperado. Intenta de nuevo.' }; console.error(err); }
        busy = false;
        if (r && r.ok === false) { b.disabled = false; b.textContent = lbl; $('#merr').innerHTML = `<div class="err" role="alert">${esc(r.error)}</div>`; return; }
        close(); commit(cfg.success || 'Cambios guardados');
      }, 350);
    };
  }
  const agentOpts = c => { const list = S.agents.filter(a => OC.covers(S, a, c.teamId) && ['enfermera', 'medico'].includes(a.role) && (can('assign') || a.id === S.currentUserId)); return list.map(a => ({ v: a.id, l: `${a.name} · ${OC.ROLES[a.role]} · ${a.available ? 'disponible' : 'no disponible'} · ${OC.load(S, a.id)} abiertas` })); };

  const M = {
    assign() { const c = conv(), o = agentOpts(c); if (!o.length) return toast('No hay especialistas que puedas asignar en este equipo', 'err');
      openModal({ title: c.agentId ? 'Reasignar conversación' : 'Asignar agente', desc: can('assign') ? 'Solo aparecen integrantes del equipo ' + esc(OC.getTeam(S, c.teamId).name) + '.' : 'Puedes asignarte la conversación a ti.', fields: [{ name: 'a', label: 'Agente', type: 'select', options: o, value: c.agentId || S.currentUserId, required: true }, { name: 'r', label: 'Motivo (opcional)', type: 'text', max: 120 }], submit: 'Asignar', success: 'Conversación asignada', onSubmit: v => OC.assign(S, c.id, v.a, S.currentUserId, v.r) }); },
    team() { const c = conv(); openModal({ title: 'Cambiar equipo', desc: 'Solo un supervisor puede cambiar el equipo. Hacerlo fuera de la especialidad del paciente requiere una regla de cobertura.', fields: [{ name: 't', label: 'Equipo', type: 'select', options: S.teams.map(t => ({ v: t.id, l: t.name })), value: c.teamId, required: true }, { name: 'r', label: 'Motivo del cambio', type: 'textarea', required: true }], submit: 'Cambiar equipo', success: 'Equipo actualizado', onSubmit: v => OC.changeTeam(S, c.id, v.t, S.currentUserId, v.r) }); },
    escalate() { const c = conv(); openModal({ title: 'Escalar conversación', desc: 'Se avisará al supervisor y al equipo. Queda registrado quién escaló y por qué.', fields: [{ name: 'l', label: 'Nivel', type: 'select', options: [{ v: 'Escalar', l: 'Escalar: intervención prioritaria' }, { v: 'Crítico', l: 'Crítico: atención inmediata' }], required: true }, { name: 'r', label: 'Motivo del escalamiento', type: 'textarea', required: true }], submit: 'Escalar', danger: true, success: 'Conversación escalada', onSubmit: v => OC.escalate(S, c.id, S.currentUserId, v.l, v.r) }); },
    prio() { const c = conv(); openModal({ title: 'Cambiar prioridad', desc: `Prioridad actual: <b>${c.priority}</b>. Para reducirla se exige un motivo y, si es crítica, un médico o supervisor.`, fields: [{ name: 'p', label: 'Nueva prioridad', type: 'select', options: ['Crítico', 'Escalar', 'Normal'].filter(x => x !== c.priority).map(x => ({ v: x, l: x })), required: true }, { name: 'r', label: 'Motivo', type: 'textarea', placeholder: 'Obligatorio si reduces la prioridad' }], submit: 'Guardar prioridad', success: 'Prioridad actualizada', onSubmit: v => OC.setPriority(S, c.id, v.p, S.currentUserId, v.r) }); },
    resolve() { const c = conv(); openModal({ title: 'Resolver conversación', desc: 'Saldrá de las bandejas abiertas. Si el paciente escribe de nuevo, se aplicará la regla configurada.', fields: [{ name: 'n', label: 'Nota de resolución (opcional)', type: 'textarea' }], submit: 'Resolver', success: 'Conversación resuelta', onSubmit: v => OC.resolve(S, c.id, S.currentUserId, v.n) }); },
    reopen() { const c = conv(); openModal({ title: 'Reabrir conversación', fields: [{ name: 'r', label: 'Motivo (opcional)', type: 'text' }], submit: 'Reabrir', success: 'Conversación reabierta', onSubmit: v => OC.reopen(S, c.id, S.currentUserId, v.r) }); },
    tags() { const c = conv(); openModal({ title: 'Etiquetas de la conversación', fields: [{ name: 't', label: 'Etiquetas', type: 'checks', options: S.tags.map(t => ({ v: t.id, l: t.name, on: c.tags.includes(t.id) })) }, { name: 'n', label: 'Crear etiqueta nueva (opcional)', type: 'text', max: 30 }], submit: 'Guardar', success: 'Etiquetas actualizadas', onSubmit: v => {
      if (v.n) { const r = OC.createTag(S, v.n, 'operativa', '#0094A8', S.currentUserId); if (!r.ok) return r; v.t.push(r.tag.id); }
      c.tags.filter(id => !v.t.includes(id)).forEach(id => OC.removeTag(S, c.id, id, S.currentUserId)); v.t.filter(id => !c.tags.includes(id)).forEach(id => OC.addTag(S, c.id, id, S.currentUserId)); return { ok: true }; } }); },
    contact() { const c = conv(), p = OC.getPatient(S, c.patientId); openModal({ title: 'Editar datos de contacto', fields: [{ name: 'phone', label: 'Teléfono', value: p.phone, required: true }, { name: 'email', label: 'Correo', type: 'email', value: p.email }, { name: 'city', label: 'Ciudad', value: p.city }], submit: 'Guardar', success: 'Datos actualizados', onSubmit: v => OC.savePatient(S, p.id, v, S.currentUserId) }); },
    clinical() { const c = conv(), p = OC.getPatient(S, c.patientId), r = OC.viewClinical(S, p.id, S.currentUserId); if (!r.ok) return toast(r.error, 'err'); save();
      const ed = can('editClinical'), dt = p.nextVisit ? new Date(p.nextVisit - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
      openModal({ title: 'Información clínica · ' + esc(p.name), desc: 'Acceso registrado en la auditoría.', body: `<dl class="kv" style="margin:8px 0"><dt>Tipo de cáncer</dt><dd>${esc(p.cancer)}</dd><dt>Especialidad</dt><dd>${esc(OC.getTeam(S, p.teamId) ? OC.getTeam(S, p.teamId).name : '—')}</dd><dt>Médico tratante</dt><dd>${esc((OC.getAgent(S, p.doctorId) || { name: '—' }).name)}</dd><dt>Enfermera</dt><dd>${esc((OC.getAgent(S, p.nurseId) || { name: '—' }).name)}</dd><dt>Última atención</dt><dd>${p.lastVisit ? fmtT(p.lastVisit) : '—'}</dd>${ed ? '' : `<dt>Tratamiento</dt><dd>${esc(p.treatment)}</dd><dt>Próxima cita</dt><dd>${p.nextVisit && p.nextValidated ? fmtT(p.nextVisit) : 'Sin cita validada'}</dd>`}</dl>`,
        fields: ed ? [{ name: 'treatment', label: 'Tratamiento registrado', value: p.treatment, required: true }, { name: 'nextVisit', label: 'Próxima cita', type: 'datetime-local', value: dt }, { name: 'validated', label: '', type: 'check', label2: 'Cita validada (la IA solo informa citas validadas)', value: p.nextValidated }] : [], submit: ed ? 'Guardar' : null, success: 'Información clínica actualizada', onSubmit: v => OC.saveClinical(S, p.id, { treatment: v.treatment, nextVisit: v.nextVisit, nextValidated: v.validated }, S.currentUserId) }); },
    newteam() { openModal({ title: 'Crear equipo', fields: [{ name: 'name', label: 'Nombre', required: true, max: 40 }, { name: 'desc', label: 'Descripción', type: 'textarea' }], submit: 'Crear equipo', success: 'Equipo creado', onSubmit: v => OC.saveTeam(S, v, S.currentUserId) }); },
    editteam(id) { const t = OC.getTeam(S, id); openModal({ title: 'Editar equipo', fields: [{ name: 'name', label: 'Nombre', value: t.name, required: true, max: 40 }, { name: 'desc', label: 'Descripción', type: 'textarea', value: t.desc }], submit: 'Guardar', success: 'Equipo actualizado', onSubmit: v => OC.saveTeam(S, Object.assign({ id }, v), S.currentUserId) }); },
    member(id) { const o = S.agents.filter(a => ['enfermera', 'medico'].includes(a.role) && !a.teamIds.includes(id)).map(a => ({ v: a.id, l: `${a.name} · ${OC.ROLES[a.role]}` })); if (!o.length) return toast('Todo el personal clínico ya pertenece a este equipo', 'err');
      openModal({ title: 'Añadir integrante', fields: [{ name: 'a', label: 'Persona', type: 'select', options: o, required: true }], submit: 'Añadir', success: 'Integrante añadido', onSubmit: v => OC.addMember(S, id, v.a, S.currentUserId) }); },
    newagent() { openModal({ title: 'Añadir agente', fields: [{ name: 'name', label: 'Nombre completo', required: true }, { name: 'email', label: 'Correo', type: 'email', required: true }, { name: 'role', label: 'Rol', type: 'select', options: Object.keys(OC.ROLES).map(k => ({ v: k, l: OC.ROLES[k] })), required: true }, { name: 'teamId', label: 'Equipo (opcional)', type: 'select', options: [{ v: '', l: 'Sin equipo' }].concat(S.teams.map(t => ({ v: t.id, l: t.name }))) }], submit: 'Añadir', success: 'Agente creado', onSubmit: v => OC.saveAgent(S, v, S.currentUserId) }); },
    newtag() { openModal({ title: 'Crear etiqueta', fields: [{ name: 'name', label: 'Nombre', required: true, max: 30 }, { name: 'kind', label: 'Tipo', type: 'select', options: [{ v: 'operativa', l: 'Operativa' }, { v: 'clinica', l: 'Clínica' }] }, { name: 'color', label: 'Color', type: 'color', value: '#0094A8' }], submit: 'Crear', success: 'Etiqueta creada', onSubmit: v => OC.createTag(S, v.name, v.kind, v.color, S.currentUserId) }); },
    edittag(id) { const t = S.tags.find(x => x.id === id); openModal({ title: 'Editar etiqueta', fields: [{ name: 'name', label: 'Nombre', value: t.name, required: true, max: 30 }, { name: 'kind', label: 'Tipo', type: 'select', value: t.kind, options: [{ v: 'operativa', l: 'Operativa' }, { v: 'clinica', l: 'Clínica' }] }, { name: 'color', label: 'Color', type: 'color', value: t.color }], submit: 'Guardar', success: 'Etiqueta actualizada', onSubmit: v => OC.updateTag(S, id, v, S.currentUserId) }); },
    newquick() { openModal({ title: 'Nueva respuesta rápida', fields: [{ name: 't', label: 'Título', required: true, max: 40 }, { name: 'x', label: 'Texto', type: 'textarea', required: true }], submit: 'Guardar', success: 'Respuesta creada', onSubmit: v => OC.addQuickReply(S, v.t, v.x, S.currentUserId) }); },
    confirm(title, desc, fn, label) { openModal({ title, desc, submit: label || 'Eliminar', danger: true, success: 'Acción realizada', onSubmit: () => fn() }); },
    simulate() {
      const presets = [['Cita', '¿Cuándo es mi próxima cita?'], ['Náuseas', 'Tengo náuseas desde ayer'], ['Fiebre', 'Tengo fiebre de 38.6 y escalofríos'], ['Hablar con enfermera', 'Quiero hablar con una enfermera'], ['Falta de aire', 'Me falta el aire'], ['Qué llevar', '¿Qué debo llevar a mi consulta?']];
      openModal({ title: 'Simular mensaje entrante', desc: 'Modo demostración: el mensaje entra como si el paciente lo hubiera enviado por WhatsApp.', body: `<div class="tg" style="margin:8px 0">${presets.map(p => `<button type="button" class="chip-b" data-preset="${esc(p[1])}" style="min-height:32px">${p[0]}</button>`).join('')}</div>`,
        fields: [{ name: 'p', label: 'Paciente', type: 'select', options: S.patients.map(p => ({ v: p.id, l: p.name + ' · ' + p.cancer })), required: true }, { name: 'm', label: 'Mensaje', type: 'textarea', required: true }], submit: 'Enviar como paciente', success: 'Mensaje recibido', onSubmit: v => {
          let c = S.conversations.filter(x => x.patientId === v.p).sort((a, b) => b.lastAt - a.lastAt)[0] || OC.newConversation(S, v.p, Date.now());
          const r = OC.receiveMessage(S, c.id, v.m); if (!r.ok) return r; const cc = OC.getConv(S, r.convId); ui.sel = cc.id; ui.view = 'inbox'; ui.chip = 'todas'; ui.box = 'todas'; ui.scrollEnd = true; return { ok: true }; } });
      document.querySelectorAll('[data-preset]').forEach(b => b.onclick = () => { $('#f_m').value = b.dataset.preset; $('#f_m').focus(); });
    }
  };

  /* ---------- acciones ---------- */
  function openConv(id) { ui.view = 'inbox'; ui.sel = id; ui.pane = 'chat'; ui.chatTab = 'msgs'; ui.nav = false; ui.scrollEnd = true; const c = OC.getConv(S, id); if (c && ui.box !== 'todas' && !visibleConvs().includes(c)) { ui.box = 'todas'; ui.chip = 'todas'; } OC.markRead(S, id); save(); render(); }
  function send() {
    const ta = $('#cmp'), c = conv(); if (!ta || !c) return;
    const text = ta.value, att = ui.att;
    const r = ui.mode === 'note' ? OC.addNote(S, c.id, S.currentUserId, text) : OC.sendAgentMessage(S, c.id, S.currentUserId, text, { attachment: att });
    if (!r.ok) return toast(r.error, 'err');
    ui.drafts[c.id + ui.mode] = ''; ta.value = ''; ui.att = null; ui.scrollEnd = true;
    if (ui.mode === 'reply') { const m = c.messages.filter(x => x.type === 'agent').slice(-1)[0]; // simulación de estados de entrega (solo demostración)
      setTimeout(() => { m.status = 'delivered'; save(); if (ui.sel === c.id) { render(); } }, 1200); setTimeout(() => { m.status = 'read'; save(); if (ui.sel === c.id) render(); }, 3800); }
    commit();
  }
  function showQR(items) { const el = $('#qr'); if (!el) return; if (!items.length) { el.hidden = true; return; } el.hidden = false; el.innerHTML = items.map((q, i) => `<button type="button" class="${i === 0 ? 'on' : ''}" data-qr="${q.id}"><b style="font-weight:500">${esc(q.title)}</b><small>${esc(q.text.slice(0, 80))}</small></button>`).join(''); }
  function pickQR(id) { const q = S.quickReplies.find(x => x.id === id), ta = $('#cmp'); if (!q || !ta) return; const p = OC.getPatient(S, conv().patientId); ta.value = q.text.replace(/\{\{nombre\}\}/g, OC.first(p.name)); $('#qr').hidden = true; ta.focus(); }

  const acts = {
    simsel(d) { simOpen(d.id, true); },
    simtoggle(d) { simToggle(d.id); },
    simreplay(d) { simStop(d.id); Sim.restartRun(SS, d.id); Sim.startRun(SS, d.id); simSchedule(d.id); saveSim(); ui.sim.force = true; render(); },
    simrestart(d) { simStop(d.id); Sim.restartRun(SS, d.id); saveSim(); ui.sim.force = true; render(); toast('Demo reiniciada: ' + Sim.PATIENTS[d.id].name); },
    simrestartall() { M.confirm('Reiniciar todas las demos', 'Se limpiarán los mensajes, estados, prioridades, asignaciones y etiquetas de las cuatro simulaciones y volverán a su estado inicial. Las conversaciones reales y los datos de los pacientes no se modifican. El historial de ejecuciones se conserva.', () => { Sim.ORDER.forEach(simStop); Sim.restartAll(SS); saveSim(); ui.sim.force = true; return { ok: true }; }, 'Reiniciar todas'); },
    simall() { Sim.ORDER.forEach(id => { if (SS.runs[id].status === 'idle') { Sim.startRun(SS, id); simSchedule(id); } else if (SS.runs[id].status === 'paused') { Sim.resumeRun(SS, id); simSchedule(id); } }); saveSim(); render(); },
    simspeed(d) { SS.speed = d.k; Sim.ORDER.forEach(simSchedule); saveSim(); render(); },
    simback() { ui.sim.pane = 'list'; ui.sim.act = false; render(); },
    simact() { ui.sim.act = !ui.sim.act; render(); },
    simhist() { openModal({ title: 'Historial de demostración', desc: 'Ejecuciones completas de los escenarios. Se conservan al reiniciar las demos.', body: simHistBody() }); },
    simclearhist() { M.confirm('Borrar historial', 'Se eliminará el registro de ejecuciones del simulador. No afecta a las conversaciones reales.', () => { SS.history = []; saveSim(); return { ok: true }; }, 'Borrar'); },
    nav() { ui.nav = !ui.nav; render(); },
    box(d) { ui.view = 'inbox'; ui.box = d.k; ui.chip = ['resueltas', 'archivadas'].includes(d.k) ? 'todas' : 'abiertas'; ui.pane = 'list'; ui.nav = false; render(); },
    view(d) { ui.view = d.v; ui.nav = false; render(); },
    team(d) { ui.team = d.id; ui.view = 'team'; render(); },
    chip(d) { ui.chip = d.k; render(); }, clearf() { ui.q = ''; ui.tag = ''; ui.chip = 'todas'; render(); },
    open(d) { openConv(d.id); }, back() { ui.pane = 'list'; render(); }, info() { ui.pane = ui.pane === 'info' ? 'chat' : 'info'; render(); }, closeinfo() { ui.pane = 'chat'; render(); },
    menu(d) { ui.menu = ui.menu === d.m ? null : d.m; render(); },
    chattab(d) { ui.chatTab = d.t; ui.menu = null; ui.scrollEnd = d.t === 'msgs'; render(); },
    mode(d) { const ta = $('#cmp'); if (ta) ui.drafts[ui.sel + ui.mode] = ta.value; ui.mode = d.k; render(); $('#cmp') && $('#cmp').focus(); },
    send, attach() { $('#file').click(); }, rmatt() { ui.att = null; render(); },
    qrbtn() { showQR(S.quickReplies); }, usemacro(d) { ui.mode = 'reply'; ui.drafts[ui.sel + 'reply'] = S.quickReplies.find(q => q.id === d.id).text.replace(/\{\{nombre\}\}/g, OC.first(OC.getPatient(S, conv().patientId).name)); ui.pane = 'chat'; ui.chatTab = 'msgs'; render(); toast('Respuesta insertada en el chat'); },
    tgl(d) { ui.infoBox[d.k] = !ui.infoBox[d.k]; render(); },
    'm-assign'() { ui.menu = null; render(); M.assign(); }, 'm-team'() { ui.menu = null; render(); M.team(); }, 'm-escalate'() { ui.menu = null; render(); M.escalate(); }, 'm-prio'() { ui.menu = null; render(); M.prio(); },
    'm-resolve'() { M.resolve(); }, 'm-reopen'() { M.reopen(); }, 'm-tags'() { ui.menu = null; render(); M.tags(); }, 'm-contact'() { M.contact(); }, 'm-clinical'() { M.clinical(); },
    'm-newteam'() { M.newteam(); }, 'm-editteam'(d) { M.editteam(d.id); }, 'm-member'(d) { M.member(d.id); }, 'm-newagent'() { M.newagent(); }, 'm-newtag'() { M.newtag(); }, 'm-edittag'(d) { M.edittag(d.id); }, 'm-newquick'() { M.newquick(); }, simulate() { ui.nav = false; render(); M.simulate(); },
    rmtag(d) { const r = OC.removeTag(S, ui.sel, d.tag, S.currentUserId); r.ok ? commit('Etiqueta retirada') : toast(r.error, 'err'); },
    'ai-toggle'() { const c = conv(), r = OC.setAI(S, c.id, S.currentUserId, c.aiState === 'pausada'); ui.menu = null; r.ok ? commit(c.aiState === 'pausada' ? 'IA pausada' : 'IA reanudada') : toast(r.error, 'err'); },
    archive() { const r = OC.archive(S, ui.sel, S.currentUserId, true); ui.menu = null; r.ok ? commit('Conversación archivada') : toast(r.error, 'err'); },
    unarchive() { const r = OC.archive(S, ui.sel, S.currentUserId, false); ui.menu = null; r.ok ? commit('Conversación desarchivada') : toast(r.error, 'err'); },
    avail() { const m = me(); OC.setAvailability(S, m.id, !m.available, m.id); ui.menu = null; commit(m.available ? 'Ahora estás disponible' : 'Ahora no estás disponible'); },
    avail2(d) { const a = OC.getAgent(S, d.id), r = OC.setAvailability(S, d.id, !a.available, S.currentUserId); r.ok ? commit(a.name + (a.available ? ' disponible' : ' no disponible')) : toast(r.error, 'err'); },
    as(d) { S.currentUserId = d.id; ui.menu = null; ui.sel = ui.sel; seenN.clear(); S.notifications.forEach(n => seenN.add(n.id)); save(); render(); toast('Ahora ves la plataforma como ' + me().name + ' (' + OC.ROLES[me().role] + ')'); },
    reset() { M.confirm('Restablecer demostración', 'Se borrarán los cambios de este navegador y se cargarán datos de demostración nuevos.', () => { S = OC.seed(Date.now()); ui.sel = 'c1000'; ui.drafts = {}; ui.menu = null; ui.box = 'todas'; ui.chip = 'abiertas'; seenN.clear(); S.notifications.forEach(n => seenN.add(n.id)); return { ok: true }; }, 'Restablecer'); },
    rmmember(d) { M.confirm('Quitar integrante', 'Sus conversaciones abiertas de este equipo volverán a la cola.', () => OC.removeMember(S, d.t, d.id, S.currentUserId), 'Quitar'); },
    deltag(d) { const t = S.tags.find(x => x.id === d.id); M.confirm('Eliminar etiqueta', `Se quitará "${esc(t.name)}" de todas las conversaciones.`, () => OC.deleteTag(S, d.id, S.currentUserId)); },
    delquick(d) { M.confirm('Eliminar respuesta rápida', 'Esta acción no se puede deshacer.', () => { S.quickReplies = S.quickReplies.filter(q => q.id !== d.id); OC.log(S, { by: S.currentUserId, action: 'respuesta', detail: 'Respuesta rápida eliminada' }); return { ok: true }; }); },
    auto(d) { if (!can('configAI')) return toast('Solo un supervisor o administrador', 'err'); S.settings.automations[d.k] = !S.settings.automations[d.k]; OC.log(S, { by: S.currentUserId, action: 'automatizacion', detail: `${d.k}: ${S.settings.automations[d.k] ? 'activada' : 'desactivada'}` }); commit('Automatización actualizada'); },
    aienable() { if (!can('configAI')) return; S.settings.ai.enabled = !S.settings.ai.enabled; OC.log(S, { by: S.currentUserId, action: 'ia', detail: 'IA ' + (S.settings.ai.enabled ? 'activada' : 'desactivada') }); commit('Configuración de IA actualizada'); },
    ntab(d) { ui.notifTab = d.k; render(); },
    nopen(d) { const n = S.notifications.find(x => x.id === d.id); n.read = true; save(); n.convId ? openConv(n.convId) : render(); },
    nreadall() { S.notifications.filter(n => n.userId === S.currentUserId).forEach(n => n.read = true); commit('Todas marcadas como leídas'); },
    npref(d) { const p = S.prefs[S.currentUserId] = S.prefs[S.currentUserId] || {}; p[d.k] = p[d.k] === false; commit(); },
    sandbox() { const p = OC.getPatient(S, $('#sbp').value), t = $('#sbt').value.trim(); if (!t) return toast('Escribe un mensaje de prueba', 'err'); ui.sandbox = OC.triage(S, t, p, null); render(); },
    webhook() {
      const p = OC.getPatient(S, $('#whp').value), txt = $('#wht').value.trim(); if (!txt) return toast('Escribe un mensaje', 'err');
      const wa = '57' + p.phone.replace(/\D/g, '').slice(-10), id = 'wamid.DEMO' + Date.now();
      const payload = { entry: [{ changes: [{ value: { contacts: [{ wa_id: wa, profile: { name: p.name } }], messages: [{ id, from: wa, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: txt } }] } }] }] };
      const a = OC.ingestWebhook(S, payload), b = OC.ingestWebhook(S, payload);
      ui.whRes = `1er envío: ${a.messages} mensaje(s) procesado(s). 2.º envío del mismo id: ${b.duplicates} duplicado(s) ignorado(s).`; commit();
    }
  };
  document.addEventListener('click', e => {
    if (ui.menu && !e.target.closest('.menu') && !e.target.closest('[data-m]')) { ui.menu = null; render(); }
    const qr = e.target.closest('[data-qr]'); if (qr) return pickQR(qr.dataset.qr);
    const el = e.target.closest('[data-act]'); if (!el) return;
    const fn = acts[el.dataset.act]; if (fn) fn(el.dataset);
  });
  document.addEventListener('change', e => {
    const k = e.target.dataset && e.target.dataset.change; if (!k) { if (e.target.id === 'file') attachFile(e.target.files[0]); return; }
    if (k === 'sort') { ui.sort = e.target.value; render(); } else if (k === 'tagf') { ui.tag = e.target.value; render(); }
    else if (k === 'actf') { ui.actFilter = e.target.value; render(); }
    else if (k === 'reopen') { if (!can('configAI')) return; S.settings.automations.reopenRule = e.target.value; commit('Regla actualizada'); }
    else if (k === 'mention') { const ta = $('#cmp'); if (e.target.value && ta) { ta.value += (ta.value && !/\s$/.test(ta.value) ? ' ' : '') + '@' + e.target.value + ' '; ta.focus(); } e.target.value = ''; }
  });
  let qT; document.addEventListener('input', e => {
    if (e.target.id === 'q') { clearTimeout(qT); qT = setTimeout(() => { ui.q = e.target.value; render(); }, 180); }
    if (e.target.id === 'cmp' && ui.mode === 'reply') { const v = e.target.value; if (v.startsWith('/')) { const f = OC.norm(v.slice(1)); showQR(S.quickReplies.filter(q => OC.norm(q.title + q.text).includes(f))); } else if ($('#qr')) $('#qr').hidden = true; }
  });
  document.addEventListener('keydown', e => {
    if (e.target.id === 'cmp') {
      const qr = $('#qr');
      if (qr && !qr.hidden) { if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); const b = qr.querySelector('button.on') || qr.querySelector('button'); if (b) pickQR(b.dataset.qr); return; } if (e.key === 'Escape') { qr.hidden = true; return; }
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const bs = [...qr.querySelectorAll('button')], i = bs.findIndex(b => b.classList.contains('on')); bs.forEach(b => b.classList.remove('on')); bs[(i + (e.key === 'ArrowDown' ? 1 : bs.length - 1)) % bs.length].classList.add('on'); return; } }
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
    }
  });
  document.addEventListener('submit', e => {
    if (e.target.id !== 'aiform') return; e.preventDefault();
    if (!can('configAI')) return toast('Solo un supervisor o administrador', 'err');
    const f = new FormData(e.target), fever = parseFloat(f.get('fever')), err = [];
    if (isNaN(fever) || fever < 35 || fever > 42) err.push('El umbral de fiebre debe estar entre 35 y 42 °C');
    const sla = {}; ['Crítico', 'Escalar', 'Normal'].forEach(k => { const v = parseInt(f.get('sla_' + k), 10); if (!(v >= 1 && v <= 2880)) err.push('El SLA de ' + k + ' debe estar entre 1 y 2880 minutos'); sla[k] = v; });
    const ml = parseInt(f.get('maxLoad'), 10); if (!(ml >= 1)) err.push('La carga máxima debe ser al menos 1');
    const prot = {}; Object.keys(S.settings.protocols).forEach(k => { const v = String(f.get('p_' + k) || '').trim(); if (v.length < 10) err.push('El protocolo "' + k + '" no puede estar vacío'); prot[k] = v; });
    if (err.length) { $('#aierr').innerHTML = `<div class="err" role="alert">${esc(err[0])}</div>`; return; }
    Object.assign(S.settings.ai, { feverThreshold: fever, alarmKeywords: String(f.get('kw') || '').split(',').map(x => x.trim()).filter(Boolean), sla, maxLoad: ml });
    S.settings.protocols = prot; S.settings.protocolsApproved = !!f.get('approved'); OC.log(S, { by: S.currentUserId, action: 'ia', detail: 'Configuración de IA actualizada' }); commit('Configuración guardada');
  });
  function attachFile(file) {
    if (!file) return; if (file.size > 5 * 1024 * 1024) return toast('El archivo supera 5 MB', 'err');
    const att = { name: file.name, size: file.size, type: file.type };
    if (/^image\//.test(file.type) && file.size < 700 * 1024) { const rd = new FileReader(); rd.onload = () => { att.dataUrl = rd.result; ui.att = att; render(); }; rd.readAsDataURL(file); }
    else { ui.att = att; render(); }
  }

  /* =====================================================================
     SIMULADOR IA (interfaz). La lógica vive en simulator.js (window.OCSim);
     aquí solo hay estado de pantalla, temporizadores y plantillas.
     Estado propio en localStorage 'oncontigo.sim.v1': no toca las conversaciones reales.
     ===================================================================== */
  const Sim = window.OCSim, SIMKEY = 'oncontigo.sim.v1';
  function loadSim() {
    try { const r = localStorage.getItem(SIMKEY); if (r) { const s = JSON.parse(r); if (s && s.v === 1 && s.runs) { Sim.ORDER.forEach(id => { if (!s.runs[id]) s.runs[id] = Sim.newRun(id); if (s.runs[id].status === 'running') s.runs[id].status = 'paused'; }); return s; } } } catch (e) { }
    return Sim.newState();
  }
  let SS = loadSim();
  const saveSim = () => { try { localStorage.setItem(SIMKEY, JSON.stringify(SS)); } catch (e) { } };
  const simT = {}, simStream = {};
  ui.sim = { sel: null, pane: 'list', act: false, force: false };
  const fast = () => SS.speed === 'fast';

  function simSchedule(pid) {
    clearTimeout(simT[pid]); const run = SS.runs[pid];
    if (!run || run.status !== 'running' || !run.queue.length) return;
    simT[pid] = setTimeout(() => {
      const st = Sim.tick(SS, pid); if (!st) return;
      if (st.k === 'ai_msg') simStartStream(pid);
      saveSim(); simAfter(pid, st); simSchedule(pid);
    }, Math.max(90, run.queue[0].d / (fast() ? 3.5 : 1)));
  }
  function simStop(pid) { clearTimeout(simT[pid]); const s = simStream[pid]; if (s) { clearInterval(s.iv); delete simStream[pid]; } }
  function simAfter(pid, st) {
    if (ui.view === 'sim') { if (ui.sim.sel === pid) ui.sim.force = false; render(); }
    if (st.k === 'finish' && (ui.view !== 'sim' || ui.sim.sel !== pid)) {
      const r = SS.runs[pid], p = Sim.PATIENTS[pid];
      toast(`Simulación de ${p.name}: ${r.result.label}`, r.outcome === 'derivada' ? '' : 'ok', { label: 'Ver', fn: () => simOpen(pid, false) });
    }
  }
  function simStartStream(pid) {
    const run = SS.runs[pid], m = run.messages[run.messages.length - 1]; if (!m || m.type !== 'ai') return;
    simStop(pid); const tokens = m.text.match(/\S+\s*/g) || [], per = fast() ? 6 : 2;
    const s = simStream[pid] = { id: m.id, tokens, n: 0 };
    s.iv = setInterval(() => {
      s.n += per; const el = document.querySelector('[data-sid="' + s.id + '"]');
      if (s.n >= tokens.length) { clearInterval(s.iv); delete simStream[pid]; if (el) el.textContent = m.text; simBottom(); return; }
      if (el) { el.textContent = tokens.slice(0, s.n).join(''); simBottom(); }
    }, 45);
  }
  function simBottom() { const sm = $('#smsgs'); if (sm && sm.scrollHeight - sm.scrollTop - sm.clientHeight < 140) sm.scrollTop = sm.scrollHeight; }
  function simOpen(pid, autostart) {
    ui.view = 'sim'; ui.nav = false; ui.sim.sel = pid; ui.sim.pane = 'chat'; ui.sim.act = false; ui.sim.force = true;
    if (autostart && SS.runs[pid].status === 'idle') { Sim.startRun(SS, pid); simSchedule(pid); saveSim(); }
    render();
  }
  function simToggle(pid) {
    const r = SS.runs[pid];
    if (r.status === 'idle') Sim.startRun(SS, pid);
    else if (r.status === 'running') { Sim.pauseRun(SS, pid); simStop(pid); }
    else if (r.status === 'paused') Sim.resumeRun(SS, pid);
    else if (r.status === 'done') { simStop(pid); Sim.restartRun(SS, pid); Sim.startRun(SS, pid); }
    simSchedule(pid); saveSim(); ui.sim.force = true; render();
  }
  const simRunningN = () => Sim.ORDER.filter(id => SS.runs[id].status === 'running').length;

  /* ---- plantillas ---- */
  const SST = { idle: 'Sin iniciar', conv: 'En conversación', proc: 'IA procesando', resuelta: 'Resuelta por IA', derivada: 'Derivada a especialista', paused: 'En pausa' };
  function simChip(run) {
    const st = Sim.stateOf(run), crit = st.key === 'derivada' && run.priority === 'Crítico';
    return `<span class="sst ${st.key} ${crit ? 'crit' : ''}">${st.key === 'proc' ? '<span class="spin sm"></span>' : ''}${st.label}</span>`;
  }
  const lastExec = pid => { const h = SS.history.find(x => x.pid === pid); return h ? `${esc(h.label)} · ${esc(h.durationLabel)} · ${fmtT(h.at)}` : 'Sin ejecuciones todavía'; };
  const btnLabel = (r, short) => ({ idle: ['play', 'Iniciar'], running: ['pause', 'Pausar'], paused: ['play', 'Reanudar'], done: ['refresh', short ? 'Repetir' : 'Reproducir de nuevo'] }[r.status]);
  function simList() {
    const cards = Sim.ORDER.map(id => {
      const p = Sim.PATIENTS[id], r = SS.runs[id], sc = Sim.SCENARIOS[id], team = Sim.TEAMS[p.teamId], bl = btnLabel(r, true);
      return `<article class="scard ${ui.sim.sel === id ? 'on' : ''}" data-pid="${id}">
        <button class="scard-main" data-act="simsel" data-id="${id}" aria-label="Abrir la conversación de ${esc(p.name)}">
          ${avatar(p.name)}<div class="b"><div class="r1"><b>${esc(p.name)}</b>${simChip(r)}</div>
          <span class="ch t">${esc(p.cancer)}</span>
          <p class="q">“${esc(sc.topic)}”</p>
          <small>${ic('users')} ${esc(team.name)}</small><small class="le">Última ejecución: ${lastExec(id)}</small></div></button>
        <div class="scard-act"><button class="btn sm ${r.status === 'running' ? 'o' : ''}" data-act="simtoggle" data-id="${id}">${ic(bl[0])}${bl[1]}</button>
          <button class="btn g sm" data-act="simrestart" data-id="${id}" ${r.status === 'idle' ? 'disabled' : ''} aria-label="Reiniciar la demo de ${esc(p.name)}">${ic('refresh')}Reiniciar</button></div></article>`;
    }).join('');
    return `<section class="spane s-list" aria-label="Pacientes de demostración"><div class="sl-scroll">
      <div class="lh" style="padding-top:14px"><h2>Simulador IA</h2><span class="pill">Demostración</span></div>
      <p class="ssub">Cuatro pacientes ficticios conversan solos con Oncontigo IA, como en WhatsApp. Elige uno para verlo en vivo. Datos 100 % ficticios; la IA es determinista y no usa servicios externos.</p>
      <div class="sbar"><button class="btn sm" data-act="simall">${ic('play')}Iniciar las 4</button><button class="btn o sm" data-act="simrestartall">${ic('refresh')}Reiniciar todas las demos</button><button class="btn g sm" data-act="simhist">${ic('clock')}Historial (${SS.history.length})</button></div>
      <div class="scards">${cards}</div></div></section>`;
  }
  function simMsg(m, pid) {
    const t = fmtT(m.at);
    if (m.type === 'event') return `<div class="evt ${m.tone === 'alert' ? 'alert' : ''}">${esc(m.text)} · ${t}</div>`;
    if (m.type === 'summary') { const d = m.data; return `<div class="sum"><h4>${ic('robot')} Resumen de contexto para el especialista</h4><dl><dt>Motivo</dt><dd>${esc(d.motivo)}</dd><dt>Síntomas</dt><dd>${esc(d.sintomas.join(', ') || 'No mencionados')}</dd><dt>Inicio</dt><dd>${esc(d.inicio)}</dd><dt>Urgencia</dt><dd>${esc(d.urgencia)}</dd>${d.preguntas.length ? `<dt>Preguntas</dt><dd>${esc(d.preguntas.join(' / '))}</dd>` : ''}<dt>Acciones de la IA</dt><dd>${esc(d.respuestas.join(' / '))}</dd><dt>Derivación</dt><dd>${esc(d.derivacion)}</dd></dl></div>`; }
    if (m.type === 'patient') return `<div class="row"><div class="m">${esc(m.text)}<time>${t}</time></div></div>`;
    const s = simStream[pid], text = s && s.id === m.id ? s.tokens.slice(0, s.n).join('') : m.text;
    return `<div class="row o"><div class="m aim"><div class="who2">${ic('robot')} Oncontigo IA</div><span class="stx" data-sid="${m.id}">${esc(text)}</span><time>${t} <span class="tick read" title="Entregado">✓✓</span></time></div></div>`;
  }
  function simLive(run, p) {
    const l = run.live; if (!l) return '';
    if (l.who === 'patient') return `<div class="row"><div class="m typ" aria-label="${esc(l.label)}"><span class="dots"><i></i><i></i><i></i></span></div></div><div class="tlab">${esc(l.label)}</div>`;
    if (l.typing) return `<div class="row o"><div class="m aim typ"><span class="dots"><i></i><i></i><i></i></span></div></div><div class="tlab r">${esc(l.label)}</div>`;
    return `<div class="row o"><div class="m aim proc"><span class="spin sm"></span><span>${esc(l.label)}</span></div></div>`;
  }
  function simResult(run, id) {
    const r = run.result; if (!r) return '';
    const dv = r.outcome === 'derivada', sm = r.summary;
    const acts = `<ul class="sl">${r.actions.map(a => `<li>${esc(a)}</li>`).join('')}</ul>`;
    const kv = dv ? `<dt>Motivo de derivación</dt><dd>${esc(r.reason)}</dd><dt>Equipo asignado</dt><dd>${esc(r.team)}</dd><dt>Especialista</dt><dd>${esc(r.specialist)} · ${esc(r.specialistRole)}</dd><dt>Prioridad</dt><dd>${prioChip(r.priority)}</dd>
        <dt>Tiempo de detección</dt><dd>${esc(r.detectLabel)} desde el mensaje de la paciente</dd><dt>Hasta la derivación</dt><dd>${esc(r.derivLabel)}</dd><dt>Duración total</dt><dd>${esc(r.durationLabel)}</dd>
        <dt>Resumen de contexto</dt><dd>${esc(sm.motivo)} · Síntomas: ${esc(sm.sintomas.join(', ') || '—')} · Inicio: ${esc(sm.inicio)}</dd>`
      : `<dt>Resumen</dt><dd>${esc(sm.motivo)}${sm.sintomas.length ? ' · Síntomas: ' + esc(sm.sintomas.join(', ')) : ''}</dd><dt>Datos recogidos</dt><dd>${esc(sm.datos.join(' · ') || '—')}</dd><dt>Resultado</dt><dd>${esc(sm.resultado)}</dd>
        <dt>Tiempo de atención</dt><dd>${esc(r.durationLabel)}</dd><dt>Mensajes</dt><dd>${r.patientMsgs} del paciente · ${r.aiMsgs} de la IA</dd>`;
    return `<section class="sres ${dv ? 'dv' : 'ok'} ${dv && r.priority === 'Crítico' ? 'crit' : ''}" aria-label="Resultado de la simulación"><h3>${ic(dv ? 'zap' : 'check')} ${esc(r.label)}</h3>
      <dl class="kv wide">${kv}</dl><h4>Acciones realizadas</h4>${acts}
      <div class="sres-act"><button class="btn sm" data-act="simreplay" data-id="${id}">${ic('refresh')}Reproducir de nuevo</button><button class="btn o sm" data-act="simrestart" data-id="${id}">Reiniciar simulación</button></div></section>`;
  }
  function simChat() {
    const id = ui.sim.sel;
    if (!id) return `<section class="spane s-chat"><div class="empty">${ic('robot')}<b>Elige un paciente de demostración</b><span>La conversación comenzará sola: verás al paciente escribir y a Oncontigo IA analizar y responder.</span></div></section>`;
    const p = Sim.PATIENTS[id], run = SS.runs[id], team = Sim.TEAMS[p.teamId], bl = btnLabel(run);
    const idle = run.status === 'idle';
    const foot = idle ? 'Pulsa «Iniciar» para reproducir esta conversación.' : run.status === 'running' ? 'Datos ficticios. Simulación en curso: los mensajes del paciente están programados, no hace falta escribir.' : run.status === 'paused' ? 'Simulación en pausa.' : run.outcome === 'derivada' ? 'La IA quedó en pausa: la conversación continúa con una persona del equipo.' : 'Conversación resuelta por la IA.';
    const tags = run.tags.map(t => `<span class="ch t">${esc(t)}</span>`).join('');
    return `<section class="spane s-chat" aria-label="Conversación simulada con ${esc(p.name)}">
      <div class="hd" style="flex-wrap:nowrap"><button class="ib back mo" data-act="simback" aria-label="Volver a la lista">${ic('back')}</button>${avatar(p.name)}
        <div class="tt" style="min-width:0"><b style="font-weight:500;font-size:14px">${esc(p.name)}</b><br><small style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.cancer)} · ${esc(team.name)}</small></div>
        <button class="btn o sm sact-btn" data-act="simact" aria-expanded="${ui.sim.act}">${ic('activity')}<span>Actividad IA</span></button></div>
      <div class="hd2">${simChip(run)}${run.priority ? prioChip(run.priority) : ''}${tags}${run.assignment ? `<span class="ch t" title="${esc(run.assignment.role)}">${ic('user')} ${esc(run.assignment.name)}</span>` : ''}<span class="demo-b">Demostración · datos ficticios</span></div>
      <div class="sctl" role="toolbar" aria-label="Controles de la simulación">
        <button class="btn sm" data-act="simtoggle" data-id="${id}">${ic(bl[0])}${bl[1]}</button>
        <button class="btn g sm" data-act="simrestart" data-id="${id}" ${idle ? 'disabled' : ''}>${ic('refresh')}Reiniciar</button>
        <div class="seg" role="group" aria-label="Velocidad de reproducción (todas las demos)"><button class="${!fast() ? 'on' : ''}" data-act="simspeed" data-k="normal" aria-pressed="${!fast()}">Normal</button><button class="${fast() ? 'on' : ''}" data-act="simspeed" data-k="fast" aria-pressed="${fast()}">${ic('fast')}Rápida</button></div></div>
      <div class="msgs" id="smsgs" role="log" aria-live="polite" aria-label="Mensajes de la conversación">${run.messages.map(m => simMsg(m, id)).join('')}${simLive(run, p)}${simResult(run, id)}${idle ? `<div class="empty" style="flex:none;padding:30px 16px">${ic('chat')}<b>Todo listo</b><span>${esc(Sim.SCENARIOS[id].topic)}</span></div>` : ''}</div>
      <div class="sfoot">${ic(run.status === 'running' ? 'activity' : 'lock')}<span>${foot}</span></div></section>`;
  }
  const ACTKEYS = run => {
    const l = run.live && run.live.label || '', P = Sim.PROC; if (!run.live) return [];
    if (l.startsWith(P[0])) return run.turn === 0 ? ['paciente', 'perfil', 'especialidad'] : [];
    if (l.startsWith(P[1])) return ['intencion']; if (l.startsWith(P[2])) return ['protocolo']; if (l.startsWith(P[3])) return ['riesgo', 'flujo'];
    if (/^Redactando|escribiendo/.test(l)) return ['respuesta'];
    if (l.startsWith('Escalamiento')) return ['al1'];
    const i = Sim.ALERT_STEPS.findIndex(x => l.startsWith(x)); return i >= 0 ? ['al' + i] : [];
  };
  function simAct() {
    const id = ui.sim.sel, p = id && Sim.PATIENTS[id], run = id && SS.runs[id];
    let body = `<div class="empty" style="padding:24px"><span>Aquí verás qué hace el motor mientras conversa: identificación, contexto, intención, riesgo y flujo.</span></div>`;
    if (run) {
      const active = ACTKEYS(run), ctx = Sim.retrieveContext(id);
      const items = run.activity.map(a => { const st = active.includes(a.k) && a.state !== 'done' ? 'doing' : a.state; return `<li class="ai-${st} ${a.alert ? 'al' : ''}"><span class="ico">${st === 'done' ? ic('check') : st === 'doing' ? '<span class="spin sm"></span>' : st === 'alert' ? '!' : ''}</span><div><b>${esc(a.label)}</b>${a.value ? `<small>${esc(a.value)}</small>` : ''}</div></li>`; }).join('');
      const pf = run.activity.find(a => a.k === 'perfil').state === 'done';
      body = `<div class="sa-live ${run.live ? 'on' : ''}" aria-live="polite">${run.live ? `<span class="spin sm"></span> ${esc(run.live.label)}` : run.status === 'idle' ? 'En espera' : run.status === 'done' ? (run.outcome === 'derivada' ? 'IA en pausa · atención humana' : 'Conversación resuelta') : run.status === 'paused' ? 'En pausa' : 'Esperando al paciente…'}</div>
        <ul class="aitl">${items}</ul>
        ${pf ? `<details class="sctx" open><summary>Contexto del paciente</summary><dl class="kv"><dt>Diagnóstico</dt><dd>${esc(ctx.dx)}</dd><dt>Tratamiento</dt><dd>${esc(ctx.treatment.name)}${ctx.treatment.detail ? ' · ' + esc(ctx.treatment.detail) : ''}</dd><dt>Equipo</dt><dd>${esc(ctx.teamName)}</dd><dt>Antecedentes</dt><dd>${esc(ctx.antecedentes.join(', ') || 'Ninguno autorizado')}</dd><dt>Conv. previas</dt><dd>${ctx.previous.length ? esc(ctx.previous.map(x => x.fecha + ' · ' + x.tema).join('; ')) : 'Ninguna'}</dd><dt>Protocolos</dt><dd>${ctx.protocols.length} aprobados disponibles (demo)</dd></dl></details>` : ''}
        <p class="snote">Resumen de los pasos del motor, sin razonamientos internos. Modo demostración: respuestas deterministas, sin proveedor de IA externo conectado; el selector de modelos ya está preparado para uno.</p>`;
    }
    return `<aside class="spane s-act ${ui.sim.act ? 'open' : ''}" aria-label="Actividad de Oncontigo IA"><div class="sa-h"><b>${ic('robot')} Oncontigo IA</b><button class="ib" data-act="simact" aria-label="Cerrar actividad" style="width:32px;height:32px">${ic('x')}</button></div><div class="sa-scroll">${body}</div></aside>`;
  }
  const simMain = () => `<div class="main sim" data-spane="${ui.sim.pane}">${simList()}${simChat()}${simAct()}</div>`;
  function simHistBody() {
    if (!SS.history.length) return '<div class="empty" style="padding:20px"><span>Aún no hay ejecuciones completas. Cuando una demo termine, quedará registrada aquí.</span></div>';
    return `<div class="shist">${SS.history.map(h => `<details><summary><b>${esc(h.name)}</b> · ${esc(h.label)} <small>${esc(h.durationLabel)} · ${fmtT(h.at)}</small></summary>
      <p class="hmeta">${esc(h.team)}${h.specialist ? ' · ' + esc(h.specialist) : ''} · Prioridad ${esc(h.priority)}${h.reason ? ' · ' + esc(h.reason) : ''}</p>
      <div class="htr">${h.messages.filter(m => m.type === 'patient' || m.type === 'ai').map(m => `<p class="${m.type}"><i>${m.type === 'ai' ? 'IA' : esc(h.name.split(' ')[0])}</i> ${esc(m.text)}</p>`).join('')}</div></details>`).join('')}</div>
      <div style="margin-top:12px"><button type="button" class="btn g sm" data-act="simclearhist">${ic('trash')}Borrar historial</button></div>`;
  }

  /* ---------- arranque ---------- */
  if (!S.conversations.find(c => c.id === 'c1000')) ui.sel = (S.conversations[0] || {}).id; else ui.sel = 'c1000';
  render();
  setTimeout(() => { ui.loading = false; render(); }, 700);
  setInterval(() => { const n = OC.checkSla(S); if (n) { save(); pollNotifs(); } if (!document.querySelector('.ov') && document.activeElement !== $('#cmp')) render(); }, 30000);
  window.OCApp = { get S() { return S; }, ui, openConv, render };
})();
