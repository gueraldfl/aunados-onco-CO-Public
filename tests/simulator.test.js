// Pruebas del simulador de conversaciones con IA. Ejecutar: node tests/simulator.test.js
const assert = require('assert'), Sim = require('../simulator.js');
let ok = 0, bad = 0;
const t = (name, fn) => { try { fn(); ok++; console.log('  ✓ ' + name); } catch (e) { bad++; console.log('  ✗ ' + name + '\n     ' + (e.message || e).split('\n')[0]); } };
const NOW = () => 1700000000000;
const ai = r => r.messages.filter(m => m.type === 'ai');
const questions = r => ai(r).flatMap(m => (m.text.match(/¿[^?]+\?/g) || []));

console.log('Escenarios');
t('Chat 1 Isabel: resuelta por IA, sin derivación, sin alarmas', () => {
  const S = Sim.newState(), r = Sim.runToEnd(S, 'sim_isabel', NOW);
  assert.equal(r.status, 'done'); assert.equal(r.outcome, 'resuelta'); assert.equal(r.escalation, null); assert.equal(r.assignment, null);
  assert.equal(ai(r).length, 4); assert.ok(/Hola, Isabel/.test(ai(r)[0].text)); assert.ok(/constantes desde ayer o aparecen por momentos/.test(ai(r)[0].text));
  assert.ok(r.result.actions.length >= 5); assert.equal(r.result.label, 'Resuelta por IA'); assert.ok(r.result.summary.datos.some(x => /36,6/.test(x)));
});
t('Chat 2 Carlos: cita registrada sin inventar, luego deriva a enfermería de próstata (Escalar)', () => {
  const S = Sim.newState(), r = Sim.runToEnd(S, 'sim_carlos', NOW);
  assert.ok(/martes 16 de diciembre, 9:30 a\. m\./.test(ai(r)[0].text)); assert.equal(r.outcome, 'derivada'); assert.equal(r.priority, 'Escalar');
  assert.equal(r.assignment.name, 'Enf. Lucía Paredes'); assert.ok(/próstata/.test(r.assignment.team));
  assert.ok(r.result.summary.motivo.toLowerCase().includes('urinari')); assert.ok(r.timings.detect > 0 && r.timings.deriv >= r.timings.detect);
});
t('Chat 3 María: señal de alarma inmediata, Crítico, la IA deja de preguntar', () => {
  const S = Sim.newState(), r = Sim.runToEnd(S, 'sim_maria', NOW);
  assert.equal(r.outcome, 'derivada'); assert.equal(r.priority, 'Crítico'); assert.equal(ai(r).length, 1);
  assert.ok(/emergencias/.test(ai(r)[0].text)); assert.ok(!/¿/.test(ai(r)[0].text), 'no debe hacer preguntas en una alarma');
  assert.ok(r.messages.some(m => m.type === 'summary')); assert.ok(r.notifications.length === 3 && r.notifications.every(n => n.simulated));
  assert.ok(r.messages.some(m => m.type === 'event' && /pausa/.test(m.text)));
  assert.ok(r.timings.detect < 6000, 'detección rápida');
});
t('Chat 4 Roberto: contenido aprobado y resuelta por IA', () => {
  const S = Sim.newState(), r = Sim.runToEnd(S, 'sim_roberto', NOW);
  assert.equal(r.outcome, 'resuelta'); assert.ok(/aprobada/.test(ai(r)[1].text)); assert.ok(/comidas pequeñas/.test(ai(r)[1].text)); assert.equal(r.escalation, null);
});
t('Los desenlaces son distintos (2 resueltas, 2 derivadas)', () => {
  const S = Sim.newState(); Sim.ORDER.forEach(id => Sim.runToEnd(S, id, NOW));
  assert.deepEqual(Sim.ORDER.map(id => S.runs[id].outcome), ['resuelta', 'derivada', 'derivada', 'resuelta']);
  assert.equal(S.history.length, 4);
});
t('La IA no repite una pregunta ya respondida ni pregunta dos veces lo mismo', () => {
  const S = Sim.newState();
  Sim.ORDER.forEach(id => { const r = Sim.runToEnd(S, id, NOW), q = questions(r); assert.equal(new Set(q).size, q.length, id + ': pregunta repetida ' + q.join(' | ')); });
  const r = S.runs.sim_isabel; assert.ok(!/desde cuándo/i.test(ai(r)[0].text + ai(r)[1].text), 'ya dijo "desde ayer"');
  const c = S.runs.sim_carlos; assert.equal(questions(c).filter(x => /sangre/.test(x)).length, 1);
});
t('Determinismo: dos ejecuciones producen exactamente los mismos textos', () => {
  const a = Sim.newState(), b = Sim.newState();
  Sim.ORDER.forEach(id => { const x = Sim.runToEnd(a, id, NOW), y = Sim.runToEnd(b, id, NOW); assert.deepEqual(x.messages.map(m => m.text || m.data), y.messages.map(m => m.text || m.data)); assert.equal(x.vt, y.vt); });
});
t('Sin tecnicismos de IA ni frases robóticas prohibidas', () => {
  const S = Sim.newState(); Sim.ORDER.forEach(id => Sim.runToEnd(S, id, NOW));
  const all = Sim.ORDER.flatMap(id => ai(S.runs[id]).map(m => m.text)).join('\n');
  assert.ok(!/modelo de inteligencia artificial|como una ia/i.test(all)); assert.ok(!/estoy aquí para ayudarte/i.test(all));
  assert.ok(!/(diagnóstico es|tienes cáncer|seguro que)/i.test(all));
});

