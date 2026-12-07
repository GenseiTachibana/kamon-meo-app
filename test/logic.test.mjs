// アプリ「花紋マップ」の判断の部分（logic.js）の試験。実行：node --test test/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nameCheck, nextState, actionsFor, withRetry, heat, nextReviewId, renderMd } from '../logic.js';

// 部屋の 仕組み/名前の目印.json と同じ中身（アプリは本番では GitHub から読む）
const MARKS = {
  '止める': ['ローカル\\s*ガイド', '件の\\s*クチコミ', 'クチコミ\\s*[\\d,]+\\s*件', '件の写真', '写真\\s*[\\d,]+\\s*枚', 'オーナーからの返信'],
  '確かめる': ['さん', '様', '氏', '\\d+ ?(か月|ヶ月|週間|日|年|時間|分)前'],
};

test('止める目印', () => assert.ok(nameCheck('山田太郎\nローカルガイド・12件のクチコミ\nよかった', MARKS).block.length));
// 2026-12-07 最後の見直し：書いた人の行の書き方は1つではない。「止める」も正規表現で見る
test('止める目印（クチコミ 3 件・写真 1 枚の形）', () => {
  assert.ok(nameCheck('山田太郎\nクチコミ3件・写真1枚\nよかった', MARKS).block.length);
  assert.ok(nameCheck('山田太郎\nクチコミ 3 件\n1 か月前\n丁寧でした', MARKS).block.length);
  assert.ok(nameCheck('山田太郎\nローカル ガイド・クチコミ 12 件・写真 3 枚\n丁寧でした', MARKS).block.length);
});
test('本文の数字や「写真」だけでは止めない', () => {
  assert.equal(nameCheck('相談は3件目でしたが、写真で書類を送れて助かりました。', MARKS).block.length, 0);
});
test('確かめる目印', () => { const r = nameCheck('田中さんが親切', MARKS); assert.equal(r.block.length, 0); assert.ok(r.confirm.length); });
test('半角カナや全角の数字も、文字をそろえてから見る', () => {
  assert.deepEqual(nameCheck('ﾛｰｶﾙｶﾞｲﾄﾞ', MARKS).block, ['ローカルガイド']);
  assert.deepEqual(nameCheck('３か月前\nとても丁寧でした', MARKS).confirm, ['3か月前']);
});
test('目印がなければ空', () => assert.deepEqual(nameCheck('説明がわかりやすかった', MARKS), { block: [], confirm: [] }));

test('投稿の動き', () => {
  assert.equal(nextState('投稿', '承認待ち', '承認'), '承認'); assert.equal(nextState('投稿', '承認', '貼った'), '貼った');
  assert.throws(() => nextState('投稿', '承認待ち', '貼った')); });
test('投稿の直してほしい・出さない', () => {
  assert.equal(nextState('投稿', '承認待ち', '直してほしい'), '直してほしい');
  assert.equal(nextState('投稿', '承認待ち', '出さない'), '出さない');
  assert.throws(() => nextState('投稿', '貼った', '承認'));
});
test('返信の動き', () => {
  assert.equal(nextState('返信', '承認待ち', '承認'), '承認');
  assert.equal(nextState('返信', '承認待ち', '直してほしい'), '直してほしい');
  assert.equal(nextState('返信', '承認', '返した'), '返した');
  assert.throws(() => nextState('返信', '下書き待ち', '承認'));
});
test('登録の動き', () => { assert.equal(nextState('登録', '承認待ち', '承認'), '承認（作業待ち）'); assert.equal(nextState('登録', '承認（作業待ち）', '済んだ'), '済み'); });
test('登録の見送り・質問', () => {
  assert.equal(nextState('登録', '承認待ち', '見送り'), '見送り');
  assert.equal(nextState('登録', '承認待ち', '質問'), '質問中');
});
test('手順とお願いの動き', () => {
  assert.equal(nextState('手順', '自動で反映済み', '質問'), '質問中');
  assert.equal(nextState('お願い', 'お願い中', '済んだ'), '済み');
  assert.equal(nextState('お願い', 'お願い中', '質問'), '質問中');
  assert.throws(() => nextState('手順', '質問中', '質問'));
});
test('知らない種類と操作は止める', () => {
  assert.throws(() => nextState('写真', '承認待ち', '承認'));
  assert.throws(() => nextState('投稿', '承認待ち', '消す'));
});

test('取り直して当て直す', async () => {
  let remote = { data: { a: 1 }, sha: '1' }, first = true;
  const load = async () => structuredClone(remote);
  const save = async (d) => { if (first) { first = false; remote = { data: { ...remote.data, b: 2 }, sha: '2' }; throw { status: 409 }; } remote = { data: d, sha: '3' }; };
  await withRetry(load, save, (d) => ({ ...d, c: 3 })); assert.deepEqual(remote.data, { a: 1, b: 2, c: 3 }); });
