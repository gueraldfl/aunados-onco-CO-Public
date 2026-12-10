'use strict';
const assert = require('assert');
const OC = require('../engine.js');
let pass = 0, failN = 0;
const t = (name, fn) => { try { fn(); pass++; console.log('  ok   ' + name); } catch (e) { failN++; console.log('  FAIL ' + name + '\n       ' + e.message); } };
const fresh = () => OC.seed(Date.now());
const cv = (S, pi, nth) => S.conversations.filter(c => c.patientId === 'p' + pi).sort((a, b) => b.createdAt - a.createdAt)[nth || 0];
const conv = (S, pi) => S.conversations.filter(c => c.patientId === 'p' + pi).sort((a, b) => b.createdAt - a.createdAt)[0];
const last = (c, type) => c.messages.filter(m => m.type === type).slice(-1)[0];

console.log('Datos de demostración');
t('20 pacientes, 22+ conversaciones, 5 equipos, 10 especialistas', () => {
  const S = fresh();
  assert.strictEqual(S.patients.length, 20); assert(S.conversations.length >= 22); assert.strictEqual(S.teams.length, 5);
  assert.strictEqual(S.agents.filter(a => ['enfermera', 'medico'].includes(a.role)).length, 10);
});
t('hay conversaciones críticas, escaladas, resueltas, IA y humanas', () => {
  const S = fresh(), cs = S.conversations;
  assert(cs.some(c => c.priority === 'Crítico')); assert(cs.some(c => c.status === 'escalada'));
  assert(cs.some(c => c.status === 'resuelta')); assert(cs.some(c => c.aiState === 'atendiendo')); assert(cs.some(c => c.aiState === 'humano_activo'));
});