console.log('Seguridad y reglas (variantes del paciente)');
const talk = (pid, msgs) => { const ctx = Sim.retrieveContext(pid), mem = Sim.newMem(); return msgs.map(x => Sim.respond(ctx, mem, x)); };
t('Isabel con fiebre 38,6 °C deriva (no se resuelve sola)', () => {
  const o = talk('sim_isabel', ['Tengo náuseas desde ayer', 'Intermitentes', 'Tomo agua bien. Tengo fiebre, 38.6'])[2];
  assert.ok(o.escalate); assert.equal(o.escalate.priority, 'Escalar'); assert.ok(/38,6/.test(o.escalate.reason)); assert.ok(!o.resolve);
});
t('"No tengo fiebre" NO dispara alarma (negación)', () => { const o = talk('sim_isabel', ['No tengo fiebre ni dificultad para respirar, solo náuseas'])[0]; assert.equal(o.risk.level, 'bajo'); assert.equal(o.escalate, null); });
t('Isabel que no tolera líquidos deriva', () => { const o = talk('sim_isabel', ['Náuseas desde ayer', 'constantes', 'No puedo tomar ni agua, sin fiebre'])[2]; assert.ok(o.escalate && /líquidos/i.test(o.escalate.reason)); });
t('Carlos con sangre en la orina deriva como urgente con aviso de emergencias', () => {
  const o = talk('sim_carlos', ['Siento molestias al orinar', 'Hace 2 días, ardor', 'Sí hay sangre, no tengo fiebre, orino poco'])[2];
  assert.ok(o.escalate && o.escalate.priority === 'Escalar'); assert.ok(/emergencias/.test(o.reply));
});
t('Carlos sin datos de cita: no inventa fecha', () => {
  const ctx = Sim.retrieveContext('sim_carlos'); ctx.appointment = null; const o = Sim.respond(ctx, Sim.newMem(), '¿Cuándo es mi próxima cita?');
  assert.ok(!/\d{1,2} de diciembre/.test(o.reply)); assert.ok(o.escalate);
});
t('Roberto con pérdida de 5 kg deriva a su equipo', () => {
  const o = talk('sim_roberto', ['No sé qué puedo comer, poco apetito', 'No tengo náuseas. Hago tres comidas', 'He bajado 5 kilos'])[2];
  assert.ok(o.escalate && o.escalate.priority === 'Normal' && /5 kilos/.test(o.escalate.reason));
});
t('Dolor de pecho y desmayo son críticos desde cualquier flujo', () => {
  assert.equal(talk('sim_roberto', ['Tengo dolor fuerte en el pecho'])[0].escalate.priority, 'Crítico');
  assert.equal(talk('sim_isabel', ['Me desmayé hace un rato'])[0].escalate.priority, 'Crítico');
});
t('Consulta fuera de contenidos aprobados se deriva en vez de inventar', () => {
  const o = talk('sim_isabel', ['Náuseas desde ayer', 'Por momentos', 'Tomo líquidos. Sin fiebre, 36.5 de temperatura', '¿Puedo dejar la quimioterapia?'])[3];
  assert.ok(o.escalate && /fuera de los contenidos/.test(o.escalate.reason));
});

