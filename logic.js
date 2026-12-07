// 花紋マップの判断の部分（画面の index.html と、試験の test/logic.test.mjs が同じものを読む）
// ・口コミの名前の目印を見る（部屋の 仕組み/名前の目印.json と、Python の meo_check.name_marks と同じ決まり）
// ・状態の動き（作る計画の「データの形」の表のとおり。表にない動きは止める）
// ・保存がクラウドとぶつかったら、取り直して当て直す
// ・月報の順位の表の色、口コミの番号

const norm = (s) => String(s ?? '').normalize('NFKC');

// 口コミの本文に、書いた人の名前の行が混ざっていないかを見る。
// 止める：あれば保存しない。確かめる：あれば先生に確かめてから保存する（見つけた文字を返す）。
export function nameCheck(text, marks) {
  const t = norm(text);
  // 「止める」「確かめる」はどちらも正規表現（2026-12-07 止めるも正規表現に）。当たった文字を返す
  const hits = (pats) => {
    const out = [];
    for (const pat of pats || []) {
      const m = t.match(new RegExp(pat));
      if (m) out.push(m[0]);
    }
    return out;
  };
  return { block: hits(marks['止める']), confirm: hits(marks['確かめる']) };
}

// 状態の動き（アプリが動かすものだけ。クラウドが動かすものは入れない）
const MOVES = {
  '投稿': { '承認待ち': { '承認': '承認', '直してほしい': '直してほしい', '出さない': '出さない' }, '承認': { '貼った': '貼った' } },
  '返信': { '承認待ち': { '承認': '承認', '直してほしい': '直してほしい' }, '承認': { '返した': '返した' } },
  '手順': { '自動で反映済み': { '質問': '質問中' } },
  '登録': { '承認待ち': { '承認': '承認（作業待ち）', '見送り': '見送り', '質問': '質問中' }, '承認（作業待ち）': { '済んだ': '済み' } },
  'お願い': { 'お願い中': { '済んだ': '済み', '質問': '質問中' } },
};

export function nextState(kind, state, action) {
  const next = MOVES[kind]?.[state]?.[action];
  if (!next) throw new Error(`この操作はできません（${kind}：${state} → ${action}）`);
  return next;
}

// その状態で押せる操作（画面のボタンを出すため。表にない種類・状態なら空）
export function actionsFor(kind, state) {
  return Object.keys(MOVES[kind]?.[state] || {});
}

const isConflict = (e) => !!e && (e.status === 409 || e.status === 422 || e.message === 'CONFLICT');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// 読み直してから自分の変更だけを当てて保存する。ぶつかったら（409・422）、取り直して当て直す。
// load() → {data, sha}、mutate(data) → 新しい data（当てられないときは例外）、save(新しい data, sha)
export async function withRetry(load, save, mutate, tries = 3) {
  for (let i = 0; i < tries; i++) {
    if (i > 0) await wait(400 * i);
    const { data, sha } = await load();
    const next = await mutate(data);
    try {
      await save(next, sha);
      return next;
    } catch (e) {
      if (!isConflict(e)) throw e;
    }
  }
  throw new Error('保存がぶつかりました。少し待ってから、もう一度押してください');
}

// 月報の順位の表のセルの色。先頭の数字（1〜20）か「圏外」で決める。ほかは色なし（null）。
export function heat(cell) {
  const t = norm(cell).trim();
  if (t.startsWith('圏外')) return '#EEEEEE';
  const m = t.match(/^(\d+)/);
  if (!m) return null;
  const n = Number(m[1]);
  if (n >= 1 && n <= 3) return '#1F2C5C';
  if (n >= 4 && n <= 10) return '#5B6B9A';
  if (n >= 11 && n <= 20) return '#C9D0E3';
  return null;
}