console.log('Escenarios');
t('E1 consulta básica: la IA responde la próxima cita con la fecha validada', () => {
  const S = fresh(), c = cv(S, 2, 1); const p = OC.getPatient(S, 'p2');
  assert.strictEqual(c.aiState, 'atendiendo');
  const m = last(c, 'ai'); assert(m.text.includes('Tu próxima cita es el')); assert(m.text.includes(OC.fmtDate(p.nextVisit)));
});
t('E1b cita sin validar: no inventa y deriva a enfermería', () => {
  const S = fresh(), c = conv(S, 16); assert(/no encuentro una cita validada/i.test(last(c, 'ai').text));
});
t('E2 náuseas: responde con protocolo, registra interacción y no recomienda suspender medicación', () => {
  const S = fresh(), c = conv(S, 3);
  const m = last(c, 'ai'); assert(m.text.includes('No suspendas ni cambies')); assert(!/diagn/i.test(m.text));
  assert(c.symptoms.includes('náuseas')); assert(S.activity.some(a => a.convId === c.id && a.by === 'ia'));
  assert.strictEqual(c.priority, 'Normal');
});
t('E3 fiebre en tratamiento: Crítico, escalada, resumen, notifica a médico y supervisor', () => {
  const S = fresh(), c = conv(S, 4);
  assert.strictEqual(c.priority, 'Crítico'); assert.strictEqual(c.status, 'escalada'); assert.strictEqual(c.aiState, 'derivando');
  const s = last(c, 'summary'); assert(s && s.data.sintomas.some(x => x.includes('fiebre'))); assert.strictEqual(s.data.inicio, 'desde anoche');
  assert(S.notifications.some(n => n.type === 'critico' && n.convId === c.id && n.userId === 'a11'));
  assert(c.agentId && OC.getAgent(S, c.agentId).teamIds.includes('t_mama'));
});
t('E3b umbral de fiebre configurable (sin valores universales)', () => {
  const S = fresh(); S.settings.ai.feverThreshold = 39;
  const r = OC.triage(S, 'tengo 38.5 grados de temperatura', OC.getPatient(S, 'p1'), null);
  assert.strictEqual(r.alarm.length, 0); assert(r.feverBelow);
  const r2 = OC.triage(S, 'tengo fiebre de 39.4', OC.getPatient(S, 'p1'), null); assert(r2.alarm.length);
});
t('E3c respiración, sangrado y conciencia también activan alarma', () => {
  const S = fresh(), P = OC.getPatient(S, 'p1');
  ['me falta el aire', 'tuve sangrado abundante', 'mi mamá está confusa'].forEach(x => assert(OC.triage(S, x, P, null).alarm.length, x));
});
t('E4 solicitud humana: deriva al equipo del paciente y sube a Escalar', () => {
  const S = fresh(), c = conv(S, 5);
  assert.strictEqual(c.aiState, 'humano_solicitado'); assert.strictEqual(c.priority, 'Escalar'); assert.strictEqual(c.teamId, 't_prost');
  assert(c.tags.includes('tg_solicita_enfermera'));
});
t('E5 distribución automática: próstata → equipo próstata disponible con menor carga', () => {
  const S = fresh(), c = conv(S, 5);
  assert(c.agentId); assert(OC.getAgent(S, c.agentId).teamIds.includes('t_prost'));
  assert(c.messages.some(m => m.type === 'event' && m.text.includes('Asignación automática')));
});
t('E5b nunca se asigna fuera de la especialidad sin regla de cobertura', () => {
  const S = fresh(), c = conv(S, 5);
  const r = OC.assign(S, c.id, 'a1', 'a11', ''); // a1 es de mama; a11 supervisor cubre todo, pero a1 no
  assert(!r.ok); assert(/no pertenece/.test(r.error));
  assert(!OC.changeTeam(S, c.id, 't_mama', 'a11', 'prueba de cambio').ok);
});
t('E5c sin disponibilidad: queda en cola visible y avisa al supervisor', () => {
  const S = fresh(); ['a7', 'a8'].forEach(id => OC.getAgent(S, id).available = false);
  const c0 = conv(S, 13); const res = OC.receiveMessage(S, c0.id, 'Quiero hablar con una enfermera');
  assert(res.ok); const c = OC.getConv(S, c0.id);
  assert(c.queue || c.agentId); // puede mantener asignado al anterior
  const before = S.conversations.length; const p = OC.getPatient(S, 'p14'); const nc = OC.newConversation(S, p.id, Date.now());
  OC.receiveMessage(S, nc.id, 'Quiero hablar con una enfermera');
  assert.strictEqual(nc.agentId, null); assert(nc.queue); assert(nc.messages.some(m => m.text && m.text.includes('Sin especialistas disponibles')));
  assert(S.notifications.some(n => n.userId === 'a11' && n.convId === nc.id));
});
t('E6 reasignación por supervisor se refleja y notifica', () => {
  const S = fresh(), c = conv(S, 5); const from = c.agentId; const to = from === 'a3' ? 'a4' : 'a3';
  assert(!OC.assign(S, c.id, to, 'a1', '').ok); // una enfermera no puede reasignar a otra persona
  const r = OC.assign(S, c.id, to, 'a11', 'Balanceo de carga'); assert(r.ok); assert.strictEqual(OC.getConv(S, c.id).agentId, to);
  assert(S.notifications.some(n => n.userId === to && n.type === 'asignacion' && n.convId === c.id));
  assert(S.activity.some(a => a.convId === c.id && a.action === 'asignacion' && a.by === 'a11'));
});
t('E7 priorización: Escalar→Normal exige motivo y queda registrado; Crítico solo lo baja médico/supervisor', () => {
  const S = fresh(), c = conv(S, 1);
  assert.strictEqual(c.priority, 'Escalar');
  assert(!OC.setPriority(S, c.id, 'Normal', 'a1', '').ok);
  assert(OC.setPriority(S, c.id, 'Normal', 'a1', 'Paciente estable, ya tiene cita').ok); assert.strictEqual(c.priority, 'Normal');
  assert(c.escalations.some(e => e.to === 'Normal' && e.by === 'a1' && e.reason.includes('estable')));
  const k = conv(S, 4); assert.strictEqual(k.priority, 'Crítico');
  assert(!OC.setPriority(S, k.id, 'Escalar', 'a1', 'ya se comunicó con la paciente').ok);
  assert(OC.setPriority(S, k.id, 'Escalar', 'a2', 'Valorada por médico, sin signos de alarma').ok);
});
t('E7b la IA nunca reduce una prioridad crítica', () => {
  const S = fresh(), k = conv(S, 4); OC.receiveMessage(S, k.id, 'Quiero hablar con una enfermera'); assert.strictEqual(OC.getConv(S, k.id).priority, 'Crítico');
});
t('E8 resolver: sale de abiertas, registra quién/cuándo y permite reabrir', () => {
  const S = fresh(), c = conv(S, 1); assert(OC.resolve(S, c.id, 'a1', 'Todo aclarado').ok);
  assert.strictEqual(c.status, 'resuelta'); assert.strictEqual(c.resolvedBy, 'a1'); assert(c.resolvedAt); assert(!OC.isOpen(c));
  assert(!OC.resolve(S, c.id, 'a1', '').ok); assert(OC.reopen(S, c.id, 'a1', 'Nueva duda').ok); assert.strictEqual(c.status, 'abierta');
});
t('E8b mensaje nuevo en conversación resuelta: regla reabrir o nueva conversación conservando historial', () => {
  let S = fresh(); const c = conv(S, 12); assert.strictEqual(c.status, 'resuelta');
  OC.receiveMessage(S, c.id, 'Hola, otra consulta'); assert.strictEqual(OC.getConv(S, c.id).status, 'abierta'); assert(OC.getConv(S, c.id).messages.length > 5);
  S = fresh(); S.settings.automations.reopenRule = 'new'; const c2 = conv(S, 12); const n = S.conversations.length;
  OC.receiveMessage(S, c2.id, 'Hola, otra consulta'); assert.strictEqual(S.conversations.length, n + 1);
  assert.strictEqual(OC.getConv(S, c2.id).status, 'resuelta'); assert(OC.getConv(S, c2.id).messages.length > 3);
});
t('E9 notificaciones: asignación, mención, y preferencias', () => {
  const S = fresh(), c = conv(S, 5); const ag = c.agentId; const before = S.notifications.filter(n => n.userId === ag).length;
  const other = ag === 'a3' ? 'a4' : 'a3'; OC.assign(S, c.id, other, 'a11', ''); assert(S.notifications.some(n => n.userId === other && n.type === 'asignacion'));
  const r = OC.addNote(S, c.id, 'a11', 'Revisar con @Paula Romero y @Guerald'); assert.deepStrictEqual(r.mentions.sort(), ['a1', 'a2']);
  assert(S.notifications.some(n => n.userId === 'a2' && n.type === 'mencion'));
  S.prefs.a1 = { mencion: false }; const n0 = S.notifications.filter(n => n.userId === 'a1').length; OC.addNote(S, c.id, 'a11', '@Guerald hola'); assert.strictEqual(S.notifications.filter(n => n.userId === 'a1').length, n0);
});
t('E9b SLA vencido genera notificación una sola vez', () => {
  const S = fresh(); const n = OC.checkSla(S, Date.now() + 3 * OC.HOUR); assert(n > 0); assert.strictEqual(OC.checkSla(S, Date.now() + 3 * OC.HOUR), 0);
  assert(S.notifications.some(x => x.type === 'sla'));
});

