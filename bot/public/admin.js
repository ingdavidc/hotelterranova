const $ = (id) => document.getElementById(id);
let token = sessionStorage.getItem('tnv_token') || '';
async function api(path, options = {}) {
  const r = await fetch('/api' + path, { ...options, headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token } });
  if (r.status === 401) { sessionStorage.removeItem('tnv_token'); $('login').hidden = false; throw new Error('Clave incorrecta'); }
  // El límite de peticiones o un proxy pueden responder sin JSON.
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || (r.status === 429 ? 'Demasiadas peticiones: espere un minuto.' : `Error ${r.status}`));
  return data;
}
const labels = { pending: 'Pendiente', in_progress: 'En gestión', resolved: 'Atendida' };
function el(tag, text, cls) { const e = document.createElement(tag); if (text) e.textContent = text; if (cls) e.className = cls; return e; }

async function loadStatus() {
  const s = await api('/whatsapp/status');
  $('status').textContent = s.status;
  $('phone').textContent = s.botPhone ? '· ' + s.botPhone : '';
  $('qr').hidden = !s.qrDataUrl;
  if (s.qrDataUrl) $('qr').src = s.qrDataUrl;
}
async function loadCases() {
  const rows = await api('/cases');
  const list = $('list');
  list.replaceChildren();
  if (!rows.length) list.append(el('p', 'Aún no hay solicitudes.', 'muted'));
  for (const c of rows) {
    const box = el('div', '', 'case');
    box.append(el('strong', `${c.radicado} · ${c.category} · ${labels[c.status] || c.status}`));
    box.append(el('div', `${c.client_name} · ${c.phone || 'sin número'} · ${new Date(c.created_at).toLocaleString('es-CO')}`, 'muted'));
    box.append(el('p', c.message));
    const text = el('textarea'); text.rows = 2; text.placeholder = 'Respuesta al huésped por WhatsApp';
    const status = el('select');
    for (const [v, l] of Object.entries(labels)) { const o = el('option', l); o.value = v; if (v === c.status) o.selected = true; status.append(o); }
    const send = el('button', 'Enviar');
    send.onclick = async () => {
      try { await api(`/cases/${encodeURIComponent(c.radicado)}/reply`, { method: 'POST', body: JSON.stringify({ message: text.value, status: status.value }) }); text.value = ''; alert('Mensaje en cola de envío.'); }
      catch (e) { alert(e.message); }
    };
    box.append(text, status, document.createTextNode(' '), send);
    list.append(box);
  }
}
async function refresh() {
  try { await loadStatus(); await loadCases(); $('login').hidden = true; $('wa').hidden = false; $('cases').hidden = false; }
  catch (e) { console.warn(e.message); }
}
$('enter').onclick = () => { token = $('token').value.trim(); sessionStorage.setItem('tnv_token', token); refresh(); };
$('restart').onclick = () => api('/whatsapp/restart', { method: 'POST' }).then(loadStatus).catch((e) => alert(e.message));
if (token) refresh();
setInterval(() => { if (token && !$('wa').hidden) loadStatus().catch(() => {}); }, 10000);