console.log('Selector de modelos (no depende del tipo de cáncer)');
t('Alarma -> reglas de seguridad; datos registrados -> reglas; clínica -> razonamiento; cierre -> ligero', () => {
  assert.equal(Sim.routeModel('seguridad').model, 'reglas'); assert.equal(Sim.routeModel('datos_registrados').model, 'reglas');
  assert.equal(Sim.routeModel('conversacion_clinica').model, 'razonamiento'); assert.equal(Sim.routeModel('cierre').model, 'ligero'); assert.equal(Sim.routeModel('contenido_aprobado').model, 'ligero');
});
t('El mismo tipo de tarea elige el mismo modelo para los cuatro cánceres', () => {
  const S = Sim.newState(); Sim.ORDER.forEach(id => Sim.runToEnd(S, id, NOW));
  const first = id => S.runs[id].messages.length && S.runs[id].route.model;
  assert.equal(S.runs.sim_maria.route.model, 'reglas');
  assert.equal(talk('sim_isabel', ['Tengo náuseas'])[0].route.model, talk('sim_carlos', ['Tengo molestias al orinar'])[0].route.model);
});
t('Un proveedor externo registrado se usa sin cambiar la estructura de mensajes', () => {
  Sim.registerProvider('razonamiento', (ctx, mem, text, draft) => 'RESPUESTA DE PROVEEDOR para ' + ctx.identity.first);
  try { const o = talk('sim_isabel', ['Tengo náuseas desde ayer'])[0]; assert.ok(/^RESPUESTA DE PROVEEDOR para Isabel/.test(o.reply)); const m = o; assert.ok(m.escalate === null); }
  finally { Sim.clearProviders(); Sim.MODELS.razonamiento.enabled = true; }
  assert.ok(!/PROVEEDOR/.test(talk('sim_isabel', ['Tengo náuseas desde ayer'])[0].reply));
});

