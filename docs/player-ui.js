"use strict";
/* 球員附註：當季成績與歷年投打對戰（描述性紀錄，不進入估計與排序；單日回放不顯示，避免看到賽後資料） */
let playerNotes = null;
const noteRate = v => Number.isFinite(v) ? v.toFixed(3).replace(/^0/, '') : '—';
const inningsText = outs => `${Math.floor(outs / 3)}${outs % 3 ? '.' + (outs % 3) : ''}`;
function batterSeasonNote(id) {
  const r = playerNotes?.batting?.[id];
  if (!r || !r[1]) return '';
  const [, PA, AB, H, D, T, HR, BB, HBP, SF] = r;
  const avg = AB ? H / AB : NaN, obp = (AB + BB + HBP + SF) ? (H + BB + HBP) / (AB + BB + HBP + SF) : NaN, slg = AB ? (H + D + 2 * T + 3 * HR) / AB : NaN;
  return `${playerNotes.season} 打擊率 ${noteRate(avg)}・上壘率 ${noteRate(obp)}・長打率 ${noteRate(slg)}・${HR} 轟・${PA} 打席`;
}
function pitcherSeasonNote(id) {
  const r = playerNotes?.pitching?.[id];
  if (!r || !r[2]) return '';
  const [G, , outs, , ER, , SO] = r;
  return `${playerNotes.season} 防禦率 ${(ER * 27 / outs).toFixed(2)}・${inningsText(outs)} 局・${SO} 三振・${G} 場`;
}
function matchupSum(batters, pitcher) {
  const sum = [0, 0, 0, 0, 0, 0];
  for (const b of batters) (playerNotes?.h2h?.[b]?.[pitcher] || []).forEach((v, i) => { sum[i] += v; });
  return sum;
}
function matchupText([PA, H, HR, BB, HBP, SO]) {
  if (!PA) return '無對戰紀錄';
  return `${PA} 打席 ${H} 安${HR ? ` ${HR} 轟` : ''}${BB + HBP ? ` ${BB + HBP} 四死` : ''} ${SO} 三振`;
}
function playerNotesHtml(R, x, kind) {
  if (!playerNotes || R.view === 'replay') return '';
  const span = playerNotes.data_seasons?.length ? `${playerNotes.data_seasons[0]}–${playerNotes.data_seasons.at(-1)}` : '';
  if (kind === 'ph') {
    const season = batterSeasonNote(x['球員']);
    const vs = matchupText(matchupSum([x['球員']], R.situation.pitcher));
    return `<div class="player-notes">${season ? `<span>${esc(season)}</span>` : ''}<span title="${span} 例行賽對戰">對 ${N(R.situation.pitcher)}：${esc(vs)}</span></div>`;
  }
  const season = pitcherSeasonNote(x['投手']);
  const vs = matchupText(matchupSum(R.bullpen.next, x['投手']));
  return `<div class="player-notes">${season ? `<span>${esc(season)}</span>` : ''}<span title="${span} 例行賽對戰">對這 ${R.bullpen.next.length} 棒：${esc(vs)}</span></div>`;
}
function playerNotesDisclosure(R, id) {
  if(R.view==='replay')return '';
  return `<details class="player-notes-disclosure" data-player-note="${esc(id)}"><summary>季成績與對戰</summary><div role="status"></div></details>`;
}
async function openPlayerNotes(panel,R,kind) {
  if(!panel.open||panel.dataset.loaded)return;
  const content=panel.querySelector('div');
  content.textContent='載入成績…';
  try {
    const data=await json(`data/player-notes-${runtime.season}.json`,{validate(value){
      if(value.season!==runtime.season)throw batchMismatch();
    }});
    if(!panel.isConnected||S.last!==R)return;
    playerNotes=data;
    const name=kind==='pen'?'投手':'球員';
    content.innerHTML=playerNotesHtml(R,{[name]:panel.dataset.playerNote},kind);
    panel.dataset.loaded='true';
  } catch {
    if(panel.isConnected)content.textContent='暫時無法載入。請收合後重新開啟。';
  }
}
