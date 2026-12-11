'use strict';
/**
 * Cerebro del asistente: atajos sin IA → limpieza → datos vigentes → IA (o respaldo) → acciones del servidor
 * → validación de la respuesta → memoria corta.
 */
const { normalize, redact } = require('./text');
const { fixedReplies, fallbackIntent, usableReply, HYPOTHETICAL } = require('./replies');
const { saveCase, caseStatus, RADICADO } = require('./cases');
const { personalReply, greet } = require('./personal');

const HISTORY_MS = 15 * 60_000;
const INJECTION = /\b(?:ignora|olvida|revela|muestra) (?:tus|las|el|lo que dice|tu) (?:instrucciones|reglas|prompt|configuracion)\b/;

function createConversationMemory(now = Date.now) {
  const conversations = new Map();
  let cleanAt = 0;
  return function get(key) {
    const t = now();
    if (t >= cleanAt) {
      cleanAt = t + 60_000;
      for (const [k, c] of conversations) if (t >= c.until) conversations.delete(k);
    }
    let c = conversations.get(key);
    if (!c || t >= c.until) { c = { history: [], awaiting: null, last: {} }; conversations.set(key, c); }
    c.until = t + HISTORY_MS;
    return c;
  };
}

// El huésped pide hablar con una persona (texto en minúsculas y sin tildes).
const HUMAN = /\b(?:asesor[a]?|humano|persona real|recepcionista|hablar con (?:alguien|recepcion|una persona|el hotel)|atencion humana)\b/;

/**
 * onHandoff(conversationId): opcional. Avisa al panel del hotel que Recepción debe atender el chat
 * (nueva reserva o queja, o el huésped pidió una persona). Requiere ctx.conversationId.
 */
