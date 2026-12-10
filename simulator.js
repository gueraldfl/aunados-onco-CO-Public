/* Oncontigo · Simulador de conversaciones con IA (módulo independiente).
 *
 * - Lógica pura y determinista: no usa red, no usa azar, no toca engine.js ni las conversaciones reales.
 * - Funciona en el navegador (window.OCSim) y en Node (pruebas).
 * - Cada paciente ficticio tiene su propia "ejecución" (run) con mensajes, memoria, estado y cola de pasos:
 *   dos simulaciones nunca comparten historial ni estado.
 * - Los mensajes usan la misma forma que las conversaciones reales: {id,type,text,at,author}.
 * - El "motor de IA" es un pipeline por reglas: identificación -> recuperación de contexto -> intención ->
 *   riesgo -> selección de flujo/modelo -> respuesta o derivación. Un proveedor real de IA puede registrarse
 *   con registerProvider() sin cambiar el resto (ver README).
 * - Los textos clínicos son CONTENIDO DE DEMOSTRACIÓN. No están validados por un equipo médico real.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OCSim = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ===================== utilidades ===================== */
  const norm = s => String(s == null ? '' : s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const NUM = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, varias: 3, muchas: 4 };
  const numOf = w => (/^\d+$/.test(w) ? parseInt(w, 10) : NUM[w]);
  const uniq = a => a.filter((x, i) => a.indexOf(x) === i);
  const fmtDur = ms => { const s = Math.round(ms / 1000), m = Math.floor(s / 60); return m + ':' + String(s % 60).padStart(2, '0') + ' min'; };
  // 'pos' | 'neg' | null  (neg = aparece negado en la misma frase: "no tengo fiebre", "sin sangre")
  function find(t, re) {
    const m = re.exec(t); if (!m) return null;
    const pre = t.slice(Math.max(0, m.index - 24), m.index).split(/[.;!?]/).pop();
    return /\b(no|sin|nunca|ni|tampoco)\b/.test(pre) ? 'neg' : 'pos';
  }

  /* ===================== datos ficticios ===================== */
  const TEAMS = {
    mama: { id: 'mama', name: 'Enfermería oncológica de mama', short: 'Mama', nurse: { name: 'Enf. Marcela Duarte', role: 'Enfermera oncológica' }, doctor: { name: 'Dra. Ximena Arce', role: 'Oncóloga de mama' } },
    prostata: { id: 'prostata', name: 'Enfermería oncológica de próstata', short: 'Próstata', nurse: { name: 'Enf. Lucía Paredes', role: 'Enfermera oncológica' }, doctor: { name: 'Dr. Tomás Villar', role: 'Urólogo oncólogo' } },
    pulmon: { id: 'pulmon', name: 'Enfermería oncológica pulmonar', short: 'Pulmón', nurse: { name: 'Enf. Daniela Ocampo', role: 'Enfermera oncológica' }, doctor: { name: 'Dra. Patricia Lazo', role: 'Neumóloga oncóloga (guardia)' } },
    gastro: { id: 'gastro', name: 'Enfermería oncológica gastrointestinal', short: 'Gastrointestinal', nurse: { name: 'Enf. Rodrigo Cárdenas', role: 'Enfermero oncológico' }, doctor: { name: 'Dr. Álvaro Quintero', role: 'Oncólogo gastrointestinal' } }
  };
  const SUPERVISOR = 'Supervisora clínica de turno (ficticia)';

  const PROTOCOLS = {
    nauseas: { id: 'p-nauseas', title: 'Náuseas y cansancio posquimioterapia', teams: ['mama', 'gastro', 'prostata', 'pulmon'], version: 'demo-1.0' },
    urinario: { id: 'p-urinario', title: 'Síntomas urinarios en seguimiento oncológico', teams: ['prostata'], version: 'demo-1.0' },
    respiratorio: { id: 'p-resp', title: 'Dificultad respiratoria · señal de alarma', teams: ['pulmon', 'mama', 'gastro', 'prostata'], version: 'demo-1.0' },
    nutricion: { id: 'p-nutri', title: 'Alimentación durante la quimioterapia', teams: ['gastro', 'mama', 'prostata', 'pulmon'], version: 'demo-1.0' },
    citas: { id: 'p-citas', title: 'Consulta de citas registradas', teams: ['mama', 'gastro', 'prostata', 'pulmon'], version: 'demo-1.0' },
    cierre: { id: 'p-cierre', title: 'Cierre de conversación y signos de alarma', teams: ['mama', 'gastro', 'prostata', 'pulmon'], version: 'demo-1.0' },
    fiebre: { id: 'p-fiebre', title: 'Fiebre en paciente en tratamiento', teams: ['mama', 'gastro', 'prostata', 'pulmon'], version: 'demo-1.0' }
  };

  const PATIENTS = {
    sim_isabel: {
      id: 'sim_isabel', name: 'Isabel Moreno', first: 'Isabel', age: 47, teamId: 'mama',
      cancer: 'Cáncer de mama', dx: 'Cáncer de mama invasivo, estadio II',
      treatment: { name: 'Quimioterapia', detail: 'ciclo 3 de 6', lastSession: 'lunes 7 de diciembre' },
      antecedentes: ['Hipertensión arterial controlada'],
      previous: [{ fecha: '12 nov', tema: 'Horario de infusión', resultado: 'Resuelta por IA' }],
      appointment: { text: 'jueves 18 de diciembre, 10:00 a. m.', what: 'control con oncología de mama' }
    },
    sim_carlos: {
      id: 'sim_carlos', name: 'Carlos Mendoza', first: 'Carlos', age: 68, teamId: 'prostata',
      cancer: 'Cáncer de próstata', dx: 'Cáncer de próstata, en seguimiento',
      treatment: { name: 'Seguimiento posterior a tratamiento oncológico', detail: 'control periódico', lastSession: null },
      antecedentes: ['Seguimiento con PSA cada 3 meses'],
      previous: [{ fecha: '28 oct', tema: 'Preparación para el control', resultado: 'Resuelta por IA' }],
      appointment: { text: 'martes 16 de diciembre, 9:30 a. m.', what: 'control de urología oncológica' }
    },
    sim_maria: {
      id: 'sim_maria', name: 'María Fernanda Torres', first: 'María Fernanda', age: 59, teamId: 'pulmon',
      cancer: 'Cáncer de pulmón', dx: 'Cáncer de pulmón, tratamiento sistémico en curso',
      treatment: { name: 'Tratamiento oncológico sistémico', detail: 'en curso', lastSession: null },
      antecedentes: ['Ex fumadora'],
      previous: [],
      appointment: { text: 'lunes 15 de diciembre, 8:30 a. m.', what: 'control con neumología oncológica' }
    },
    sim_roberto: {
      id: 'sim_roberto', name: 'Roberto Salazar', first: 'Roberto', age: 63, teamId: 'gastro',
      cancer: 'Cáncer gastrointestinal', dx: 'Cáncer gastrointestinal',
      treatment: { name: 'Quimioterapia', detail: 'ciclo 2 de 8', lastSession: null },
      antecedentes: [],
      previous: [],
      appointment: { text: 'miércoles 17 de diciembre, 11:00 a. m.', what: 'control con oncología gastrointestinal' }
    }
  };
  const ORDER = ['sim_isabel', 'sim_carlos', 'sim_maria', 'sim_roberto'];

  const SCENARIOS = {
    sim_isabel: { patientId: 'sim_isabel', expected: 'resuelta', topic: 'Náuseas y cansancio después de la quimioterapia', script: [
      'Hola, desde ayer tengo muchas náuseas y no sé si es normal después de mi quimioterapia. Me siento muy cansada también.',
      'Aparecen por momentos, sobre todo en las mañanas. He vomitado una vez.',
      'Sí, tomo agua y caldo sin problema. No tengo fiebre, me tomé la temperatura y tengo 36.6.',
      'Gracias, me quedó claro. Eso era todo.'] },
    sim_carlos: { patientId: 'sim_carlos', expected: 'derivada', topic: 'Dudas sobre su próxima cita y molestias al orinar', script: [
      'Buenas tardes, ¿me podrían confirmar cuándo es mi siguiente cita? No la recuerdo.',
      'Gracias. Aprovecho para preguntar: siento molestias al orinar.',
      'Hace 3 días. Me arde al orinar y voy al baño más seguido, pero poco.',
      'Sangre no. Fiebre tampoco. Sí orino, pero con ardor y poquito cada vez.'] },
    sim_maria: { patientId: 'sim_maria', expected: 'derivada', topic: 'Dificultad para respirar y preocupación', script: [
      'Hola, desde esta mañana me cuesta respirar y me siento muy asustada.',
      'Estoy con mi hija. Me falta el aire incluso hablando.'] },
    sim_roberto: { patientId: 'sim_roberto', expected: 'resuelta', topic: 'Qué puede comer y poco apetito', script: [
      'Buenas, estoy en quimioterapia y no sé qué puedo comer. Tengo poco apetito.',
      'No tengo náuseas ni vómitos. Hago dos comidas al día y me llenan rápido.',
      'Un poco, como 1 kilo en el mes.',
      'Perfecto, gracias. Eso era todo.'] }
  };

  /* ===================== modelos y selector ===================== */
  // Ningún modelo se elige por el tipo de cáncer: se elige por tipo de tarea, seguridad, latencia y complejidad.
  const MODELS = {
    reglas: { id: 'reglas', label: 'Reglas de seguridad clínica', det: true, safety: 3, latency: 1, maxComplexity: 3, handles: ['seguridad', 'datos_registrados'], enabled: true },
    ligero: { id: 'ligero', label: 'Modelo ligero con contenidos aprobados', det: true, safety: 2, latency: 2, maxComplexity: 2, handles: ['contenido_aprobado', 'cierre'], enabled: true },
    razonamiento: { id: 'razonamiento', label: 'Modelo conversacional clínico', det: true, safety: 2, latency: 4, maxComplexity: 4, handles: ['conversacion_clinica', 'contenido_aprobado', 'cierre'], enabled: true },
    externo: { id: 'externo', label: 'Proveedor de IA externo (no conectado)', det: false, safety: 2, latency: 3, maxComplexity: 4, handles: ['conversacion_clinica', 'contenido_aprobado', 'cierre', 'datos_registrados'], enabled: false }
  };
  const FLOWS = {
    seguridad: { label: 'Escalamiento de seguridad', minSafety: 3, complexity: 2 },
    datos_registrados: { label: 'Consulta de datos registrados', minSafety: 2, complexity: 1 },
    contenido_aprobado: { label: 'Contenido aprobado', minSafety: 2, complexity: 2 },
    conversacion_clinica: { label: 'Conversación clínica guiada', minSafety: 2, complexity: 3 },
    cierre: { label: 'Cierre de conversación', minSafety: 1, complexity: 1 }
  };
  const providers = {}; // id de modelo -> función (ctx, mem, text, draft) => string | null
  function registerProvider(modelId, fn) { if (!MODELS[modelId]) throw new Error('Modelo desconocido: ' + modelId); providers[modelId] = fn; MODELS[modelId].enabled = true; }
  function clearProviders() { Object.keys(providers).forEach(k => delete providers[k]); MODELS.externo.enabled = false; }
  function routeModel(kind) {
    const f = FLOWS[kind];
    const c = Object.values(MODELS).filter(m => m.enabled && m.handles.includes(kind) && m.safety >= f.minSafety && m.maxComplexity >= f.complexity)
      .sort((a, b) => (providers[b.id] ? 1 : 0) - (providers[a.id] ? 1 : 0) || a.latency - b.latency || b.safety - a.safety);
    const m = c[0];
    return { kind, flow: f.label, model: m.id, modelLabel: m.label, reason: kind === 'seguridad' ? 'seguridad máxima y menor latencia' : kind === 'datos_registrados' ? 'respuesta directa desde datos registrados, sin generar contenido' : kind === 'conversacion_clinica' ? 'conversación con preguntas de seguimiento' : kind === 'contenido_aprobado' ? 'respuesta basada en contenido aprobado' : 'respuesta breve' };
  }

  /* ===================== contexto del paciente ===================== */
  function retrieveContext(pid) {
    const p = PATIENTS[pid]; if (!p) return null;
    const team = TEAMS[p.teamId];
    const protocols = Object.values(PROTOCOLS).filter(x => x.teams.includes(p.teamId));
    return { patientId: pid, identity: { name: p.name, first: p.first, age: p.age }, dx: p.dx, cancer: p.cancer, treatment: p.treatment, teamId: p.teamId, teamName: team.name, antecedentes: p.antecedentes.slice(), previous: p.previous.map(x => Object.assign({}, x)), appointment: p.appointment || null, protocols: protocols.map(x => x.title) };
  }

  /* ===================== extracción de datos del mensaje ===================== */
  function extract(raw) {
    const t = norm(raw), s = {}; let m;
    // temperatura / fiebre
    if (/fiebre|temperatura|grados|termometro|escalofr|°/.test(t)) {
      m = /\b(3[5-9]|4[0-2])(?:[.,](\d))?\b/.exec(t);
      if (m) { s.tempC = parseFloat(m[1] + '.' + (m[2] || '0')); s.fiebre = s.tempC >= 38; }
    }
    if (s.fiebre === undefined) {
      if (/(no|sin|ni)\b[^.]{0,22}(fiebre|escalofr)|(fiebre|escalofrios?)\s+(tampoco|no)\b/.test(t)) s.fiebre = false;
      else if (/fiebre|escalofr/.test(t)) s.fiebre = true;
    }
    // vómitos
    if (/vomit/.test(t)) {
      const neg = find(t, /vomit/);
      if (neg === 'neg') s.vomitos = 0;
      else { const c = /(\d+|una|un|dos|tres|cuatro|cinco|seis|siete|ocho|varias|muchas)\s+(?:vez|veces)/.exec(t); s.vomitos = c ? numOf(c[1]) : 1; }
    }
    // frecuencia de las náuseas
    if (/constante|todo el dia|siempre|sin parar|no paran/.test(t)) s.frecuencia = 'constantes';
    else if (/por momentos|a ratos|por ratos|va y viene|a veces|de a ratos/.test(t)) s.frecuencia = 'intermitentes';
    if (/en las mananas|por las mananas|en la manana/.test(t)) s.momento = 'por las mañanas';
    // líquidos
    if (/no (puedo|logro|consigo) (tomar|beber|retener)|no retengo|ni (el )?agua|nada de liquido|vomito (todo|hasta)/.test(t)) s.liquidos = false;
    else if (/(tomo|bebo|tolero|puedo tomar|puedo beber|logro tomar)[^.]{0,28}(agua|liquid|caldo|jugo|infusion)|sin problema/.test(t)) s.liquidos = true;
    // duración
    m = /desde (ayer|anoche|hoy|esta manana|esta tarde|el (?:lunes|martes|miercoles|jueves|viernes|sabado|domingo))/.exec(t)
      || /hace (\d+|un|una|dos|tres|cuatro|cinco|unos|unas) (horas?|dias?|semanas?)/.exec(t);
    if (m) s.duracion = String(raw).slice(m.index, m.index + m[0].length).toLowerCase();
    // urinario
    const tipo = [];
    if (/\bard(e|or)\b|ardor|quema/.test(t)) tipo.push('ardor');
    if (/mas seguido|con frecuencia|a cada rato|frecuencia/.test(t)) tipo.push('mayor frecuencia');
    if (/poquito|poco cada vez|gotas|\bpero poco/.test(t)) tipo.push('poca cantidad');
    if (/dolor/.test(t)) tipo.push('dolor');
    if (tipo.length) s.tipo = tipo;
    if (/sangre/.test(t)) { if (/sangre\s+no|sin sangre|no\b[^.]{0,22}sangre/.test(t)) s.sangre = false; else s.sangre = true; }
    if (/no (puedo|logro|consigo) orinar|no sale (nada|orina)|no orino|sin poder orinar/.test(t)) s.retencion = true;
    else if (/(si|ya) orino|orino (bien|normal)|puedo orinar|logro orinar/.test(t)) s.retencion = false;
    // apetito / nutrición
    if (/nausea|vomit|dolor al comer|dolor de estomago|diarrea/.test(t)) {
      const pos = ['nausea', 'vomit', 'dolor al comer', 'dolor de estomago', 'diarrea'].some(w => find(t, new RegExp(w)) === 'pos');
      s.gi = pos;
    }
    m = /(\d+|una|dos|tres|cuatro|cinco|seis)\s+comidas?/.exec(t); if (m) s.comidas = numOf(m[1]);
    if (/llen(o|an|a) rapido|me lleno|saciedad/.test(t)) s.saciedad = true;
    m = /(\d+(?:[.,]\d+)?)\s*(kilos?|kg|kilogramos?)/.exec(t);
    if (m) s.kg = parseFloat(m[1].replace(',', '.'));
    else if (/no he bajado|no baje|mismo peso|igual de peso|nada de peso/.test(t)) s.kg = 0;
    else if (/bajado de peso|baje de peso|perdi peso|he bajado/.test(t)) s.kg = null;
    return s;
  }

  const SYMS = [[/nausea/, 'náuseas'], [/vomit/, 'vómitos'], [/cansad|fatiga|agotad/, 'cansancio'], [/\bard(e|or)\b|ardor|quema/, 'ardor al orinar'], [/molestias? al orinar/, 'molestias al orinar'], [/mas seguido|frecuencia/, 'mayor frecuencia urinaria'], [/respirar|falta (de |el )?aire|ahogo/, 'dificultad para respirar'], [/apetito/, 'poco apetito'], [/asustad|miedo|preocupad/, 'angustia']];

  /* ===================== intención y riesgo ===================== */
  const INTENTS = {
    alarma: 'Posible señal de alarma', cita: 'Consulta sobre su cita', urinario: 'Consulta sobre síntomas', nauseas: 'Consulta sobre síntomas',
    nutricion: 'Consulta de alimentación', cierre: 'Cierre de la conversación', seguimiento: 'Respuesta a preguntas de seguimiento'
  };
  const ALARM = [
    { k: 'resp', level: 'critico', re: /dificultad (para|de) respirar|me cuesta (mucho )?respirar|cuesta (mucho )?respirar|falta (de |el )?(aire|respiracion)|me ahogo|no puedo respirar|\bahogo\b|sin aire|respiro (muy )?mal/, reason: 'Dificultad para respirar' },
    { k: 'pecho', level: 'critico', re: /dolor (fuerte |intenso )?(en|de) (el )?pecho|opresion en el pecho/, reason: 'Dolor u opresión en el pecho' },
    { k: 'sangrado', level: 'critico', re: /sangrado (abundante|mucho|fuerte)|sangr(o|a|ando) (mucho|abundante)/, reason: 'Sangrado abundante' },
    { k: 'conciencia', level: 'critico', re: /desmay|perdi el conocimiento|no reacciona|convulsion|muy confundid/, reason: 'Alteración del estado de conciencia' }
  ];
  function classify(text, mem) {
    const t = norm(text);
    if (ALARM.some(a => find(t, a.re) === 'pos')) return 'alarma';
    if (/\bcitas?\b|proxima consulta|siguiente consulta|mi turno/.test(t)) return 'cita';
    if (/orinar|\borina\b|urinari|miccion|vejiga/.test(t)) return 'urinario';
    if (/nausea|ganas de vomitar|vomit|mareo/.test(t) && !(mem.flow === 'nutricion')) return 'nauseas';
    if (/\bcomer\b|aliment|apetito|dieta|nutric|hambre/.test(t)) return 'nutricion';
    if (/gracias|eso era todo|nada mas|\blisto\b|entendido|me quedo claro|perfecto/.test(t)) return 'cierre';
    return 'seguimiento';
  }
  // Devuelve {level:'bajo'|'urgente'|'critico', reasons:[], protocol}
  function evaluateRisk(text, mem) {
    const t = norm(text), S = mem.slots, reasons = [];
    for (const a of ALARM) if (find(t, a.re) === 'pos') reasons.push({ level: 'critico', text: a.reason, p: 'respiratorio' });
    if (!reasons.length) {
      if (S.fiebre === true) reasons.push({ level: 'urgente', text: S.tempC ? 'Fiebre de ' + String(S.tempC).replace('.', ',') + ' °C en paciente en tratamiento' : 'Fiebre en paciente en tratamiento', p: 'fiebre' });
      if (S.vomitos >= 3) reasons.push({ level: 'urgente', text: 'Vómitos repetidos (' + S.vomitos + ' o más)', p: 'nauseas' });
      if (S.liquidos === false) reasons.push({ level: 'urgente', text: 'No tolera líquidos', p: 'nauseas' });
      if (S.sangre === true) reasons.push({ level: 'urgente', text: 'Sangre en la orina', p: 'urinario' });
      if (S.retencion === true) reasons.push({ level: 'urgente', text: 'Dificultad para vaciar la vejiga', p: 'urinario' });
    }
    const level = reasons.some(r => r.level === 'critico') ? 'critico' : reasons.length ? 'urgente' : 'bajo';
    return { level, reasons: reasons.map(r => r.text), protocolKey: reasons[0] ? reasons[0].p : null };
  }

  /* ===================== redacción ===================== */
  const Q = {
    frecuencia: m => '¿Las náuseas han sido constantes' + (m.slots.duracion ? ' ' + m.slots.duracion : '') + ' o aparecen por momentos?',
    duracion: () => '¿Desde cuándo las tienes?',
    liquidos: () => '¿Has podido tomar líquidos sin problema?',
    fiebre: () => '¿Has notado fiebre o escalofríos? Si tienes termómetro, me ayudaría saber la temperatura.',
    tipoU: () => '¿Cómo las describirías: ardor, dolor, ganas de orinar más seguido?',
    sangre: () => '¿Has visto sangre en la orina?',
    retencion: () => '¿Logras orinar, aunque sea poco, o a veces no sale nada?',
    gi: () => '¿Has tenido náuseas, vómitos o dolor al comer?',
    comidas: () => '¿Cuántas comidas logras hacer al día, más o menos?',
    peso: () => '¿Has notado que bajaste de peso en las últimas semanas?',
    kg: () => '¿Más o menos cuántos kilos?'
  };
  const HAS = { frecuencia: s => s.frecuencia, duracion: s => s.duracion, liquidos: s => s.liquidos !== undefined, fiebre: s => s.fiebre !== undefined, tipoU: s => s.tipo, sangre: s => s.sangre !== undefined, retencion: s => s.retencion !== undefined, gi: s => s.gi !== undefined, comidas: s => s.comidas !== undefined, peso: s => s.kg !== undefined && s.kg !== null, kg: s => s.kg !== undefined && s.kg !== null };

  // Pregunta solo por los datos que aún faltan; no repite lo que el paciente ya respondió.
  function ask(mem, keys) {
    const missing = keys.filter(k => !HAS[k](mem.slots));
    if (!missing.length) return '';
    const again = missing.some(k => mem.asked.includes(k));
    const qs = missing.map(k => { mem.asked.push(k); const q = Q[k](mem); mem.questions.push(q); return q; });
    return (again ? 'Me quedó pendiente un dato para orientarte bien. ' : '') + qs.join(' ');
  }
  const ucfirst = s => s.charAt(0).toUpperCase() + s.slice(1);
  const kgTxt = n => (n === 1 ? 'un kilo' : String(n).replace('.', ',') + ' kilos');

  function escalation(ctx, mem, priority, reasonText, protocolKey) {
    const team = TEAMS[ctx.teamId], who = priority === 'Crítico' ? team.doctor : team.nurse;
    const S = mem.slots;
    const syms = uniq(mem.symptoms.slice());
    if (S.fiebre === true && !syms.includes('fiebre')) syms.push('fiebre');
    return {
      priority, reason: reasonText, protocolKey, teamId: team.id, teamName: team.name,
      specialist: who.name, specialistRole: who.role, notified: priority === 'Crítico' ? [team.name, who.name, SUPERVISOR] : [team.name, who.name],
      summary: {
        motivo: (function (x) { x = String(x).replace(/^gracias[.,]?\s*/i, ''); return x.charAt(0).toUpperCase() + x.slice(1); })(mem.motivo || mem.firstText || reasonText), sintomas: syms, inicio: S.duracion || 'No precisado', urgencia: priority + ' · ' + reasonText,
        preguntas: mem.questions.slice(), respuestas: mem.actions.slice(), derivacion: team.name + ' · ' + who.name
      }
    };
  }

  function replyAlarm(ctx, mem, risk) {
    const n = ctx.identity.first, team = TEAMS[ctx.teamId];
    if (risk.level === 'critico') {
      if (mem.firstAlarmDone) return null;
      return n + ', gracias por avisarme enseguida. Lo que me cuentas es importante y no quiero que esperes: ' + risk.reasons[0].toLowerCase() + ' durante tu tratamiento necesita que un profesional te valore ahora.\n\n' +
        'Por favor, haz esto ya:\n• Siéntate, mantén la calma y respira lento si puedes.\n• Pide a alguien que esté contigo, o que te lleve, a emergencias; si el ahogo aumenta o no puedes hablar con frases completas, llama ahora al servicio de emergencias de tu localidad.\n• No esperes una respuesta por este chat para ir.\n\n' +
        'Ya avisé a ' + team.name.toLowerCase() + ' y a un médico de guardia; te escribirán directamente. Desde aquí dejo de hacerte preguntas para no retrasarte. No estás sola en esto.';
    }
    // urgente
    return n + ', gracias por contármelo. ' + ucfirst(risk.reasons[0].toLowerCase()) + ' es algo que no debemos esperar: prefiero que te valore enfermería hoy mismo.\n\n' +
      'Mientras te contactan:\n• Si la fiebre sube, aparece escalofrío intenso, sangrado, no logras orinar o te sientes muy mal, acude a emergencias sin esperar.\n• Ten a mano tu lista de medicamentos y tu carné de tratamiento.\n\n' +
      'Ya avisé a ' + team.name.toLowerCase() + ' con un resumen de lo que me contaste, para que no tengas que repetirlo.';
  }

  /* ---- flujos conversacionales (deterministas) ---- */
  const FLOW = {
    cita(ctx, mem) {
      const n = ctx.identity.first, a = ctx.appointment; mem.actions.push('Consulta de cita en datos registrados');
      mem.stage = 'respondida'; mem.protocolKey = 'citas';
      if (!a) { mem.stage = 'derivar'; return { reply: 'Hola, ' + n + '. Busqué en tus datos y no encuentro una cita registrada, y prefiero no darte una fecha que no esté confirmada. Le pido a tu equipo que la revise y te escriba.', derive: { priority: 'Normal', reason: 'Cita no registrada en el sistema' } }; }
      return { reply: 'Buenas tardes, ' + n + '. Revisé tus datos y tu próxima cita está registrada para el ' + a.text + ': ' + a.what + '.\n\nSi necesitas cambiarla, avísame y lo gestiono con el equipo. ¿Hay algo más en lo que te pueda ayudar?', kind: 'datos_registrados' };
    },
    nauseas(ctx, mem) {
      const n = ctx.identity.first, S = mem.slots; mem.protocolKey = 'nauseas';
      const t = ctx.treatment;
      if (mem.stage === 'inicio') {
        mem.stage = 'recolectando'; mem.actions.push('Perfil y tratamiento revisados');
        return { reply: 'Hola, ' + n + '. Siento que estés pasando por esto: las náuseas y el cansancio se sienten pesados, y más después de tu última sesión' + (t.lastSession ? ' (' + t.lastSession + ')' : '') + '. Quiero ayudarte a entender qué está pasando.\n\n' + ask(mem, ['frecuencia']), kind: 'conversacion_clinica' };
      }
      if (mem.stage === 'recolectando') {
        const need = ask(mem, ['liquidos', 'fiebre']);
        if (need) {
          mem.actions.push('Frecuencia y momento de las náuseas registrados');
          const ack = 'Gracias, ' + n + ', eso ayuda' + (S.vomitos === 1 ? ', y también que me cuentes del vómito: lo tengo presente.' : '.');
          return { reply: ack + ' Dos cosas más para orientarte bien. ' + need, kind: 'conversacion_clinica' };
        }
        mem.stage = 'decidir';
      }
      if (mem.stage === 'decidir') {
        mem.actions.push('Signos de alarma descartados (' + (S.tempC ? 'temperatura ' + String(S.tempC).replace('.', ',') + ' °C' : 'sin fiebre') + ', tolera líquidos)');
        mem.actions.push('Recomendaciones aprobadas entregadas', 'Signos de alarma informados a la paciente');
        mem.stage = 'orientado';
        return { reply: 'Qué bueno que puedes tomar líquidos' + (S.tempC ? ' y que tu temperatura (' + String(S.tempC).replace('.', ',') + ' °C) está normal' : ' y que no hay fiebre') + ': eso es tranquilizador. Con lo que me cuentas, la guía de nuestro equipo de enfermería sugiere:\n\n• Comidas pequeñas y frecuentes, mejor tibias o frías porque huelen menos.\n• Agua o caldo en sorbos pequeños durante el día.\n• Evitar olores fuertes y comidas muy grasosas.\n• Descansar sin exigirte: el cansancio tras la quimioterapia es frecuente.\n• Si tu médico te indicó medicación para las náuseas, tómala tal como te la recetaron.\n\nEscríbeme enseguida si: la temperatura llega a 38 °C, vomitas más de 3 veces en un día, no logras retener líquidos o sientes mareo intenso. En ese caso enfermería tendría que valorarte.\n\n¿Te quedó claro o hay algo más que quieras consultar?', kind: 'contenido_aprobado' };
      }
      return FLOW._fin(ctx, mem);
    },
    urinario(ctx, mem) {
      const n = ctx.identity.first, S = mem.slots; mem.protocolKey = 'urinario';
      if (mem.stage === 'respondida' || mem.stage === 'inicio') {
        mem.stage = 'recolectando'; mem.actions.push('Nueva consulta clínica reconocida');
        const q = ask(mem, ['duracion', 'tipoU']);
        return { reply: 'Gracias por contármelo, ' + n + '. Eso es distinto a una consulta de cita, así que quiero entenderlo bien para que el equipo te atienda como corresponde.' + (q ? '\n\n' + q : ''), kind: 'conversacion_clinica' };
      }
      if (mem.stage === 'recolectando') {
        const need = ask(mem, ['duracion', 'tipoU', 'sangre', 'retencion', 'fiebre'].filter(k => k !== 'fiebre' || true));
        if (need) { mem.actions.push('Duración y tipo de molestia registrados'); return { reply: 'Gracias, ' + n + '. Siento que lleves ' + (S.duracion ? S.duracion.replace(/^hace /, '') : 'varios días') + ' con esto. Para completar lo básico, necesito saber: ' + need, kind: 'conversacion_clinica' }; }
        mem.stage = 'decidir';
      }
      if (mem.stage === 'decidir') {
        mem.actions.push('Preguntas básicas del protocolo completadas (sangre, fiebre, dificultad para orinar)');
        mem.actions.push('Criterio de derivación: síntoma urinario nuevo en seguimiento oncológico');
        mem.stage = 'derivar';
        return { reply: 'Gracias por responderme con tanto detalle, ' + n + '. No veo sangre ni fiebre, y eso es bueno, pero un síntoma urinario nuevo durante el seguimiento conviene que lo valore una enfermera del equipo y no quiero resolverlo solo por aquí.\n\nYa pedí que ' + TEAMS[ctx.teamId].name.toLowerCase() + ' te contacte con prioridad, con un resumen para que no tengas que repetir nada. Mientras tanto, toma líquidos con normalidad. Si aparece fiebre, sangre en la orina o no puedes orinar, ve a emergencias sin esperar.', kind: 'conversacion_clinica', derive: { priority: 'Escalar', reason: 'Síntoma urinario nuevo en seguimiento: ardor y mayor frecuencia desde ' + (S.duracion ? S.duracion.replace(/^hace /, 'hace ') : 'varios días'), protocolKey: 'urinario' } };
      }
      return FLOW._fin(ctx, mem);
    },
    nutricion(ctx, mem) {
      const n = ctx.identity.first, S = mem.slots; mem.protocolKey = 'nutricion';
      if (mem.stage === 'inicio') {
        mem.stage = 'recolectando'; mem.actions.push('Perfil y tratamiento revisados');
        return { reply: 'Hola, ' + n + '. Qué bueno que lo preguntes: durante la quimioterapia la alimentación cuenta mucho y es frecuente que el apetito cambie. No tienes que resolverlo solo.\n\nPara orientarte mejor, cuéntame: ' + ask(mem, ['gi', 'comidas']), kind: 'conversacion_clinica' };
      }
      if (mem.stage === 'recolectando') {
        if (!HAS.gi(S) || !HAS.comidas(S)) { const q = ask(mem, ['gi', 'comidas']); return { reply: 'Gracias, ' + n + '. ' + q, kind: 'conversacion_clinica' }; }
        mem.stage = 'guia';
        mem.actions.push('Contenido nutricional aprobado entregado');
        return { reply: 'Gracias, ' + n + '. ' + (S.comidas <= 2 ? 'Con ' + (S.comidas === 2 ? 'dos' : String(S.comidas)) + ' comida' + (S.comidas === 1 ? '' : 's') + ' que te llenan rápido' : 'Con lo que me cuentas') + ', lo que suele ayudar según la guía aprobada por nuestro equipo de nutrición oncológica es:\n\n• Dividir en 5 o 6 comidas pequeñas en lugar de 2 grandes.\n• Elegir alimentos suaves y con proteína: huevo, pollo o pescado desmenuzado, yogur, queso fresco, sopas cremosas.\n• Tomar los líquidos entre comidas y no junto con ellas, para no llenarte.\n• Evitar fritos, picantes y comidas muy grasosas.\n• Dejar a la vista bocadillos fáciles: fruta cocida, puré, galletas simples.\n\nUna pregunta más: ' + ask(mem, ['peso']), kind: 'contenido_aprobado' };
      }
      if (mem.stage === 'guia') {
        if (!HAS.peso(S)) { const q = ask(mem, ['kg']); return { reply: 'Gracias por decírmelo. ' + q, kind: 'conversacion_clinica' }; }
        if (S.kg >= 3) { mem.stage = 'derivar'; mem.actions.push('Pérdida de peso relevante: derivada a nutrición/enfermería'); return { reply: 'Gracias por contármelo, ' + n + '. Una pérdida de ' + kgTxt(S.kg) + ' en este tiempo conviene que la vea el equipo, así que pido que ' + TEAMS[ctx.teamId].name.toLowerCase() + ' te contacte.', kind: 'conversacion_clinica', derive: { priority: 'Normal', reason: 'Pérdida de peso de ' + kgTxt(S.kg), protocolKey: 'nutricion' } }; }
        mem.stage = 'orientado'; mem.actions.push('Pérdida de peso leve (' + kgTxt(S.kg) + ') anotada para el control del equipo', 'Signos de alarma nutricionales informados');
        return { reply: 'Gracias, ' + n + '. ' + ucfirst(kgTxt(S.kg)) + ' en el mes, por sí solo, no suele requerir una acción inmediata, pero conviene vigilarlo: lo dejo anotado para que tu equipo lo vea en el próximo control.\n\nEscríbeme si aparece alguno de estos: vómitos repetidos, pasar un día entero sin poder comer, dolor al comer o más pérdida de peso. ¿Tienes alguna otra duda sobre qué comer?', kind: 'contenido_aprobado' };
      }
      return FLOW._fin(ctx, mem);
    },
    // Después de orientar: cierre o duda nueva
    _fin(ctx, mem) {
      const n = ctx.identity.first;
      if (mem.lastIntent === 'cierre' && (mem.stage === 'orientado' || mem.stage === 'respondida')) {
        mem.stage = 'cerrada'; mem.actions.push('Conversación cerrada y registrada para el equipo');
        mem.protocolKey = 'cierre';
        return { reply: 'Me alegra haberte acompañado, ' + n + '. Cuídate mucho, y si algo cambia o te surge otra duda, escríbeme por aquí y lo vemos enseguida. Dejo el resumen de esta conversación disponible para tu equipo.', kind: 'cierre', resolve: true };
      }
      mem.stage = 'derivar'; mem.actions.push('Consulta fuera de los contenidos aprobados');
      return { reply: n + ', gracias por contármelo. Eso no está dentro de lo que puedo resolver por mi cuenta, así que prefiero que lo vea una persona del equipo. Ya le dejé tu mensaje con el contexto de lo que hablamos.', kind: 'conversacion_clinica', derive: { priority: 'Normal', reason: 'Consulta fuera de los contenidos aprobados', protocolKey: null } };
    }
  };
  const FLOW_OF = { cita: 'cita', urinario: 'urinario', nauseas: 'nauseas', nutricion: 'nutricion' };

  /* ===================== pipeline ===================== */
  function newMem() { return { flow: null, stage: 'inicio', slots: {}, asked: [], questions: [], actions: [], symptoms: [], turn: 0, lastIntent: null, protocolKey: null, firstText: null, motivo: null, escalated: false, firstAlarmDone: false }; }

  // Procesa UN mensaje del paciente y devuelve todo lo que el motor decidió. Muta mem.
  function respond(ctx, mem, text) {
    mem.turn++;
    if (mem.firstText === null) mem.firstText = text.length > 140 ? text.slice(0, 137).replace(/\s+\S*$/, '') + '…' : text;
    const got = extract(text);
    Object.keys(got).forEach(k => { if (k === 'vomitos' && mem.slots.vomitos !== undefined) mem.slots.vomitos = Math.max(mem.slots.vomitos, got[k]); else if (got[k] !== null || mem.slots[k] === undefined) mem.slots[k] = got[k]; });
    const t = norm(text);
    SYMS.forEach(([re, label]) => { if (re.test(t) && !mem.symptoms.includes(label)) mem.symptoms.push(label); });
    let intent = classify(text, mem); mem.lastIntent = intent;
    const risk = evaluateRisk(text, mem);
    const out = { intent, intentLabel: INTENTS[intent], risk: { level: risk.level, reasons: risk.reasons }, protocol: null, route: null, reply: '', escalate: null, resolve: false, slots: JSON.parse(JSON.stringify(mem.slots)) };

    if (risk.level !== 'bajo') {
      const pr = risk.level === 'critico' ? 'Crítico' : 'Escalar';
      const proto = risk.level === 'critico' ? 'respiratorio' : (risk.protocolKey || 'fiebre');
      out.intentLabel = INTENTS.alarma; out.protocol = PROTOCOLS[proto];
      out.route = routeModel('seguridad');
      out.reply = replyAlarm(ctx, mem, risk);
      out.escalate = escalation(ctx, mem, pr, risk.reasons[0], proto); out.escalate.alarm = true;
      mem.actions.push('Señal de alarma detectada: ' + risk.reasons[0], 'Escalamiento ' + (pr === 'Crítico' ? 'urgente' : 'prioritario') + ' activado', 'Equipo y especialista notificados', 'Resumen de contexto generado para el especialista');
      out.escalate.summary.respuestas = mem.actions.slice();
      mem.escalated = true; mem.firstAlarmDone = true; mem.stage = 'derivada';
      return finalizeProvider(ctx, mem, text, out);
    }

    if (intent !== 'seguimiento' && intent !== 'cierre' && FLOW_OF[intent]) {
      const f = FLOW_OF[intent];
      if (!mem.flow || ['respondida', 'orientado', 'cerrada'].includes(mem.stage)) { if (mem.flow !== f) { mem.flow = f; mem.stage = 'inicio'; } }
      if (f !== 'cita' && !mem.motivo) mem.motivo = mem.firstText && mem.turn === 1 ? mem.firstText : (text.length > 140 ? text.slice(0, 137).replace(/\s+\S*$/, '') + '…' : text);
    }
    if (!mem.flow) { mem.flow = 'nauseas'; mem.stage = 'inicio'; }
    const r = FLOW[mem.flow](ctx, mem);
    out.reply = r.reply; out.protocol = PROTOCOLS[mem.protocolKey] || null;
    const kind = r.derive ? (r.kind || 'conversacion_clinica') : (r.kind || 'conversacion_clinica');
    out.route = routeModel(kind);
    out.stage = mem.stage;
    if (r.derive) {
      const pk = r.derive.protocolKey; if (pk) out.protocol = PROTOCOLS[pk] || out.protocol;
      out.escalate = escalation(ctx, mem, r.derive.priority, r.derive.reason, pk); out.escalate.summary.motivo = r.derive.reason;
      out.escalate.summary.respuestas = mem.actions.concat('Resumen de contexto generado para el especialista');
      mem.escalated = true;
    }
    if (r.resolve) out.resolve = true;
    out.riskLabel = (mem.stage === 'orientado' || mem.stage === 'cerrada' || mem.stage === 'respondida') ? 'Bajo' : 'En evaluación';
    return finalizeProvider(ctx, mem, text, out);
  }
  function finalizeProvider(ctx, mem, text, out) {
    const p = providers[out.route.model];
    if (p) { const alt = p(ctx, mem, text, out); if (alt) out.reply = alt; }
    if (!out.riskLabel) out.riskLabel = out.risk.level === 'critico' ? 'Crítico · señal de alarma' : out.risk.level === 'urgente' ? 'Alto · requiere valoración' : 'En evaluación';
    if (out.riskLabel === 'En evaluación' && out.escalate) out.riskLabel = out.escalate.priority === 'Crítico' ? 'Crítico · señal de alarma' : 'Requiere valoración profesional';
    return out;
  }

  /* ===================== motor de estados de una ejecución ===================== */
  const PROC = ['Analizando contexto del paciente', 'Identificando intención', 'Consultando información disponible', 'Evaluando protocolo de atención'];
  const ALERT_STEPS = ['Señal de alerta identificada', 'Escalamiento activado', 'Equipo identificado', 'Especialista asignado', 'Notificación enviada'];

  function baseActivity() {
    return [
      { k: 'paciente', label: 'Paciente identificado', value: '', state: 'pending' },
      { k: 'perfil', label: 'Perfil clínico recuperado', value: '', state: 'pending' },
      { k: 'especialidad', label: 'Especialidad identificada', value: '', state: 'pending' },
      { k: 'intencion', label: 'Intención detectada', value: '', state: 'pending' },
      { k: 'protocolo', label: 'Protocolo consultado', value: '', state: 'pending' },
      { k: 'riesgo', label: 'Riesgo', value: 'Evaluación pendiente', state: 'pending' },
      { k: 'flujo', label: 'Flujo de IA seleccionado', value: '', state: 'pending' },
      { k: 'respuesta', label: 'Respuesta generada', value: '', state: 'pending' }
    ];
  }
  const ALERT_ITEMS = () => ALERT_STEPS.map((l, i) => ({ k: 'al' + i, label: l, value: '', state: 'pending', alert: true }));

  function newRun(pid) {
    return { pid, status: 'idle', outcome: null, messages: [], activity: baseActivity(), mem: newMem(), queue: [], turn: 0, vt: 0, seq: 0, live: null, priority: null, assignment: null, tags: [], aiState: 'Sin iniciar', escalation: null, notifications: [], timings: {}, result: null, route: null, startedAt: null, endedAt: null, runs: 0, pending: null };
  }
  function newState() { const runs = {}; ORDER.forEach(id => { runs[id] = newRun(id); }); return { v: 1, speed: 'normal', runs, history: [], seq: 0 }; }

  const act = (run, k) => run.activity.find(x => x.k === k);
  const setAct = (run, k, patch) => { const a = act(run, k); if (a) Object.assign(a, patch); };
  const pushMsg = (S, run, m, now) => { run.seq++; const msg = Object.assign({ id: run.pid + '_m' + run.seq, at: now() }, m); run.messages.push(msg); return msg; };
  const typeMs = (len, base, per, cap) => Math.min(cap, base + len * per);

  function planPatientTurn(run) {
    const sc = SCENARIOS[run.pid], text = sc.script[run.turn];
    run.queue.push({ k: 'p_typing', d: run.turn === 0 ? 700 : 1600 }, { k: 'p_msg', d: typeMs(text.length, 900, 22, 3200) });
  }
  function startRun(S, pid, now) {
    now = now || Date.now;
    const run = S.runs[pid]; if (run.status === 'running') return run;
    if (run.status === 'paused') { run.status = 'running'; return run; }
    if (run.status === 'done') return run;
    run.status = 'running'; run.startedAt = now(); run.aiState = 'IA activa'; run.runs++;
    run.tags = []; planPatientTurn(run); return run;
  }
  function pauseRun(S, pid) { const r = S.runs[pid]; if (r.status === 'running') r.status = 'paused'; return r; }
  function resumeRun(S, pid) { const r = S.runs[pid]; if (r.status === 'paused') r.status = 'running'; return r; }
  function restartRun(S, pid) { const prev = S.runs[pid].runs || 0; S.runs[pid] = newRun(pid); S.runs[pid].runs = prev; return S.runs[pid]; }
  function restartAll(S) { ORDER.forEach(id => restartRun(S, id)); S.seq = 0; return S; }
  function clearHistory(S) { S.history = []; }

  // Aplica el siguiente paso de la cola. Devuelve el paso aplicado (o null).
  function tick(S, pid, now) {
    now = now || Date.now;
    const run = S.runs[pid]; if (!run || run.status !== 'running' || !run.queue.length) return null;
    const st = run.queue.shift(); run.vt += st.d;
    const sc = SCENARIOS[pid], ctx = retrieveContext(pid);
    switch (st.k) {
      case 'p_typing': run.live = { who: 'patient', label: ctx.identity.first + ' está escribiendo…' }; break;
      case 'p_msg': {
        const text = sc.script[run.turn]; pushMsg(S, run, { type: 'patient', text, author: 'patient' }, now); run.timings.msgVt = run.vt;
        if (run.mem.escalated) { // la IA no continúa: la conversación ya está en manos del equipo
          run.live = null;
          pushMsg(S, run, { type: 'event', text: 'La IA está en pausa: la conversación quedó a cargo del equipo. Mensaje reenviado al especialista.', author: 'sistema', tone: 'alert' }, now);
          setAct(run, 'respuesta', { value: 'IA en pausa · atención humana', state: 'alert' });
          run.turn++; run.queue.push({ k: 'finish', d: 1500 }); break;
        }
        const out = respond(ctx, run.mem, text); run.pending = out;
        run.activity.forEach(a => { if (!a.alert && !['paciente', 'perfil', 'especialidad'].includes(a.k)) { a.state = 'pending'; a.value = a.k === 'riesgo' ? 'Evaluación pendiente' : ''; } });
        if (run.turn === 0) ['paciente', 'perfil', 'especialidad'].forEach(k => setAct(run, k, { state: 'doing' }));
        run.live = { who: 'ai', label: PROC[0] + '…' };
        PROC.forEach((_, n) => run.queue.push({ k: 'proc', d: n === 0 ? 900 : 800, n }));
        if (out.escalate) ALERT_STEPS.forEach((_, n) => run.queue.push({ k: 'alert', d: out.risk.level === 'critico' ? 450 : 600, n }));
        run.queue.push({ k: 'ai_typing', d: 250 }, { k: 'ai_msg', d: typeMs(out.reply.length, 800, 5, 2400) });
        break;
      }
      case 'proc': {
        const o = run.pending, n = st.n;
        if (n === 0) { if (run.turn === 0) { setAct(run, 'paciente', { value: ctx.identity.name, state: 'done' }); setAct(run, 'perfil', { value: ctx.cancer + ' · ' + ctx.treatment.name + (ctx.treatment.detail ? ' (' + ctx.treatment.detail + ')' : ''), state: 'done' }); setAct(run, 'especialidad', { value: ctx.teamName, state: 'done' }); } }
        if (n === 1) setAct(run, 'intencion', { value: o.intentLabel, state: o.risk.level !== 'bajo' ? 'alert' : 'done' });
        if (n === 2) setAct(run, 'protocolo', { value: o.protocol ? o.protocol.title : 'Sin protocolo específico', state: 'done' });
        if (n === 3) {
          setAct(run, 'riesgo', { value: o.riskLabel, state: o.risk.level === 'critico' ? 'alert' : o.risk.level === 'urgente' ? 'alert' : 'done' });
          run.route = o.route; setAct(run, 'flujo', { value: o.route.flow + ' · ' + o.route.modelLabel, state: 'done' });
        }
        run.live = { who: 'ai', label: n < 3 ? PROC[n + 1] + '…' : (o.escalate ? 'Activando escalamiento…' : 'Redactando respuesta…') };
        break;
      }
      case 'alert': {
        const o = run.pending, e = o.escalate, n = st.n;
        if (n === 0) {
          run.activity = run.activity.filter(a => !a.alert).concat(ALERT_ITEMS());
          const lbl = e.alarm ? 'Señal de alerta identificada' : 'Criterio de derivación identificado'; setAct(run, 'al0', { label: lbl });
          run.timings.detect = run.vt - (run.timings.msgVt || 0); setAct(run, 'al0', { value: e.reason, state: 'alert' });
          pushMsg(S, run, { type: 'event', text: lbl + ': ' + e.reason, author: 'sistema', tone: 'alert' }, now);
        }
        if (n === 1) {
          run.priority = e.priority; run.escalation = e; run.aiState = 'Pausada · atención humana';
          run.tags = uniq(run.tags.concat([e.priority === 'Crítico' ? 'Señal de alarma' : 'Requiere valoración', 'Derivada por IA']));
          setAct(run, 'al1', { value: 'Prioridad ' + e.priority, state: 'alert' });
          pushMsg(S, run, { type: 'event', text: 'Escalamiento ' + (e.priority === 'Crítico' ? 'urgente' : 'prioritario') + ' activado · Prioridad ' + e.priority, author: 'sistema', tone: 'alert' }, now);
        }
        if (n === 2) setAct(run, 'al2', { value: e.teamName, state: 'done' });
        if (n === 3) { run.assignment = { name: e.specialist, role: e.specialistRole, team: e.teamName }; setAct(run, 'al3', { value: e.specialist, state: 'done' }); }
        if (n === 4) {
          run.timings.deriv = run.vt - (run.timings.msgVt || 0); run.notifications = e.notified.map(x => ({ to: x, at: now(), simulated: true }));
          setAct(run, 'al4', { value: 'Simulada · ' + e.notified.length + ' destinatarios', state: 'done' });
          pushMsg(S, run, { type: 'event', text: 'Notificación enviada (simulada) a ' + e.notified.join(', '), author: 'sistema' }, now);
          pushMsg(S, run, { type: 'summary', author: 'ia', data: e.summary }, now);
        }
        run.live = { who: 'ai', label: n < 4 ? (n === 0 ? 'Escalamiento' : ALERT_STEPS[n + 1]) + '…' : 'Redactando mensaje para la paciente…' };
        break;
      }
      case 'ai_typing': run.live = { who: 'ai', label: 'Oncontigo IA está escribiendo…', typing: true }; break;
      case 'ai_msg': {
        const o = run.pending; run.live = null;
        pushMsg(S, run, { type: 'ai', text: o.reply, author: 'ia', status: 'delivered', stream: true }, now);
        setAct(run, 'respuesta', { value: 'Mensaje enviado', state: 'done' });
        run.turn++;
        const last = run.turn >= sc.script.length;
        if (o.resolve || (last && !run.mem.escalated)) run.queue.push({ k: 'finish', d: 1400 });
        else if (last) run.queue.push({ k: 'finish', d: 1400 });
        else run.queue.push(...(function () { const q = []; const keep = run.queue; run.queue = q; planPatientTurn(run); run.queue = keep; return q; })());
        break;
      }
      case 'finish': finish(S, run, now); break;
    }
    return st;
  }

  function finish(S, run, now) {
    const sc = SCENARIOS[run.pid], ctx = retrieveContext(run.pid), derived = run.mem.escalated;
    run.live = null; run.status = 'done'; run.endedAt = now(); run.outcome = derived ? 'derivada' : 'resuelta';
    run.aiState = derived ? 'Pausada · atención humana' : 'Resuelta por IA';
    if (!derived) run.tags = uniq(run.tags.concat(['Resuelta por IA']));
    const m = run.messages, nPat = m.filter(x => x.type === 'patient').length, nAi = m.filter(x => x.type === 'ai').length;
    const e = run.escalation;
    run.result = derived ? {
      outcome: 'derivada', label: 'Derivada a especialista', duration: run.vt, durationLabel: fmtDur(run.vt), patientMsgs: nPat, aiMsgs: nAi,
      reason: e.reason, team: e.teamName, specialist: e.specialist, specialistRole: e.specialistRole, priority: e.priority, summary: e.summary,
      detectLabel: fmtDur(run.timings.detect || 0), derivLabel: fmtDur(run.timings.deriv || run.vt), actions: run.mem.actions.slice()
    } : {
      outcome: 'resuelta', label: 'Resuelta por IA', duration: run.vt, durationLabel: fmtDur(run.vt), patientMsgs: nPat, aiMsgs: nAi,
      team: ctx.teamName, priority: 'Resuelto', actions: run.mem.actions.slice(),
      summary: { motivo: run.mem.firstText, sintomas: run.mem.symptoms.slice(), datos: slotsHuman(run.mem.slots), resultado: 'Consulta resuelta con contenido aprobado; sin señales de alarma.' }
    };
    run.priority = run.priority || 'Resuelto';
    setAct(run, 'respuesta', { value: derived ? 'IA en pausa · atención humana' : 'Conversación resuelta', state: derived ? 'alert' : 'done' });
    S.seq++;
    S.history.unshift({ id: 'h' + S.seq + '_' + run.pid, pid: run.pid, name: ctx.identity.name, cancer: ctx.cancer, outcome: run.outcome, label: run.result.label, at: run.endedAt, durationMs: run.vt, durationLabel: run.result.durationLabel, priority: run.result.priority, team: run.result.team, specialist: run.result.specialist || null, reason: run.result.reason || null, actions: run.result.actions, summary: run.result.summary, messages: JSON.parse(JSON.stringify(m)) });
    S.history = S.history.slice(0, 40);
  }
  function slotsHuman(s) {
    const o = [];
    if (s.duracion) o.push('Inicio: ' + s.duracion);
    if (s.frecuencia) o.push('Náuseas ' + s.frecuencia + (s.momento ? ', ' + s.momento : ''));
    if (s.vomitos !== undefined) o.push('Vómitos: ' + s.vomitos);
    if (s.liquidos !== undefined) o.push('Tolera líquidos: ' + (s.liquidos ? 'sí' : 'no'));
    if (s.tempC) o.push('Temperatura: ' + String(s.tempC).replace('.', ',') + ' °C'); else if (s.fiebre !== undefined) o.push('Fiebre: ' + (s.fiebre ? 'sí' : 'no'));
    if (s.comidas !== undefined) o.push('Comidas al día: ' + s.comidas);
    if (s.kg !== undefined && s.kg !== null) o.push('Pérdida de peso: ' + s.kg + ' kg');
    return o;
  }

  // Estado visible de la tarjeta/chat
  function stateOf(run) {
    if (run.status === 'idle') return { key: 'idle', label: 'Sin iniciar' };
    if (run.status === 'done') return run.outcome === 'derivada' ? { key: 'derivada', label: 'Derivada a especialista' } : { key: 'resuelta', label: 'Resuelta por IA' };
    if (run.status === 'paused') return { key: 'paused', label: 'En pausa' };
    return run.live && run.live.who === 'ai' ? { key: 'proc', label: 'IA procesando' } : { key: 'conv', label: 'En conversación' };
  }
  // Ejecuta todos los pasos pendientes de forma síncrona (pruebas y "saltar al final").
  function runToEnd(S, pid, now) { startRun(S, pid, now); let n = 0; while (S.runs[pid].status === 'running' && S.runs[pid].queue.length && n++ < 500) tick(S, pid, now); return S.runs[pid]; }

  return { TEAMS, PROTOCOLS, PATIENTS, SCENARIOS, ORDER, MODELS, FLOWS, PROC, ALERT_STEPS, INTENTS, newState, newRun, startRun, pauseRun, resumeRun, restartRun, restartAll, clearHistory, tick, runToEnd, stateOf, respond, newMem, retrieveContext, routeModel, registerProvider, clearProviders, extract, classify, evaluateRisk, norm, fmtDur };
});
