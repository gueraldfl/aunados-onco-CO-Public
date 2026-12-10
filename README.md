# Oncontigo — plataforma de atención oncológica (versión funcional de demostración)

Abre `oncontigo.html` (un solo archivo) o `index.html` con su carpeta. No requiere instalación.

## Qué es real y qué es demostración
| Área | Estado |
|---|---|
| Bandejas, filtros, búsqueda, orden, chat, notas privadas, menciones, adjuntos | Funcional. Datos persistentes en `localStorage` del navegador |
| IA (triage) | Reglas determinísticas y seguras en `engine.js`: no diagnostica, no cambia tratamientos, detecta señales de alarma, deriva si no sabe. **No usa un modelo de lenguaje** |
| Protocolos clínicos | Textos de **ejemplo**; un médico debe validarlos (Configuración de IA → casilla de aprobación) |
| Derivación, asignación, SLA, prioridades, escalamiento, etiquetas, equipos, notificaciones | Funcional (motor probado) |
| Roles y permisos | Aplicados en el motor; usa "Ver como" (menú de tu usuario) para probar cada rol |
| Tiempo real | Solo entre pestañas del mismo navegador (evento `storage`) |
| WhatsApp Business | **No conectado.** Adaptador de webhook listo (parseo, deduplicación, estados de entrega) y probado; falta backend con credenciales |
| Estados de entrega/lectura de mensajes enviados | Simulados en demo |
| Autenticación, RLS, auditoría en servidor | **No incluidos**: ver `supabase/schema.sql` como punto de partida |

## Archivos
- `engine.js`: reglas de negocio sin DOM (misma lógica servirá en el backend).
- `app.js`, `styles.css`, `index.html`: interfaz responsive (mobile first).
- `tests/engine.test.js`: 28 pruebas de los 10 escenarios y reglas de seguridad. Ejecutar: `node tests/engine.test.js`.
- `simulator.js`: **Simulador IA** (módulo independiente, sin DOM, sin red, sin azar). Cuatro pacientes ficticios, motor de estados, recuperación de contexto, clasificación de intención, evaluación de riesgo, selector de modelos y redacción determinista.
- `tests/simulator.test.js`: 29 pruebas del simulador (escenarios, alarmas, negaciones, reinicios, independencia, determinismo). Ejecutar: `node tests/simulator.test.js`.
- `build.py`: regenera `oncontigo.html` (archivo único).
- `supabase/schema.sql`: esquema PostgreSQL + políticas RLS propuestas (**no ejecutado contra una base real**).

## Simulador IA (sección «Simulador IA» del menú)
- Cuatro chats: Isabel Moreno (mama, **resuelta por IA**), Carlos Mendoza (próstata, cita registrada y luego **derivada**, prioridad Escalar), María Fernanda Torres (pulmón, **derivada Crítico**; la IA deja de preguntar) y Roberto Salazar (gastrointestinal, contenido nutricional aprobado, **resuelta por IA**).
- Al abrir un chat sin iniciar, el paciente empieza a escribir solo. Controles: Iniciar/Pausar/Reanudar, Reiniciar (solo esa demo), Reiniciar todas las demos (con confirmación), velocidad Normal/Rápida, historial de ejecuciones.
- Estado propio en `localStorage` (`oncontigo.sim.v1`): no usa ni modifica las conversaciones reales. Cada demo tiene su propio historial, memoria y cola de pasos; cambiar de chat no las detiene.
- Los mensajes tienen la misma forma que los reales (`{id,type,text,at,author}`).
- **Selector de modelos**: la elección depende del tipo de tarea (seguridad, datos registrados, contenido aprobado, conversación clínica, cierre), seguridad, latencia y complejidad; nunca del tipo de cáncer. Para conectar un proveedor real: `OCSim.registerProvider('razonamiento', (ctx, mem, texto, borrador) => respuesta)`. Las reglas de alarma siempre se evalúan antes.
- **Limitaciones**: la «IA» es un conjunto de reglas con plantillas, no un modelo de lenguaje; los textos clínicos (náuseas, alimentación, síntomas urinarios, emergencia) son **contenido de demostración sin validación médica**; las notificaciones y la asignación de especialistas son simuladas (personal ficticio); los pacientes solo dicen mensajes programados (no hay entrada libre en el simulador).

## Pasos para producción
1. Crear proyecto Supabase, aplicar `schema.sql`, activar Auth y RLS; migrar `engine.js` a Edge Functions.
2. Función `whatsapp-webhook` que use `parseWebhook/ingestWebhook`; secretos solo en el backend.
3. Reemplazar el triage por un modelo de lenguaje detrás del backend **manteniendo** las reglas de alarma como capa previa obligatoria.
4. Validación clínica de protocolos y umbrales; evaluación legal de la Ley 29733 (datos sensibles de salud, consentimiento, registro de bancos de datos, transferencias).
