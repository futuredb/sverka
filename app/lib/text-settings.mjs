export const defaultFontAliases='SB Sans Text = sbsans\nSB Sans Display = sbsansdisplay';
const key=value=>String(value||'').split(',')[0].replace(/["'\s_-]/g,'').toLowerCase();
export function sameFont(a,b,aliases=''){
 const groups=String(aliases).split(/[;\n]/).map(line=>line.split('=').map(key).filter(Boolean)).filter(g=>g.length>1);
 const ka=key(a),kb=key(b);return ka===kb||groups.some(g=>g.includes(ka)&&g.includes(kb));
}
// Explicit culinary vocabulary. Unknown capitalized words are still spellchecked.
export const menuWords=new Set('латте фраппе эспрессо эспрессо-тоник крем-брюле тарт тарта тарты сэндвич сэндвича сэндвичи мортаделла мортаделлой мортаделлы страчателла страчателлой страчателлы флэт флэт-уайт фокачча фокаччи фокаччей'.split(' '));
