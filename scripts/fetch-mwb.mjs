// Atualiza mwb.json com a programação semanal da reunião Vida e Ministério (jw.org):
// período, leitura bíblica da semana e imagem de capa. Rodado pelo GitHub Actions (sem dependências).
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const BASE = 'https://www.jw.org';
const LIB = `${BASE}/pt/biblioteca/jw-apostila-do-mes/`;
const OUT = new URL('../mwb.json', import.meta.url);
const MESES = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const MES_NOME = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const norm = s => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const pad = n => String(n).padStart(2, '0');

export function decodeHtml(s) {
  return s.replace(/<[^>]*>/g, '').replace(/&nbsp;|&#160;| /g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/\s+/g, ' ').trim();
}
// "…-para-30-de-novembro-6-de-dezembro-de-2026" -> { start:'2026-11-30', end:'2026-12-06' }
export function parseWeekUrl(url) {
  let seg; try { seg = decodeURIComponent(url.replace(/[#?].*$/, '').replace(/\/$/, '').split('/').pop()); } catch { return null; }
  const m = norm(seg).match(/para-(\d{1,2})(?:-de-([a-z]+))?(?:-de-(\d{4}))?-(\d{1,2})-de-([a-z]+)-de-(\d{4})$/);
  if (!m) return null;
  const [, d1, mo1, y1, d2, mo2, y2] = m, im2 = MESES.indexOf(mo2); if (im2 < 0) return null;
  const im1 = mo1 ? MESES.indexOf(mo1) : im2; if (im1 < 0) return null;
  const year2 = +y2, year1 = y1 ? +y1 : (im1 > im2 ? year2 - 1 : year2);
  return { start: `${year1}-${pad(im1 + 1)}-${pad(+d1)}`, end: `${year2}-${pad(im2 + 1)}-${pad(+d2)}` };
}
export function labelOf(start, end) {
  const [ys, ms, ds] = start.split('-').map(Number), [ye, me, de] = end.split('-').map(Number);
  if (ys === ye && ms === me) return `${ds}-${de} de ${MES_NOME[me - 1]}`;
  return `${ds} de ${MES_NOME[ms - 1]}–${de} de ${MES_NOME[me - 1]}`;
}
export function ogImage(html) {
  for (const tag of html.match(/<meta[^>]+>/gi) || []) if (/property=["']og:image["']/i.test(tag)) { const m = tag.match(/content=["']([^"']+)["']/i); if (m) return m[1]; }
  return '';
}
// primeira âncora para a Bíblia cujo texto é "LIVRO 1-2" em maiúsculas
export function readingOf(html) {
  for (const m of html.matchAll(/<a\b[^>]*href=["']([^"']*\/biblia\/[^"']*)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const text = decodeHtml(m[2]);
    if (/^[A-ZÀ-Ý0-9ºª. ]+ \d[\d:,\-–— ]*$/.test(text)) return { reading: text, readingUrl: new URL(decodeHtml(m[1]).replace(/&amp;/g, '&'), BASE).href };
  }
  return null;
}
export function weekLinks(html, issueSlug) {
  const out = new Set();
  for (const m of html.matchAll(/href=["']([^"']+)["']/gi)) {
    let u; try { u = new URL(m[1].replace(/&amp;/g, '&'), BASE).href; } catch { continue; }
    let dec = u; try { dec = decodeURIComponent(u); } catch { /* mantém */ }
    if (dec.includes(`/${issueSlug}/`) && /Programa[^/]*Reuni/i.test(dec) && parseWeekUrl(u)) out.add(u);
  }
  return [...out];
}
async function get(url, tries = 3) {
  for (let i = 1; i <= tries; i++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; meu-relatorio-bot/1.0)', 'accept-language': 'pt-BR,pt;q=0.9' }, signal: AbortSignal.timeout(30000) });
      if (r.status === 404) return null;
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.text();
    } catch (e) { if (i === tries) { console.warn('falha em', url, e.message); return undefined; } await new Promise(r => setTimeout(r, 1500 * i)); }
  }
}
function issueSlugs(now = new Date()) { // apostila bimestral: janeiro-fevereiro-2026-mwb, …
  const slugs = new Set();
  for (let k = -2; k <= 4; k += 2) {
    const d = new Date(now.getFullYear(), now.getMonth() + k, 1), a = d.getMonth() - (d.getMonth() % 2);
    slugs.add(`${norm(MES_NOME[a])}-${norm(MES_NOME[a + 1])}-${d.getFullYear()}-mwb`);
  }
  return [...slugs].map(s => s.replace('marco', 'março'));
}
async function main() {
  let old = { weeks: [] }; try { old = JSON.parse(await readFile(OUT, 'utf8')); } catch { /* primeira vez */ }
  const byStart = new Map((old.weeks || []).map(w => [w.start, w]));
  const slugs = new Set(issueSlugs());
  const lib = await get(LIB); if (lib) for (const m of lib.matchAll(/jw-apostila-do-mes\/([a-z%0-9-]+-\d{4}-mwb)\//gi)) slugs.add(decodeURIComponent(m[1]));
  let loaded = 0;
  for (const slug of slugs) {
    const html = await get(`${LIB}${encodeURIComponent(slug).replace(/%2F/g, '/')}/`); if (html === null || html === undefined) continue; loaded++;
    for (const url of weekLinks(html, slug)) {
      const span = parseWeekUrl(url), have = byStart.get(span.start);
      if (have && have.reading && have.image) continue;
      const page = await get(url); if (!page) continue;
      const rd = readingOf(page), img = ogImage(page);
      if (!rd && !img) { console.warn('sem leitura/imagem em', url); continue; }
      byStart.set(span.start, { start: span.start, end: span.end, label: labelOf(span.start, span.end), reading: rd?.reading || '', readingUrl: rd?.readingUrl || '', image: img, url });
      console.log('semana', span.start, rd?.reading || '(sem leitura)');
    }
  }
  if (!loaded) { console.error('Nenhuma apostila acessível.'); process.exit(1); }
  const weeks = [...byStart.values()].sort((a, b) => a.start.localeCompare(b.start));
  if (JSON.stringify(weeks) === JSON.stringify(old.weeks)) { console.log('Sem mudanças.'); return; }
  await writeFile(OUT, JSON.stringify({ updated: new Date().toISOString().slice(0, 10), weeks }, null, 1) + '\n');
  console.log(`mwb.json atualizado (${weeks.length} semanas).`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