console.log('IA, humano y notas');
t('cuando un humano responde, la IA se pausa y no contradice', () => {
  const S = fresh(), c = conv(S, 10); assert.strictEqual(c.aiState, 'humano_activo');
  const nAi = c.messages.filter(m => m.type === 'ai').length; OC.receiveMessage(S, c.id, 'Tengo mareos'); assert.strictEqual(c.messages.filter(m => m.type === 'ai').length, nAi);
});
t('con humano activo, una señal de alarma igualmente sube a Crítico y notifica', () => {
  const S = fresh(), c = conv(S, 10); OC.receiveMessage(S, c.id, 'Ahora tengo fiebre de 39 y escalofríos'); assert.strictEqual(c.priority, 'Crítico');
  assert(S.notifications.some(n => n.type === 'critico' && n.convId === c.id));
});
t('notas privadas no se mezclan con mensajes al paciente', () => {
  const S = fresh(), c = conv(S, 10); OC.addNote(S, c.id, 'a5', 'Nota interna'); const m = last(c, 'note'); assert(m && m.text === 'Nota interna'); assert(!c.messages.some(x => x.type === 'agent' && x.text === 'Nota interna'));
});
t('seguimiento de dolor: intensidad ≥7 escala a humano', () => {
  const S = fresh(), c = conv(S, 7); assert.strictEqual(c.priority, 'Escalar'); assert(c.symptoms.some(s => s.includes('8/10')));
});
t('roles: administrador no responde pacientes ni ve información clínica', () => {
  const S = fresh(), c = conv(S, 2); assert(!OC.sendAgentMessage(S, c.id, 'a12', 'hola').ok); assert(!OC.viewClinical(S, 'p2', 'a12').ok);
  assert(OC.viewClinical(S, 'p2', 'a1').ok); assert(S.activity.some(a => a.action === 'auditoria'));
});
t('validaciones: mensaje vacío, etiquetas duplicadas y correo', () => {
  const S = fresh(), c = conv(S, 2); assert(!OC.sendAgentMessage(S, c.id, 'a1', '   ').ok);
  assert(!OC.createTag(S, 'Fiebre', 'clinica', '#f00', 'a1').ok); assert(OC.createTag(S, 'Nueva etiqueta', 'operativa', '#f00', 'a1').ok);
  assert(!OC.savePatient(S, 'p1', { email: 'nada' }, 'a1').ok); assert(!OC.deleteTag(S, 'tg_fiebre', 'a1').ok); assert(OC.deleteTag(S, 'tg_fiebre', 'a11').ok);
});

