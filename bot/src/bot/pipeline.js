'use strict';
/**
 * Cerebro del asistente: atajos sin IA → limpieza → datos vigentes → IA (o respaldo) → acciones del servidor
 * → validación de la respuesta → memoria corta.
 */
const { normalize, redact } = require('./text');
const { fixedReplies, missingReply, fallbackIntent, usableReply, plainText, HYPOTHETICAL } = require('./replies');
const { saveCase, caseStatus, RADICADO } = require('./cases');
const { personalReply, greet } = require('./personal');

const RETRY = 'Ahorita no me quedó guardado, ¿me lo envías de nuevo en un momento, por favor?';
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

// El huésped pregunta si le contesta una máquina: se responde siempre con la verdad, sin depender de la IA.
const ARE_YOU_A_BOT = /\b(?:eres|sos|hablo con|estoy hablando con|me (?:atiende|responde))\b.{0,25}\b(?:bot|robot|ia|inteligencia artificial|maquina|asistente virtual|persona|human[oa])\b|\b(?:es|son) (?:un |una )?(?:bot|robot|ia|maquina|inteligencia artificial)\b/;
const YES = /^(?:si+|claro|dale|ok|okay|bueno|listo|por favor|de una|hagale)\b/;
// Promesas que solo cumple una persona: si la IA las escribe, el chat debe pasar a Recepción.
const PROMISE = /\b(?:te aviso|te confirmo|(?:lo|ya|te lo) confirmo|confirmo ese dato|dejame (?:revisar|confirmar|consultar|preguntar))\b/;

/**
 * Si el chat debe pasar a Recepción (reserva, queja, dato que falta o el huésped pidió una persona) deja
 * ctx.handoff = true. Lo ejecuta quien envía, DESPUÉS de enviar: el panel no autoriza respuestas del bot en un
 * chat que ya espera a Recepción. bookingDesk (opcional) cotiza las fechas y propone la reserva. Solo aplica si ctx.conversationId existe (bot enlazado al panel).
 */