console.log('Motor de estados, independencia y reinicios');
t('Mismo formato de mensaje que las conversaciones reales', () => {
  const S = Sim.newState(), r = Sim.runToEnd(S, 'sim_isabel', NOW);
  r.messages.forEach(m => { assert.ok(m.id && m.type && typeof m.at === 'number'); assert.ok(['patient', 'ai', 'event', 'summary'].includes(m.type)); });
  assert.ok(r.messages.filter(m => m.type === 'ai').every(m => m.author === 'ia'));
});
t('Las simulaciones no comparten historial ni estado (ejecución intercalada)', () => {
  const S = Sim.newState(); Sim.startRun(S, 'sim_isabel', NOW); Sim.startRun(S, 'sim_maria', NOW);
  for (let i = 0; i < 400; i++) { Sim.tick(S, 'sim_isabel', NOW); Sim.tick(S, 'sim_maria', NOW); }
  const a = S.runs.sim_isabel, b = S.runs.sim_maria;
  assert.equal(a.outcome, 'resuelta'); assert.equal(b.outcome, 'derivada');
  assert.ok(a.messages.every(m => m.id.startsWith('sim_isabel'))); assert.ok(b.messages.every(m => m.id.startsWith('sim_maria')));
  assert.equal(a.priority, 'Resuelto'); assert.equal(b.priority, 'Crítico'); assert.notEqual(a.mem, b.mem);
  assert.equal(S.runs.sim_carlos.status, 'idle'); assert.equal(S.runs.sim_carlos.messages.length, 0);
});
t('Pausar detiene los pasos y reanudar continúa en el mismo punto', () => {
  const S = Sim.newState(); Sim.startRun(S, 'sim_roberto', NOW); for (let i = 0; i < 6; i++) Sim.tick(S, 'sim_roberto', NOW);
  const n = S.runs.sim_roberto.messages.length; Sim.pauseRun(S, 'sim_roberto');
  assert.equal(Sim.tick(S, 'sim_roberto', NOW), null); assert.equal(S.runs.sim_roberto.messages.length, n); assert.equal(Sim.stateOf(S.runs.sim_roberto).key, 'paused');
  Sim.resumeRun(S, 'sim_roberto'); while (Sim.tick(S, 'sim_roberto', NOW));
  assert.equal(S.runs.sim_roberto.outcome, 'resuelta');
  const T = Sim.newState(); Sim.runToEnd(T, 'sim_roberto', NOW); assert.deepEqual(T.runs.sim_roberto.messages.map(m => m.text), S.runs.sim_roberto.messages.map(m => m.text));
});
t('Se puede guardar (JSON) a mitad de la simulación y continuar con el mismo resultado', () => {
  const S = Sim.newState(); Sim.startRun(S, 'sim_carlos', NOW); for (let i = 0; i < 20; i++) Sim.tick(S, 'sim_carlos', NOW);
  const S2 = JSON.parse(JSON.stringify(S)); S2.runs.sim_carlos.status = 'paused'; Sim.resumeRun(S2, 'sim_carlos'); while (Sim.tick(S2, 'sim_carlos', NOW));
  const T = Sim.newState(); Sim.runToEnd(T, 'sim_carlos', NOW);
  assert.deepEqual(S2.runs.sim_carlos.messages.map(m => m.text || m.data), T.runs.sim_carlos.messages.map(m => m.text || m.data));
});
t('Reiniciar una demo la deja como nueva y NO toca las otras', () => {
  const S = Sim.newState(); Sim.ORDER.forEach(id => Sim.runToEnd(S, id, NOW));
  const keep = JSON.stringify(S.runs.sim_isabel);
  Sim.restartRun(S, 'sim_maria'); const r = S.runs.sim_maria, fresh = Sim.newRun('sim_maria');
  ['status', 'outcome', 'messages', 'priority', 'assignment', 'tags', 'escalation', 'notifications', 'result', 'queue', 'turn', 'vt', 'aiState'].forEach(k => assert.deepEqual(r[k], fresh[k], k));
  assert.deepEqual(r.mem, fresh.mem); assert.deepEqual(r.activity, fresh.activity);
  assert.equal(JSON.stringify(S.runs.sim_isabel), keep); assert.equal(S.runs.sim_carlos.outcome, 'derivada');
});
t('Tras reiniciar se puede reproducir de nuevo con el mismo resultado (varias veces)', () => {
  const S = Sim.newState(); let first = null;
  for (let i = 0; i < 4; i++) { const r = Sim.runToEnd(S, 'sim_carlos', NOW); const sig = JSON.stringify(r.messages.map(m => m.text || m.data)) + r.priority + r.outcome; if (first === null) first = sig; assert.equal(sig, first); Sim.restartRun(S, 'sim_carlos'); }
  assert.equal(S.history.length, 4);
});
t('Reiniciar todas deja los 4 escenarios en estado inicial y conserva el historial de ejecuciones', () => {
  const S = Sim.newState(); Sim.ORDER.forEach(id => Sim.runToEnd(S, id, NOW)); const h = S.history.length;
  Sim.restartAll(S);
  Sim.ORDER.forEach(id => { const r = S.runs[id], f = Sim.newRun(id); assert.equal(r.status, 'idle'); assert.equal(r.messages.length, 0); assert.equal(r.priority, null); assert.equal(r.assignment, null); assert.deepEqual(r.tags, []); assert.deepEqual(r.activity, f.activity); assert.equal(Sim.stateOf(r).label, 'Sin iniciar'); });
  assert.equal(S.history.length, h); Sim.clearHistory(S); assert.equal(S.history.length, 0);
});
t('El simulador no usa ni modifica engine.js / conversaciones reales', () => {
  const src = require('fs').readFileSync(__dirname + '/../simulator.js', 'utf8');
  assert.ok(!/require\(['"]\.\/engine|window\.OC\b|localStorage|fetch\(|XMLHttpRequest|Math\.random/.test(src.replace(/\/\*[\s\S]*?\*\//g, '')));
});
t('Estados visibles: Sin iniciar / En conversación / IA procesando / Resuelta / Derivada', () => {
  const S = Sim.newState(); const seen = new Set(); seen.add(Sim.stateOf(S.runs.sim_isabel).label);
  Sim.startRun(S, 'sim_isabel', NOW); let st; while ((st = Sim.tick(S, 'sim_isabel', NOW))) seen.add(Sim.stateOf(S.runs.sim_isabel).label);
  Sim.runToEnd(S, 'sim_maria', NOW); seen.add(Sim.stateOf(S.runs.sim_maria).label);
  ['Sin iniciar', 'En conversación', 'IA procesando', 'Resuelta por IA', 'Derivada a especialista'].forEach(x => assert.ok(seen.has(x), 'falta ' + x));
});
t('Panel de actividad: elementos esperados y alerta solo cuando hay derivación', () => {
  const S = Sim.newState(); const a = Sim.runToEnd(S, 'sim_isabel', NOW), m = Sim.runToEnd(S, 'sim_maria', NOW);
  assert.ok(!a.activity.some(x => x.alert)); assert.ok(a.activity.every(x => x.state === 'done'));
  assert.deepEqual(m.activity.filter(x => x.alert).map(x => x.label), ['Señal de alerta identificada', 'Escalamiento activado', 'Equipo identificado', 'Especialista asignado', 'Notificación enviada']);
  assert.ok(m.activity.filter(x => x.alert).every(x => x.value));
});
console.log('\n' + ok + ' pruebas correctas, ' + bad + ' con fallos'); process.exit(bad ? 1 : 0);
