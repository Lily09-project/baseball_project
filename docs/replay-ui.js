"use strict";
function pitcherChanges(pas){
  const last={},changes=new Set();
  for(const p of pas){if(last[p.fld_team]&&last[p.fld_team]!==(p.start_pitcher||p.pitcher))changes.add(p.pa_id);last[p.fld_team]=p.pitcher;}
  return changes;
}
const replayExtraFields=['#replayMargin','#replayBase','#replayDecision','#replayPlayer'];
function clearReplayFilters() {
  $('#lateOnly').checked=false;
  $('#onlyChanges').checked=false;
  $('#showSuggest').checked=true;
  replayExtraFields.forEach(id=>$(id).value='');
}
function visibleReplayPAs(penChanged) {
  const late = $("#lateOnly").checked, showSuggest = $("#showSuggest").checked, onlyChanges = $("#onlyChanges").checked;
  const [margin,bases,decision,player]=replayExtraFields.map(id=>$(id).value);
  const query=player.normalize('NFKC').trim().toLowerCase();
  return S.pas.filter(p => {
    if (late && p.inning < 6) return false;
    if (margin!=='' && Math.abs(p.bat_score-p.fld_score)>Number(margin))return false;
    if ((bases==='any'&&!p.bases)||(bases==='scoring'&&!(p.bases&6))||(bases==='loaded'&&p.bases!==7))return false;
    if(query&&![p.start_batter,p.start_pitcher,p.batter,p.pitcher].filter(Boolean)
      .some(id=>[id,S.replayPlayers?.[id]].filter(Boolean).some(name=>name.normalize('NFKC').toLowerCase().includes(query))))return false;
    if (!onlyChanges&&!decision) return true;
    const tm = timingFor(p.pa_id);
    const ph=p.is_ph||(p.inning>=6&&showSuggest&&tm?.phSug);
    const pen=penChanged.has(p.pa_id)||(p.inning>=6&&showSuggest&&tm?.penSug);
    return decision==='ph'?ph:decision==='pen'?pen:ph||pen;
  });
}
function replayNeighbors(visiblePAs) {
  const ordered = S.pas.map(p=>p.pa_id);
  const index = ordered.indexOf(S.pa);
  const available = new Set(visiblePAs.map(p=>p.pa_id).filter(id=>!S.replayAvailable||S.replayAvailable.has(id)));
  return {
    previous: index>0?ordered.slice(0,index).reverse().find(id=>available.has(id)):undefined,
    next: ordered.slice(index+1).find(id=>available.has(id)),
    position: index+1,
    included: visiblePAs.some(p=>p.pa_id===S.pa)
  };
}
function syncReplayNavigation(visiblePAs) {
  if (!S.pa || !$('#replayPaNavigation')) return;
  const {previous,next,position,included}=replayNeighbors(visiblePAs);
  $('#replayPaPosition').textContent=`${position}／${S.pas.length}${included?'':'（不在篩選內）'}`;
  for (const [selector,id] of [['#replayPrevious',previous],['#replayNext',next]]) {
    const button=$(selector);
    button.disabled=!id;
    button.onclick=()=>selectReplayPA(id,S.tab,{focusControl:selector});
  }
}
async function copyReplayLink() {
  const url=replayURL(S.game,S.pa,S.tab);
  const status=$('#replayShareStatus'), input=$('#replayShareURL');
  try {
    await navigator.clipboard.writeText(url.href);
    status.textContent='已複製打席連結';
  } catch {
    if (!input.isConnected) return;
    input.hidden=false;
    input.value=url.href;
    input.focus();
    input.select();
    status.textContent='請複製選取的連結';
  }
}
function selectReplayPA(pa, decision, {writeURL=true,focusRow=false,focusControl}={}) {
  if (S.mode!=='replay'||!S.pas?.some(p=>p.pa_id===pa)||(S.replayAvailable&&!S.replayAvailable.has(pa))) return;
  if (writeURL) {
    ++replayLocationGeneration;
    $('#replayLinkStatus').hidden=true;
    updateReplayURL(S.game,pa,decision);
  }
  clearResult();
  S.pa=pa;
  S.tab=decision;
  historyDisclosure.select(pa);
  renderPAs();
  if (focusRow) $(`#paList [data-p="${pa}"]`)?.focus();
  return run(()=>api(`api/replay?pa=${pa}&decision=${decision}`),'replay',{focusControl});
}
function renderPAs() {
  if (!S.pas) return;
  if(typeof PlayerIdentity!=='undefined'&&S.mode==='replay')PlayerIdentity.setContext(S.replayPlayers||{});
  let html = "", lastKey = "";
  // 實際換投：與同一防守隊上一打席的投手不同（第一個打席除外）
  const penChanged = pitcherChanges(S.pas);
  const visiblePAs=visibleReplayPAs(penChanged);
  const showSuggest=$("#showSuggest").checked;
  $("#replayCount").textContent=`${visiblePAs.length}／${S.pas.length} 個打席`;
  $("#replayReset").hidden=!($("#lateOnly").checked||$("#onlyChanges").checked||!showSuggest||replayExtraFields.some(id=>$(id).value));
  for (const p of visiblePAs) {
    const tm = showSuggest && p.inning>=6 ? timingFor(p.pa_id) : null;
    const key = `${p.inning}-${p.half}`;
    if (key !== lastKey) {
      html += `<div class="inning-h">${p.inning} 局${p.half === "away" ? "上" : "下"}・${esc(p.bat_team)} 攻擊</div>`;
      lastKey = key;
    }
    const off = S.replayAvailable && !S.replayAvailable.has(p.pa_id);
    html += `<button type="button" class="item ${S.pa === p.pa_id ? "on" : ""} ${off ? "off" : ""}" data-p="${p.pa_id}" aria-pressed="${S.pa === p.pa_id}" ${off ? 'disabled title="此打席完整評估尚未匯出"' : ""}>
      <span class="pa-state" role="img" aria-label="${p.outs} 出局・${BASES[p.bases]}">${miniDiamond(p.bases)}<span class="pa-outs" aria-hidden="true">${[1,2].map(i=>`<i class="${i<=p.outs?'on':''}"></i>`).join('')}</span></span>
      <span>${N(p.start_batter||p.batter)}</span>
      ${p.is_ph ? `<span class="chip tag-ph" data-replay-kind="ph">實際代打</span>` : ""}
      ${penChanged.has(p.pa_id) ? `<span class="chip tag-ph" data-replay-kind="pen">實際換投</span>` : ""}
      ${tm?.penSug ? `<span class="chip tag-sys" data-replay-kind="pen" title="系統建議換上 ${N(tm.penBest)}（${sign(tm.penGain)} 百分點）">建議換投<span class="sr-only">：換上 ${N(tm.penBest)}，${sign(tm.penGain)} 百分點</span></span>` : ""}
      ${tm?.phSug ? `<span class="chip tag-sys" data-replay-kind="ph" title="系統建議 ${N(tm.phBest)} 代打（${sign(tm.phGain)} 百分點）">建議代打<span class="sr-only">：${N(tm.phBest)} 代打，${sign(tm.phGain)} 百分點</span></span>` : ""}
      ${historyDisclosure.pa===p.pa_id&&historyDisclosure.outcome?`<span class="mut" style="margin-left:auto;font-size:12px">${esc(resultLabel(p.result))}</span>`:''}</button>`;
  }
  $("#paList").innerHTML = html || '<p class="empty">目前篩選沒有符合的打席，可選「顯示全部」。</p>';
  $$("#paList .item:not(.off)").forEach((el) => el.onclick = event => {
    const pa=el.dataset.p, p=S.pas.find(p=>p.pa_id===pa);
    const requested=event?.target?.closest?.('[data-replay-kind]')?.dataset.replayKind;
    return selectReplayPA(pa,requested||(p?.is_ph?'ph':penChanged.has(pa)?'pen':S.tab||'ph'),{focusRow:true});
  });
  syncReplayNavigation(visiblePAs);
  syncReviewSteps();
}

/* ---------------- 結果呈現 ---------------- */