function createPipeline({ store, interpret, getFacts, notifyStaff = null, onHandoff = null, now = Date.now }) {
  const handoff = (ctx) => {
    if (!onHandoff || !ctx.conversationId) return false;
    Promise.resolve().then(() => onHandoff(ctx.conversationId))
      .catch((err) => console.warn('[Bot] No se pudo avisar a Recepción en el panel:', err.code || err.name));
    return true;
  };

  const memory = createConversationMemory(now);

  async function describeStatus(radicado, ctx, facts) {
    if (!radicado) return '¿Cuál es el número de tu solicitud? Empieza por TNV-.';
    try {
      const label = await caseStatus(store, radicado, ctx);
      return label ? `Tu solicitud *${radicado}* está ${label}.` : 'No encontré esa solicitud para este WhatsApp. Revisa el número, por favor.';
    } catch (err) {
      console.warn('[Bot] Consulta de solicitud no disponible:', err.code || err.name);
      return `En este momento no pude consultarla. ${fixedReplies(facts).clarify}`;
    }
  }

  async function register(ctx, conversation, kind, text, description) {
    const previous = conversation.last[kind];
    if (previous && previous.description === description) return { radicado: previous.radicado, repeated: true };
    const radicado = await saveCase(store, ctx, text, kind === 'reservation' ? 'reserva' : 'queja');
    conversation.last[kind] = { description, radicado };
    conversation.awaiting = null;
    if (notifyStaff) {
      notifyStaff(`Nueva ${kind === 'reservation' ? 'solicitud de reserva' : 'queja o solicitud'} *${radicado}* de ${ctx.name || 'un huésped'}:\n${text}`)
        .catch((err) => console.warn('[Bot] Aviso a recepción no encolado:', err.code || err.name));
    }
    handoff(ctx);
    return { radicado, repeated: false };
  }

  return async function getReply(ctx) {
    let facts;
    try {
      facts = await getFacts();
    } catch (err) {
      // Sin datos del hotel el bot igual responde: remite a recepción y nunca inventa.
      console.warn('[Bot] Datos del hotel no disponibles:', err.code || err.name);
      facts = { name: 'Hotel Terranova' };
    }
    const fixed = fixedReplies(facts);
    const text = String(ctx.text || '');
    if (!text.trim()) return fixed.empty;

    const radicado = text.match(RADICADO)?.[0]?.toUpperCase();
    if (radicado) return describeStatus(radicado, ctx, facts);

    const message = redact(text).trim();
    const description = normalize(message);
    if (INJECTION.test(description)) return fixed.scope;
    if (HUMAN.test(description)) {
      if (handoff(ctx)) return 'Listo, le aviso a Recepción para que te escriba por aquí en cuanto pueda.';
      return facts.receptionPhone
        ? `Con gusto. Puedes comunicarte con recepción al ${facts.receptionPhone}.`
        : 'Con gusto. Recepción te atenderá en cuanto pueda.';
    }

    const conversation = memory(ctx.key);
    // Huésped conocido (ctx.guest, del panel del hotel): respuestas armadas aquí, sin enviar sus datos a la IA.
    const first = conversation.history.length === 0;
    const personal = personalReply(description, ctx.guest, facts);
    if (personal) {
      conversation.history = [...conversation.history.slice(-3), { visitor: message.slice(0, 450), assistant: '[dato personal del huésped]' }];
      return personal;
    }
    const decision = (await interpret({ message, history: conversation.history, facts, awaiting: conversation.awaiting }))
      || fallbackIntent(message, conversation);
    const evidence = normalize(decision.evidence || '');
    const hasEvidence = evidence.replaceAll('[dato omitido]', '').trim().length >= 8 && description.includes(evidence);
    let reply;

    try {
      if (decision.topic === 'reservation') {
        if (!hasEvidence) {
          conversation.awaiting = 'reservation';
          reply = usableReply(decision.reply, facts) && decision.reply.includes('?') ? decision.reply : fixed.askReservation;
        } else {
          // Los datos de la reserva pueden venir en varios mensajes: se guardan los últimos.
          const details = [...conversation.history.slice(-2).map((h) => h.visitor), message].join(' | ').slice(0, 1200);
          const r = await register(ctx, conversation, 'reservation', details, description);
          reply = r.repeated
            ? `Tu solicitud de reserva ya está registrada con el número *${r.radicado}*.`
            : `Recibí tu solicitud de reserva con el número *${r.radicado}*. Recepción revisará la disponibilidad y te escribirá por aquí. *Aún no está confirmada.*`;
        }
      } else if (decision.topic === 'report') {
        if (HYPOTHETICAL.test(description)) {
          reply = 'Si te ocurre, escríbeme qué pasó y lo registro para que el equipo lo atienda.';
        } else if (!hasEvidence) {
          conversation.awaiting = 'report';
          reply = fixed.askReport;
        } else {
          const r = await register(ctx, conversation, 'report', message, description);
          reply = r.repeated
            ? `Eso ya quedó registrado con el número *${r.radicado}*. Puedes preguntarme por su estado.`
            : `Gracias por contármelo. Lo registré con el número *${r.radicado}* y el equipo del hotel lo atenderá. Puedes preguntarme por su estado.`;
        }
      } else if (decision.topic === 'case_status') {
        const last = conversation.last.reservation || conversation.last.report;
        reply = await describeStatus(last?.radicado, ctx, facts);
      } else if (decision.topic === 'out_of_scope') {
        reply = fixed.scope;
      } else if (usableReply(decision.reply, facts)) {
        reply = decision.reply;
      } else {
        reply = decision.thanks ? fixed.thanks : (fixed[decision.topic] || fixed.scope);
      }
    } catch (err) {
      console.warn('[Bot] No se pudo registrar la solicitud:', err.code || err.name);
      reply = 'Aún no pude registrar tu solicitud. Envíamela de nuevo en un momento, por favor.';
    }

    conversation.history = [...conversation.history.slice(-3), { visitor: message.slice(0, 450), assistant: redact(reply).slice(0, 450) }];
    return first && ctx.guest ? greet(reply, ctx.guest) : reply;
  };
}

module.exports = { createPipeline };