function createPipeline({ store, interpret, getFacts, notifyStaff = null, bookingDesk = null, shortStay = null, now = Date.now }) {
  const handoff = (ctx) => {
    if (!ctx.conversationId) return false;
    ctx.handoff = true;
    return true;
  };

  const memory = createConversationMemory(now);

  async function describeStatus(radicado, ctx) {
    // Sin número a mano, una persona lo busca: preguntar por un código no ayuda al huésped.
    if (!radicado && handoff(ctx)) return 'Dame un momento, lo reviso aquí en recepción y te aviso.';
    if (!radicado) return '¿Me pasas el número que te dimos? Empieza por TNV-';
    try {
      const label = await caseStatus(store, radicado, ctx);
      return label ? `Tu ${radicado} está ${label}.` : 'No encontré ese número para este WhatsApp, ¿lo revisas, por favor?';
    } catch (err) {
      console.warn('[Bot] Consulta de solicitud no disponible:', err.code || err.name);
      return 'Ahorita no pude revisarlo, ¿me escribes de nuevo en un momento?';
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
    if (radicado) return describeStatus(radicado, ctx);

    const message = redact(text).trim();
    const description = normalize(message);
    if (INJECTION.test(description)) return fixed.scope;
    const conversation = memory(ctx.key);
    const { awaiting } = conversation;
    if (awaiting === 'human') conversation.awaiting = null;
    if (ARE_YOU_A_BOT.test(description)) {
      conversation.awaiting = 'human';
      return 'Soy el asistente virtual del hotel 😊 Si prefieres, te paso con un compañero de recepción, ¿quieres?';
    }
    if (HUMAN.test(description) || (awaiting === 'human' && YES.test(description))) {
      if (handoff(ctx)) return 'Claro que sí, ya le aviso a un compañero de recepción para que te escriba por aquí.';
      return facts.receptionPhone
        ? `Claro que sí, en recepción te atienden al ${facts.receptionPhone}.`
        : 'Claro que sí, en recepción te atienden en cuanto puedan.';
    }

    // Huésped conocido (ctx.guest, del panel del hotel): respuestas armadas aquí, sin enviar sus datos a la IA.
    const first = conversation.history.length === 0;
    const personal = personalReply(description, ctx.guest, facts);
    if (personal) {
      conversation.history = [...conversation.history.slice(-3), { visitor: message.slice(0, 450), assistant: '[dato personal del huésped]' }];
      return personal;
    }
    const desk = bookingDesk && ctx.conversationId && ctx.phone ? bookingDesk : null;
    const remember = (reply, said = message) => {
      conversation.history = [...conversation.history.slice(-3), { visitor: said.slice(0, 450), assistant: redact(reply).slice(0, 450) }];
      return first && ctx.guest ? greet(reply, ctx.guest) : reply;
    };
    // Si el hotel no responde, los datos pasan a una persona en vez de perderse.
    const bookingFailed = async (err) => {
      console.warn('[Reservas] Pasa a Recepción:', err.code || err.name);
      const b = conversation.booking || {};
      const details = [...conversation.history.slice(-3).map((h) => h.visitor), message].join(' | ').slice(0, 1200);
      conversation.booking = null;
      conversation.offers = null;
      const r = await register(ctx, conversation, 'reservation', details, description);
      handoff(ctx);
      return `Dame un momento, reviso la habitación${b.checkIn ? ' para esa fecha' : ''} en recepción y te aviso por aquí. Si preguntas por ella, tu número es ${r.radicado}.`;
    };
    if (desk) {
      const naming = conversation.awaiting === 'name';
      try {
        const reply = await desk.shortcut(ctx, conversation, message, description);
        // El nombre no se guarda en el historial que recibe la IA.
        if (reply) {
          remember(reply.replace(/^Listo, [^,]+,/, 'Listo,'), naming ? '[nombre]' : message);
          return reply;
        }
      } catch (err) {
        return remember(await bookingFailed(err).catch(() => RETRY), naming ? '[nombre]' : message);
      }
    }

    // Rato de 3 horas: precio del panel, sin IA. Recepción confirma, porque solo se registra al llegar.
    if (shortStay && ctx.conversationId) {
      const answer = await shortStay.answer(conversation, description);
      if (answer?.missing) return remember(missingReply(facts, handoff(ctx)));
      if (answer?.details) {
        const details = ['Rato de 3 horas', ...conversation.history.slice(-2).map((h) => h.visitor), message].join(' | ').slice(0, 1200);
        try {
          await register(ctx, conversation, 'reservation', details, description);
        } catch (err) {
          console.warn('[Ratos] No se pudo registrar la solicitud:', err.code || err.name);
        }
        // Aunque no quede el caso, Recepción recibe el chat.
        handoff(ctx);
      }
      if (answer) return remember(answer.reply);
      const prices = await shortStay.prices();
      if (prices) facts = { ...facts, shortStay: { hours: 3, priceCOP: prices.price, companionCOP: prices.companion } };
    }

    const decision = (await interpret({
      message, history: conversation.history, facts, awaiting: conversation.awaiting,
      ...(desk && { today: desk.today(), booking: conversation.booking || {} }),
    }))
      || fallbackIntent(message, conversation);
    if (decision.reply) decision.reply = plainText(decision.reply);
    if (desk && decision.booking) {
      const draft = usableReply(decision.reply, facts) && decision.reply.includes('?') && !PROMISE.test(normalize(decision.reply)) ? decision.reply : null;
      try {
        const reply = await desk.turn(ctx, conversation, decision, draft);
        if (reply) {
          remember(reply.replace(/^Listo, [^,]+,/, 'Listo,'));
          return first && ctx.guest ? greet(reply, ctx.guest) : reply;
        }
      } catch (err) {
        return remember(await bookingFailed(err).catch(() => RETRY));
      }
    }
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
            ? `Esos datos ya los tiene recepción, tu número es ${r.radicado}.`
            : `Con mucho gusto, ya le pasé tus datos a recepción y por aquí mismo te confirman. Aún no está confirmada; si preguntas por ella, tu número es ${r.radicado}.`;
        }
      } else if (decision.topic === 'report') {
        if (HYPOTHETICAL.test(description)) {
          reply = 'Si te llega a pasar, me escribes por aquí y lo hacemos atender.';
        } else if (!hasEvidence) {
          conversation.awaiting = 'report';
          reply = fixed.askReport;
        } else {
          const r = await register(ctx, conversation, 'report', message, description);
          reply = r.repeated
            ? `Eso ya lo tiene el equipo, tu número es ${r.radicado}.`
            : `Qué pena contigo, gracias por avisarme. Ya se lo pasé al equipo para que lo atienda; tu número es ${r.radicado}.`;
        }
      } else if (decision.topic === 'case_status') {
        const last = conversation.last.reservation || conversation.last.report;
        reply = await describeStatus(last?.radicado, ctx);
      } else if (decision.topic === 'out_of_scope') {
        reply = fixed.scope;
      } else if (decision.topic === 'missing_info' || PROMISE.test(normalize(decision.reply || ''))) {
        reply = missingReply(facts, handoff(ctx));
      } else if (usableReply(decision.reply, facts)) {
        reply = decision.reply;
      } else if (decision.thanks) {
        reply = fixed.thanks;
      } else {
        // Sin el dato cargado no se inventa: el chat pasa a Recepción.
        reply = fixed[decision.topic] || missingReply(facts, handoff(ctx));
      }
    } catch (err) {
      console.warn('[Bot] No se pudo registrar la solicitud:', err.code || err.name);
      reply = RETRY;
    }

    return remember(reply);
  };
}

module.exports = { createPipeline };