// ---------- 報告・改善案の表示（md を画面の HTML に。文字はすべて逃がしてから、決まった形だけをタグにする） ----------
export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const A = (href, text) => `<a href="${href}" target="_blank" rel="noopener noreferrer">${text}</a>`;
// 文の中の URL（英数字と記号だけ。全角のかっこや句読点で終わる）
const URL_RE = /(?<![="'>\w])https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/g;
function linkify(t) {
  return t.replace(URL_RE, (u) => {
    let tail = '';
    for (;;) {
      const m = u.match(/(&quot;|&gt;|&lt;|[.,!?])$/);
      if (m) { tail = m[1] + tail; u = u.slice(0, -m[1].length); continue; }
      if (u.endsWith(')') && (u.match(/\(/g) || []).length < (u.match(/\)/g) || []).length) { tail = ')' + tail; u = u.slice(0, -1); continue; }
      break;
    }
    return A(u, u) + tail;
  });
}
function inline(s) {
  let t = esc(s);
  t = t.replace(/`([^`]+)`/g, '<code>$1</code>');
  t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, text, href) => A(href, text));
  t = linkify(t);
  t = t.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  return t;
}

const cellsOf = (row) => row.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
const isSep = (cells) => cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
const DARK_CELLS = ['#1F2C5C', '#5B6B9A'];
function table(rows, colored) {
  const parsed = rows.map(cellsOf);
  let head = null, body = parsed.filter((r) => !isSep(r));
  if (parsed.length >= 2 && isSep(parsed[1])) { head = parsed[0]; body = parsed.slice(2).filter((r) => !isSep(r)); }
  const td = (c) => {
    const bg = colored ? heat(c) : null;
    if (!bg) return `<td>${inline(c)}</td>`;
    return `<td style="background:${bg};color:${DARK_CELLS.includes(bg) ? '#FFFFFF' : '#222A3A'}">${inline(c)}</td>`;
  };
  let h = '<div class="tbl"><table>';
  if (head) h += `<thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead>`;
  h += `<tbody>${body.map((r) => `<tr>${r.map(td).join('')}</tr>`).join('')}</tbody></table></div>`;
  return h;
}

// opts.heat が true なら、「順位」を含む見出しの下の表のセルに、heat の色をつける（月報の順位の表）
export function renderMd(text, opts = {}) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const stack = [];
  let html = '', inRank = false;
  const closeLists = (depth) => { while (stack.length > depth) html += `</${stack.pop()}>`; };
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (/^```/.test(raw.trim())) {
      closeLists(0);
      const buf = [];
      for (i++; i < lines.length && !/^```/.test(lines[i].trim()); i++) buf.push(lines[i]);
      html += `<pre>${esc(buf.join('\n'))}</pre>`;
      continue;
    }
    if (/^\s*\|/.test(raw)) {
      closeLists(0);
      const rows = [];
      for (; i < lines.length && /^\s*\|/.test(lines[i]); i++) rows.push(lines[i]);
      i--;
      html += table(rows, !!opts.heat && inRank);
      continue;
    }
    const h = raw.match(/^(#{1,6})\s+(.*)$/);
    if (h) {
      closeLists(0);
      const n = h[1].length;
      inRank = h[2].includes('順位');
      html += `<h${n}>${inline(h[2].trim())}</h${n}>`;
      continue;
    }
    const li = raw.match(/^(\s*)([-*]|\d+[.)])\s+(.*)$/);
    if (li) {
      const depth = li[1].length >= 2 ? 2 : 1;
      const type = /^\d/.test(li[2]) ? 'ol' : 'ul';
      closeLists(depth);
      if (stack.length === depth && stack[depth - 1] !== type) closeLists(depth - 1);
      while (stack.length < depth) { stack.push(type); html += `<${type}>`; }
      html += `<li>${inline(li[3])}</li>`;
      continue;
    }
    closeLists(0);
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(raw)) { html += '<hr>'; continue; }
    const q = raw.match(/^>\s?(.*)$/);
    if (q) { html += `<blockquote>${inline(q[1])}</blockquote>`; continue; }
    if (raw.trim()) html += `<p>${inline(raw.trim())}</p>`;
  }
  closeLists(0);
  return html;
}

// 次の口コミの番号（R-0001 から1つずつ）
export function nextReviewId(keys) {
  let max = 0;
  for (const k of keys) {
    const m = /^R-(\d+)$/.exec(k);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return 'R-' + String(max + 1).padStart(4, '0');
}