test('当て直すときは、最新の sha で保存する', async () => {
  let remote = { data: {}, sha: '1' }; const used = [];
  const load = async () => structuredClone(remote);
  const save = async (d, sha) => { used.push(sha); if (used.length === 1) { remote = { data: { x: 1 }, sha: '2' }; throw { status: 409 }; } remote = { data: d, sha: '3' }; };
  await withRetry(load, save, (d) => ({ ...d, y: 2 }));
  assert.deepEqual(used, ['1', '2']); assert.deepEqual(remote.data, { x: 1, y: 2 });
});
test('ぶつかり続けたら、決めた回数でやめて知らせる', async () => {
  let saves = 0;
  const load = async () => ({ data: {}, sha: 's' });
  const save = async () => { saves++; throw { status: 409 }; };
  await assert.rejects(withRetry(load, save, (d) => d, 3)); assert.equal(saves, 3);
});
test('ぶつかった以外の失敗は、やり直さずにそのまま知らせる', async () => {
  let saves = 0;
  const load = async () => ({ data: {}, sha: 's' });
  const save = async () => { saves++; throw new Error('KEY'); };
  await assert.rejects(withRetry(load, save, (d) => d), /KEY/); assert.equal(saves, 1);
});
test('当てる前の確かめで止めたら、保存しない', async () => {
  let saves = 0;
  const load = async () => ({ data: { s: '承認' }, sha: 's' });
  const save = async () => { saves++; };
  await assert.rejects(withRetry(load, save, () => { throw new Error('すでに処理されています'); }), /すでに処理/);
  assert.equal(saves, 0);
});

test('色', () => { assert.equal(heat('2'), '#1F2C5C'); assert.equal(heat('12（↑3）'), '#C9D0E3'); assert.equal(heat('圏外'), '#EEEEEE'); assert.equal(heat('北2'), null); });
test('色の境目', () => {
  assert.equal(heat('3'), '#1F2C5C'); assert.equal(heat('4'), '#5B6B9A'); assert.equal(heat('10（新）'), '#5B6B9A');
  assert.equal(heat('11'), '#C9D0E3'); assert.equal(heat('20（↓2）'), '#C9D0E3');
  assert.equal(heat('圏外（外）'), '#EEEEEE'); assert.equal(heat('２'), '#1F2C5C');
  assert.equal(heat(''), null); assert.equal(heat('21'), null); assert.equal(heat(undefined), null);
});

test('口コミの番号', () => assert.equal(nextReviewId(['R-0001', 'R-0009']), 'R-0010'));
test('口コミの番号（最初と、ほかのキーがあるとき）', () => {
  assert.equal(nextReviewId([]), 'R-0001');
  assert.equal(nextReviewId(['R-0002', 'メモ', 'R-0012']), 'R-0013');
});

test('その状態で押せる操作（画面のボタン）', () => {
  assert.deepEqual(actionsFor('投稿', '承認待ち'), ['承認', '直してほしい', '出さない']);
  assert.deepEqual(actionsFor('投稿', '承認'), ['貼った']);
  assert.deepEqual(actionsFor('登録', '承認待ち'), ['承認', '見送り', '質問']);
  assert.deepEqual(actionsFor('返信', '下書き待ち'), []);
  assert.deepEqual(actionsFor('写真', '承認待ち'), []);
});

test('md：文字はそのまま見せる（タグとして動かさない）', () => {
  const h = renderMd('<script>alert(1)</script> & "x"');
  assert.ok(!h.includes('<script>')); assert.match(h, /&lt;script&gt;/); assert.match(h, /&amp; &quot;x&quot;/);
});
test('md：見出し・箇条書き・太字・リンク', () => {
  const h = renderMd('## 今週\n- **大事** なこと\n- [花紋](https://kamon-law.com/)\n1. ひとつ目');
  assert.match(h, /<h2>今週<\/h2>/); assert.match(h, /<li><strong>大事<\/strong> なこと<\/li>/);
  assert.match(h, /<a href="https:\/\/kamon-law.com\/" target="_blank" rel="noopener noreferrer">花紋<\/a>/);
  assert.match(h, /<ol><li>ひとつ目<\/li><\/ol>/);
});
test('md：リンクは http と https だけ', () => assert.ok(!renderMd('[x](javascript:alert(1))').includes('href')));
test('md：文の中の URL もリンクにする（全角のかっこは含めない）', () => {
  const h = renderMd('出典（https://support.google.com/business/answer/1?hl=ja&x=1）');
  assert.match(h, /<a href="https:\/\/support.google.com\/business\/answer\/1\?hl=ja&amp;x=1" target="_blank" rel="noopener noreferrer">/);
  assert.match(h, /<\/a>）/);
});
test('md：表', () => {
  const h = renderMd('| 地点 | 弁護士 |\n|---|---|\n| 北2 | 2 |');
  assert.match(h, /<table>/); assert.match(h, /<th>地点<\/th>/); assert.match(h, /<td>北2<\/td>/); assert.match(h, /<td>2<\/td>/);
});
test('md：順位の見出しの下の表だけ色をつける', () => {
  const md = '## 順位（弁護士）\n| 地点 | 西 |\n|---|---|\n| 北2 | 2 |\n| 中 | 5（↑1） |\n\n## 口コミ\n| お願いした | 届いた |\n|---|---|\n| 3 | 2 |';
  const h = renderMd(md, { heat: true });
  assert.match(h, /<td style="background:#1F2C5C;color:#FFFFFF">2<\/td>/);
  assert.match(h, /<td style="background:#5B6B9A;color:#FFFFFF">5（↑1）<\/td>/);
  assert.match(h, /<td>北2<\/td>/);
  assert.match(h, /<td>3<\/td>/); // 口コミの表には色をつけない
});
test('md：heat を頼まなければ色をつけない', () => assert.ok(!renderMd('## 順位\n| a |\n|---|\n| 2 |').includes('background')));
test('md：明るい色のセルの文字は濃い色', () => {
  const h = renderMd('## 順位\n| a | b |\n|---|---|\n| 15 | 圏外 |', { heat: true });
  assert.match(h, /<td style="background:#C9D0E3;color:#222A3A">15<\/td>/);
  assert.match(h, /<td style="background:#EEEEEE;color:#222A3A">圏外<\/td>/);
});
