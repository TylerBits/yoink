// Renders the bot's real Components V2 payloads (samples.json) as a Discord-style preview, and the live telemetry strip.
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function stamp(unix, style) {
  const d = new Date(unix * 1000);
  if (style === 'R') {
    const diff = Math.round((d - Date.now()) / 1000), abs = Math.abs(diff);
    const [n, unit] = abs < 3600 ? [Math.round(abs / 60), 'minute'] : abs < 86400 ? [Math.round(abs / 3600), 'hour'] : [Math.round(abs / 86400), 'day'];
    return new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(diff < 0 ? -n : n, unit);
  }
  return d.toLocaleString(undefined, { dateStyle: 'long', timeStyle: 'short' });
}

function markdown(src) {
  const inline = (s) =>
    esc(s)
      .replace(/&lt;t:(\d+):(\w)&gt;/g, (_, t, st) => `<span class="ts">${stamp(+t, st)}</span>`)
      .replace(/&lt;@&amp;?\d+&gt;/g, '<span class="mention">@Yoink fan</span>')
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/~~(.+?)~~/g, '<s>$1</s>')
      .replace(/\*(.+?)\*/g, '<i>$1</i>')
      .replace(/`(.+?)`/g, '<code>$1</code>')
      .replace(/\[(.+?)\]\((https:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  if (src.startsWith('>>> ')) return `<blockquote>${inline(src.slice(4))}</blockquote>`;
  let html = '', list = [];
  const flush = () => { if (list.length) html += `<ul>${list.join('')}</ul>`; list = []; };
  for (const line of src.split('\n')) {
    if (line.startsWith('- ')) { list.push(`<li>${inline(line.slice(2))}</li>`); continue; }
    flush();
    if (line.startsWith('### ')) html += `<h3>${inline(line.slice(4))}</h3>`;
    else if (line.startsWith('-# ')) html += `<small>${inline(line.slice(3))}</small>\n`;
    else if (/^\d+\. /.test(line)) html += `${inline(line)}\n`;
    else html += `${inline(line)}\n`;
  }
  flush();
  return html.trim();
}

const counts = {};
function render(c) {
  const el = (tag, cls, html) => Object.assign(document.createElement(tag), { className: cls, innerHTML: html ?? '' });
  switch (c.type) {
    case 17: {
      const box = el('div', 'v2-container');
      box.style.borderColor = `#${c.accent_color.toString(16).padStart(6, '0')}`;
      c.components.forEach((k) => box.append(render(k)));
      return box;
    }
    case 10: return el('div', 'v2-text', markdown(c.content));
    case 14: return el('hr', 'v2-sep');
    case 9: {
      const s = el('div', 'v2-row');
      c.components.forEach((k) => s.append(render(k)));
      return s;
    }
    case 12: {
      const g = el('div', `v2-gallery${c.items.length === 1 ? ' single' : ''}`);
      for (const it of c.items) {
        const img = Object.assign(document.createElement('img'), { src: it.media.url, alt: it.description || '', loading: 'lazy' });
        g.append(img);
      }
      return g;
    }
    case 1: {
      const r = el('div', 'v2-row');
      for (const b of c.components) {
        const label = `${b.emoji ? `${b.emoji.name} ` : ''}${b.label}`;
        if (b.style === 5) {
          const a = el('a', 'v2-btn s5', `${esc(label)} ↗`);
          Object.assign(a, { href: b.url, target: '_blank', rel: 'noopener' });
          r.append(a);
        } else {
          const btn = el('button', `v2-btn s${b.style}`, esc(label));
          btn.type = 'button';
          btn.addEventListener('click', () => {
            const key = b.custom_id;
            counts[key] = (counts[key] || 0) + 1;
            if (key === 'y:yoinked') btn.textContent = `Yoinked (${counts[key]})`;
            else if (key === 'y:w') btn.textContent = `W Deal (${counts[key]})`;
            else btn.textContent = '🔔 Reminder set (6h)';
          });
          r.append(btn);
        }
      }
      return r;
    }
  }
  return document.createTextNode('');
}

async function preview() {
  const samples = await (await fetch('/samples.json')).json();
  const target = document.getElementById('preview');
  const tabs = document.querySelectorAll('.tabs button');
  const show = (name) => {
    tabs.forEach((t) => t.setAttribute('aria-selected', String(t.dataset.card === name)));
    const v2 = target.querySelector('.v2');
    v2.replaceChildren(...samples[name].components.map(render));
  };
  tabs.forEach((t) => t.addEventListener('click', () => show(t.dataset.card)));
  show('deal');
}

async function telemetry() {
  try {
    const res = await fetch(`${window.YOINK.api}/public/telemetry.json`);
    const { data } = await res.json();
    if (!data) return;
    for (const [k, v] of Object.entries(data)) {
      const el = document.querySelector(`[data-stat="${k}"]`);
      if (el) el.textContent = Number(v).toLocaleString();
    }
  } catch { /* strip keeps its placeholders */ }
}

function invites() {
  const id = window.YOINK.appId;
  const perms = '309774601216'; // View, Send, Embed, Read History, Create Public Threads, Send in Threads, Manage Webhooks (/follow). No Administrator.
  document.querySelectorAll('[data-invite]').forEach((a) => {
    a.href = a.dataset.invite === 'user'
      ? `https://discord.com/oauth2/authorize?client_id=${id}&integration_type=1&scope=applications.commands`
      : `https://discord.com/oauth2/authorize?client_id=${id}&permissions=${perms}&integration_type=0&scope=bot+applications.commands`;
  });
}

invites();
preview();
telemetry();
