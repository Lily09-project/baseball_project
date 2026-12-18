"use strict";
/* 候選列的「依據」：季成績與對戰（點開才載入）、樣本與數據、代打後的守備，收在同一個展開區 */
function rowEvidence(R,x,kind) {
  const pen=kind==='pen', name=x[pen?'投手':'球員'], cur=x['角色']===(pen?'場上':'現任'), live=R.view!=='replay';
  const items=[['樣本',`${countNumber(x['樣本球數'])} 球${pen?'':' · '+esc(x['可信度'])+'樣本'}`]];
  if(!pen&&Number.isFinite(x['預估勝率']))items.push(['相對聯盟平均',esc(deltaLabel(x['預估勝率']))]);
  if(pen)items.push(['失分價值',`${fixedNumber(x['預估失分'])} 分${x['疲勞調整']>.0005?'（含疲勞 +'+x['疲勞調整'].toFixed(3)+'）':''}`]);
  if(!pen&&!cur&&live)items.push(['若代打',`${N(name)} 承接原棒次；下個守備半局：${fieldingMessage(x)}`]);
  return `<details class="row-evidence"${live?` data-player-note="${esc(name)}"`:''}><summary>依據</summary>${live?'<div class="row-evidence-notes" role="status"></div>':''}<dl>${items.map(([k,v])=>`<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl></details>`;
}
function phTable(R) {
  const c = R.candidates;
  const scale = Math.max(0.3, ...c.map((x) => x["相對現任"]).filter(Number.isFinite).map(Math.abs));
  const keep = visibleRows(R, "ph", c.map(x => x["球員"]), c.map(x => x["角色"] === "現任" || x["球員"] === S.bestName));
  const rows = c.map((x, i) => {
    const cur = x["角色"] === "現任", best = x["球員"] === S.bestName;
    const d = x["守備"];
    return `<tr data-batter="${esc(x["球員"])}" class="${cur ? "cur" : ""} ${best ? "best-row" : ""} ${keep[i] ? "" : "more-row"}">
      <td class="ncell"><span class="role">${cur ? "現任" : "代打"}</span>${cur?'':comparisonCircle(R,"ph",x["球員"])}${officialPlayerLink(x["球員"])} ${handChip(x["打擊"])}${best ? `<span class="best">估計較佳</span>` : ""}${rowDetailButton(x["球員"])}
        <div class="parts">${x["可守"] && x["可守"] !== "-" ? x["可守"].split(",").map((p) => esc(posName(p))).join("・") : "無守位紀錄（限 DH）"}</div>${reasonsHtml(batterReasons(x, R))}<div class="row-tools">${rowEvidence(R,x,"ph")}</div></td>
      <td class="evaluation-score">${scoreBadge(x["價值分數"], `面對 ${R.situation.pitcher} 的比較池百分位`)}</td>
      <td class="evaluation-value"><span class="mobile-value-label">${cur?'現任基準':'相對現任'}</span><div class="vcell"><span class="vnum num ${cls(cur?0:x['相對現任'],.02)}">${cur?'基準':deltaMarkup(x['相對現任'])}</span>${dbar(cur?0:x['相對現任'],0,scale)}</div></td>
      <td class="evaluation-warning"><div class="def"><span class="d ${d}">${d === "ok" ? "✓" : d === "warn" ? "!" : d === "unknown" ? "?" : "✕"}</span><span>${fieldingMessage(x,cur)}</span></div></td>
    </tr>`;
  }).join("");
  return `<div class="card-b" style="padding-bottom:0">${scoreLegend(c.find(x => x["角色"] === "現任"), "球員")}</div><table class="t evaluation-table${rowsCollapsed(R, "ph", keep) ? " rows-collapsed" : ""}"><thead><tr><th>球員</th><th title="比較池百分位；不是成功機率">價值分數</th><th>勝率變化（相對現任）</th><th>守備檢查</th></tr></thead><tbody>${rows}</tbody></table>${rowsToggle(R, "ph", keep, "人")}`;
}

function rowDetailButton(name) {
  return `<button type="button" class="row-detail" data-row-detail aria-label="看對決：${N(name)}">看對決</button>`;
}

function penTable(R) {
  const rows = R.bullpen.rows;
  const scale = Math.max(0.5, ...rows.map((x) => x["守方勝率增減"]).filter(Number.isFinite).map(Math.abs));
  const keep = visibleRows(R, "pen", rows.map(x => x["投手"]), rows.map(x => x["角色"] === "場上"));
  const body = rows.map((x, i) => {
    const cur = x["角色"] === "場上";
    const best = !cur && i === 1 && x["守方勝率增減"] > 0;
    return `<tr data-pitcher="${esc(x["投手"])}" class="${cur ? "cur" : ""} ${keep[i] ? "" : "more-row"}">
      <td class="ncell" title="樣本 ${x["樣本球數"]} 球"><span class="role">${cur ? "場上" : "牛棚"}</span>${cur?'':comparisonCircle(R,"pen",x["投手"])}${officialPlayerLink(x["投手"])} ${handChip(x["投"] || "U")}${best ? `<span class="best">估計較佳</span>` : ""}${rowDetailButton(x["投手"])}
        <div class="parts">${cur ? `本場已投 ${x["用球數"] ?? "—"} 球` : "未登板"}</div>${reasonsHtml(pitcherReasons(x, R))}<div class="row-tools">${rowEvidence(R,x,"pen")}</div></td>
      <td class="evaluation-score">${scoreBadge(x["價值分數"], '對上後續打者的比較池百分位')}</td>
      <td class="evaluation-value"><span class="mobile-value-label">${cur?'現任基準':'相對現任'}</span><div class="vcell"><span class="vnum num ${cls(x["守方勝率增減"], 0.02)}">${cur ? "基準" : deltaMarkup(x["守方勝率增減"])}</span>${dbar(x["守方勝率增減"], 0, scale)}</div></td>
      <td class="evaluation-warning">${x["疲勞"] === "-" ? `<span class="mut">—</span>` : `<span class="chip c-中">${esc(x["疲勞"])}</span>`}</td></tr>`;
  }).join("");
  return `<div class="card-b mut" style="font-size:12px;padding-bottom:0">打者：${R.bullpen.next.map(N).join("、")}<div style="margin-top:6px">${scoreLegend(R.bullpen.rows.find(x => x["角色"] === "場上"), "投手")}</div></div>
    <table class="t evaluation-table${rowsCollapsed(R, "pen", keep) ? " rows-collapsed" : ""}"><caption class="sr-only">固定 ${R.bullpen.next.length} 個打席比較。</caption><thead><tr><th>投手</th><th title="比較池百分位；不是成功機率">價值分數</th><th>勝率變化（相對現任）</th><th>疲勞／警示</th></tr></thead><tbody>${body}</tbody></table>${rowsToggle(R, "pen", keep, "位投手")}`;
}

function mixCard(R) {
  const mix = R.pitch_mix;
  const defaultHand=R.mix_hand||'R';
  const panel = h => {
    if (!mix?.[h]) return '<p class="mut">此側資料未提供。</p>';
    if(!mix[h].n)return '<p class="mut">此側沒有可用個人逐球紀錄；對決估計採聯盟回退。</p>';
    const cells = mix[h].cells;
    const groups = GROUPS.map(g => ({g, hi:cells[g+'高中'] || 0, lo:cells[g+'低'] || 0})).sort((a,b) => (b.hi+b.lo)-(a.hi+a.lo));
    return `<p class="mix-count">有效樣本 ${mix[h].n} 球 · 主要球種：${esc(groups[0].g)}${groups[1].hi+groups[1].lo > 0 ? `、${esc(groups[1].g)}` : ''}</p><div class="arsenal-grid">${groups.map(({g,hi,lo}) => `<article class="arsenal-pitch" style="--pitch-color:${GROUP_COLOR[g]}"><h3>${esc(g)}</h3><strong class="num">${((hi+lo)*100).toFixed(1)}<small>%</small></strong><div class="arsenal-meter" aria-hidden="true"><i style="width:${(hi+lo)*100}%"></i></div><p>中高區 ${(hi*100).toFixed(1)}% · 低球 ${(lo*100).toFixed(1)}%</p></article>`).join('')}</div>`;
  };
  return `<section class="card arsenal-card"><div class="card-h"><h2 data-icon="ball">${N(R.situation.pitcher)} 的球路</h2><div class="mix-switch" role="group" aria-label="球路面對的打者"><button type="button" data-mix-hand="R" aria-pressed="${defaultHand==='R'}">對右打</button><button type="button" data-mix-hand="L" aria-pressed="${defaultHand==='L'}">對左打</button></div></div><div class="card-b"><div data-mix-panel="R" ${defaultHand==='R'?'':'hidden'}>${panel('R')}</div><div data-mix-panel="L" ${defaultHand==='L'?'':'hidden'}>${panel('L')}</div><p class="mix-count">四類球種的模型配球估計；高低區為比例分類。</p></div></section>`;
}
function bindMixSwitch() {
  $$('[data-mix-hand]').forEach(button => button.onclick = () => {
    $$('[data-mix-hand]').forEach(b => b.setAttribute('aria-pressed', String(b === button)));
    $$('[data-mix-panel]').forEach(panel => { panel.hidden = panel.dataset.mixPanel !== button.dataset.mixHand; });
  });
}
