"use strict";
/* 有本機伺服器（python server.py）時呼叫 API；否則（GitHub Pages）用瀏覽器內的 Engine 與預先計算的回放資料。 */
let STATIC = false;
const cache = Object.create(null);
// Older mobile browsers can fetch normally even without AbortSignal.timeout.
const timeoutOptions = ms => typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function" ? {signal:AbortSignal.timeout(ms)} : {};
async function fetchTimed(url, options = {}, ms = 30000) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') return fetch(url, {...options, ...timeoutOptions(ms)});
  if (typeof AbortController === 'undefined') return fetch(url, options);
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), ms);
  try { return await fetch(url, {...options, signal:controller.signal}); } finally { clearTimeout(timer); }
}
const activeBatchId=()=>Engine.model()?.batch_id||S.batch_id;
function batchMismatch(){const error=new Error('資料與模型批次不同，請重新載入完整版本');error.code='BATCH_MISMATCH';return error;}
async function json(url, {reload=false, replayBatch, validate}={}) {
  if (reload) delete cache[url];
  let request = cache[url];
  if (!request) {
    request = fetchTimed(url, {cache:"no-cache"}).then(response => {
      if (!response.ok) throw new Error(response.status + " " + url);
      return response.json();
    });
    if (Object.keys(cache).length >= 128) delete cache[Object.keys(cache)[0]];
    cache[url] = request;
  }
  // Share network reads only. Every consumer checks its own batch and schema.
  try {
      const data = await request;
      if (replayBatch !== undefined) {
        if (replayBatch !== null && data?.batch_id !== replayBatch) throw batchMismatch();
      } else {
        const identity=typeof Engine!=='undefined'?activeBatchId():S.batch_id;
        const bound=/data\/(?:model-evaluation|timing-\d{4}|default-lineups-\d{4}|history-context-\d{4}-\d{2}-\d{2}|fielding-plans-\d{4}-\d{2}-\d{2}|player-numbers-\d{4}|cpbl-players)\.json$/.test(url);
        if(identity&&((data?.batch_id&&data.batch_id!==identity)||(bound&&data?.batch_id!==identity)))throw batchMismatch();
      }
      if(validate)validate(data);
      return data;
  } catch (error) {
    if (cache[url] === request) delete cache[url];
    throw error;
  }
}
async function staticApi(path, body) {
  const u = new URL(path, location.href), q = (k) => u.searchParams.get(k);
  const M = Engine.model();
  switch (u.pathname.split("/").pop()) {
    case 'meta': return { runtime:M.runtime, teams:M.teams, players:M.players, training_version:M.training_version, engine_contract:M.engine_contract, batch_id:M.batch_id };
    case "team": return M.rosters[q("team")];
    case "games": {
      const t = q("team");
      return (await historyReplayIndex()).schedule.filter(g => g.away === t || g.home === t);
    }
    case "game": {
      const date=HISTORY_DATE, id=q("game"), index=await historyReplayIndex(date);
      if(!Object.hasOwn(index.games,id))throw Error('此場比賽不在回放日');
      const g=await historyJSON(id+'.json',{date});
      if(g.date!==date||g.game!==id)throw batchMismatch();
      return g.pas.map(p=>({...p,batter_display:g.players?.[p.start_batter||p.batter],pitcher_display:g.players?.[p.start_pitcher||p.pitcher],
        final_batter_display:g.players?.[p.batter],final_pitcher_display:g.players?.[p.pitcher]}));
    }
    case "replay": {
      const pa = q("pa"), date=HISTORY_DATE;
      const index=await historyReplayIndex(date);
      if(!Object.hasOwn(index.files,pa))throw Error('此打席不在回放日');
      const bundle=await historyJSON(index.files[pa],{date});
      if(bundle.date!==date||bundle.pa_id!==pa)throw batchMismatch();
      const decision=q('decision')==='pen'?'pen':'ph',r=decision==='pen'?(bundle.pen||bundle.ph):bundle.ph;
      if(r.batch_id!==index.batch_id||r.ml_cutoff!==index.ml_cutoff||r.model_cutoff!==date)throw batchMismatch();
      return {...r,candidates:archivedCatcherNotes(r.candidates),replay_context:{...r.replay_context,decision}};
    }
    case "evaluate": return Engine.evaluate(body);
    case "detail": {
      const key = `${q("batter")}|${q("pitcher")}`;
      if (S.last && S.last.details && S.last.details[key]) return S.last.details[key];
      if (S.last?.view === "replay") throw new Error("此歷史對決明細未匯出；不使用全季資料補缺");
      return Engine.detail(q("batter"), q("pitcher"));
    }
  }
  throw new Error("unknown " + path);
}

async function api(path, body) {
  const route=path.split('?')[0];
  if (STATIC || ['api/games','api/game','api/replay'].includes(route) || (route==='api/detail'&&S.last?.view==='replay')) return staticApi(path, body);
  const res = await fetchTimed(path, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}, 120000);
  const j = await res.json();
  if (!res.ok || j.error) throw new Error(j.error || res.statusText);
  if(S.batch_id&&j.batch_id&&S.batch_id!==j.batch_id)throw batchMismatch();
  return j;
}
async function team(name) {
  if (!S.roster[name]) S.roster[name] = await api(`api/team?team=${encodeURIComponent(name)}`);
  if(typeof PlayerIdentity!=='undefined')PlayerIdentity.registerRoster(name,S.roster[name]);
  return S.roster[name];
}
