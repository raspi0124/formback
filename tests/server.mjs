import http from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const logs = [];
export function fixture(url) {
  const mode = url.searchParams.get("mode") || "";
  const controls = `<label>本文<input id="text" name="text"></label><label>詳細<textarea id="memo" name="memo"></textarea></label><label>数値<input id="number" name="number" type="number"></label><label>日付<input id="date" name="date" type="date"></label><label>連絡先<input id="email" type="email" name="email"></label><label>選択<select id="select" name="select"><option value="">選択してください</option><option value="a">A</option>${mode === "missing-option" ? "" : '<option value="b">B</option>'}</select></label><label>複数<select id="multi" name="multi" multiple><option value="a">A</option><option value="b">B</option><option value="c">C</option></select></label><label><input type="checkbox" id="check" name="check">チェック</label><label><input type="checkbox" id="defaultcheck" name="defaultcheck" checked>初期チェックあり</label><label><input type="radio" id="r1" name="choice" value="1" checked>選択1</label><label><input type="radio" id="r2" name="choice" value="2">選択2</label><button id="submit" type="submit">送信</button>`;
  return `<!doctype html><html lang="ja"><meta charset="utf-8"><title>Formback 模擬フォーム</title><style>body{max-width:800px;margin:30px auto;font:16px system-ui;background:#f1f5f2;color:#163829}h1{font-size:26px}form,section{padding:20px;background:white;border-radius:12px;margin:15px 0}label{display:block;margin:12px 0}input:not([type=checkbox]):not([type=radio]),textarea,select{display:block;padding:8px;max-width:100%;min-width:240px}button{padding:10px 20px}#evidence{white-space:pre-wrap}</style><h1>Formback 模擬フォーム</h1><p>保存・復元とサイト側の送信を確認する専用ページです。</p>${mode === "react" ? '<div id="react-root"></div><script src="/react-fixture.js"></script>' : `<form id="main" action="/submitted" method="post">${mode === "late" ? "" : controls}</form>`}
<section><h2>保存しない項目</h2><form id="private"><input id="password" type="password" name="password"><input id="hidden" type="hidden" name="hidden" value="server-token"><input id="file" type="file" name="file"><input id="card" name="card-number" autocomplete="cc-number"><input id="otp" name="otp" autocomplete="one-time-code"><input id="off" name="off" autocomplete="off"><input id="disabled" name="disabled" disabled><input id="readonly" name="readonly" readonly></form><form autocomplete="off"><input id="formoff" name="formoff"></form></section>
<section><h2>検証記録</h2><pre id="evidence"></pre><p><a href="?mode=armed">イベントによる送信</a> · <a href="?mode=poll">値監視による送信</a> · <a href="?mode=react">React制御フォーム</a> · <a href="?mode=late">遅延表示</a></p></section>
<script>
window.eventDetails=[];window.evidence={input:0,change:0,click:0,focus:0,submit:0,network:0};
const mode=${JSON.stringify(mode)};
const render=()=>{document.getElementById('evidence').textContent=JSON.stringify(window.evidence,null,2)}; render();
for(const type of ['input','change','click','focus','submit']) document.addEventListener(type,e=>{
 if(!e.target.closest('form'))return;window.eventDetails.push({type,id:e.target.id,value:e.target.value,trusted:e.isTrusted,radios:[...document.querySelectorAll('input[type=radio]')].map(e=>e.checked)}); window.evidence[type]++;render();
 if(mode==='armed' && (type==='input'||type==='change')) {
  const body=JSON.stringify({type,id:e.target.id,value:e.target.value,path:location.pathname});
  fetch('/effect/fetch',{method:'POST',body}); navigator.sendBeacon('/effect/beacon',body);
  const xhr=new XMLHttpRequest();xhr.open('POST','/effect/xhr');xhr.send(body);window.evidence.network+=3;
  location.hash='event-triggered';render();
 }
},true);
document.addEventListener('submit',e=>{if(mode==='native')return;e.preventDefault();fetch('/effect/submit',{method:'POST',body:new URLSearchParams(new FormData(e.target))});window.evidence.network++;render()});
if(mode==='poll'){let last='';setInterval(()=>{const value=document.getElementById('text')?.value;if(value && value!==last){last=value;fetch('/effect/poll',{method:'POST',body:value});window.evidence.network++;render()}},100)}
if(mode==='late')setTimeout(()=>{document.getElementById('main').innerHTML=${JSON.stringify(controls)}},700);
if(mode==='preset')document.getElementById('text').value='サーバーの値';
if(mode==='bad-action')document.getElementById('main').setAttribute('action','https://[/save');
if(mode==='autofocus')document.getElementById('text').focus();
if(mode==='self-edit')setTimeout(()=>{window.selfEdits=[];document.addEventListener('input',e=>window.selfEdits.push([e.target.id,e.isTrusted]),true);document.getElementById('check').click();document.getElementById('text').focus();document.execCommand('insertText',false,'by page');window.activeBefore=navigator.userActivation.hasBeenActive},500);
if(mode==='code-label')document.getElementById('text').parentElement.firstChild.data='確認コード';
if(mode==='changed')document.getElementById('memo').name='different';
if(mode==='reorder'){const form=document.getElementById('main');form.prepend(document.getElementById('memo').parentElement)}
if(mode==='ambiguous'){const x=document.getElementById('text').cloneNode();document.getElementById('main').append(x)}
window.route=(path)=>{history.pushState({},'',path);document.getElementById('main').innerHTML=${JSON.stringify(controls)}};
</script></html>`;
}
export function startServer(
  host = process.env.HOST || "100.96.0.22",
  port = Number(process.env.PORT || 4173),
) {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://fixture");
    if (url.pathname === "/metrics") {
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(logs));
      return;
    }
    if (url.pathname === "/metrics/reset") {
      logs.length = 0;
      res.end("ok");
      return;
    }
    if (req.method === "POST") {
      let body = "";
      for await (const c of req) body += c;
      logs.push({ path: url.pathname, method: req.method, body });
      res.end("<!doctype html><title>送信済み</title>送信を受信しました");
      return;
    }
    if (url.pathname === "/react-fixture.js") {
      res.setHeader("Content-Type", "text/javascript");
      res.end(await readFile("artifacts/react-fixture.js"));
      return;
    }
    if (url.pathname === "/favicon.ico") {
      res.writeHead(204);
      res.end();
      return;
    }
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    if (url.searchParams.get("mode") === "sandbox")
      res.setHeader(
        "Content-Security-Policy",
        "sandbox allow-scripts allow-forms",
      );
    res.end(fixture(url));
  });
  return new Promise((resolve) =>
    server.listen(port, host, () => resolve(server)),
  );
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await startServer();
  console.log(
    `Fixture: http://${process.env.HOST || "100.96.0.22"}:${process.env.PORT || 4173}`,
  );
}