console.log('WhatsApp (adaptador)');
t('webhook: mensaje entrante crea mensaje y evita duplicados', () => {
  const S = fresh(), P = OC.getPatient(S, 'p2');
  const payload = { entry: [{ changes: [{ value: { contacts: [{ wa_id: '57' + P.phone.replace(/\D/g, '').slice(-10), profile: { name: P.name } }], messages: [{ id: 'wamid.AAA', from: '57' + P.phone.replace(/\D/g, '').slice(-10), timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: '¿Qué debo llevar a mi consulta?' } }] } }] }] };
  const a = OC.ingestWebhook(S, payload); assert.strictEqual(a.messages, 1); const b = OC.ingestWebhook(S, payload); assert.strictEqual(b.duplicates, 1); assert.strictEqual(b.messages, 0);
});
t('webhook: número desconocido crea contacto sin identificar sin asignar a una especialidad', () => {
  const S = fresh(); const r = OC.ingestWebhook(S, { entry: [{ changes: [{ value: { messages: [{ id: 'wamid.ZZZ', from: '573001112233', timestamp: '1700000000', type: 'text', text: { body: 'Hola' } }] } }] }] });
  assert.strictEqual(r.created, 1); const p = S.patients.slice(-1)[0]; assert(p.unidentified); assert.strictEqual(OC.getConv(S, S.conversations.slice(-1)[0].id).teamId, null);
});
t('webhook: estados de entrega actualizan el mensaje enviado', () => {
  const S = fresh(), c = conv(S, 2); OC.sendAgentMessage(S, c.id, 'a1', 'Hola'); const m = last(c, 'agent'); m.waId = 'wamid.OUT1';
  const r = OC.ingestWebhook(S, { entry: [{ changes: [{ value: { statuses: [{ id: 'wamid.OUT1', status: 'read', timestamp: '1700000000', recipient_id: '57' }] } }] }] });
  assert.strictEqual(r.statuses, 1); assert.strictEqual(m.status, 'read');
});

console.log(`\n${pass} pruebas correctas, ${failN} con fallos`);
process.exit(failN ? 1 : 0);
