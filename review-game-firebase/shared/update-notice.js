// 새 버전 알림: 이 페이지(와 공용 스크립트)가 배포로 바뀌었으면 화면 아래에 "새로고침" 안내 띠를 띄운다.
// - 자동으로 새로고침하지 않는다(연습·게임 도중 화면이 초기화되면 안 되므로). 학생이 쉬는 타이밍에 직접 누른다.
// - 파일 본문의 해시가 처음과 달라졌는지 비교한다(헤더는 배포마다 바뀌어서 쓰지 않음).
// 사용: <script src="(상대경로)/shared/update-notice.js" defer></script>
(function(){
  'use strict';
  if(window.__updateNoticeLoaded) return;
  window.__updateNoticeLoaded = true;

  var POLL_MS = 90 * 1000;      // 화면이 보이는 동안 이 간격으로 확인
  var scriptSrc = (document.currentScript && document.currentScript.src) || '';
  var sharedDir = scriptSrc ? scriptSrc.replace(/[^\/]*$/, '') : '';
  var pageUrl = location.origin + location.pathname;   // 쿼리·해시는 빼고 페이지 파일만
  var watch = [pageUrl];
  if(sharedDir){ ['lib.js', 'pets.js', 'titles.js'].forEach(function(f){ watch.push(sharedDir + f); }); }

  var baseline = {};   // url → 처음 본 서명
  var shown = false;
  var timer = null;

  // GitHub Pages는 어떤 파일이든 배포(푸시)할 때마다 모든 파일의 ETag/Last-Modified를 새로 찍는다.
  // 그래서 헤더로 비교하면 내용이 그대로인데도 "새 버전" 안내가 뜬다 → 본문을 받아 내용 해시로 비교한다.
  function hash(text){
    var h = 5381;
    for(var i = 0; i < text.length; i++){ h = ((h * 33) ^ text.charCodeAt(i)) >>> 0; }
    return text.length + ':' + h;
  }
  async function fetchSig(url){
    try{
      var res = await fetch(url, { cache: 'no-store' });
      if(!res.ok) return null;
      return hash(await res.text());
    }catch(_e){ return null; }
  }

  async function check(){
    if(shown) return;
    var sigs = await Promise.all(watch.map(fetchSig));
    for(var i = 0; i < watch.length; i++){
      var s = sigs[i];
      if(!s) continue;                       // 못 가져온 파일(없음·오프라인)은 건너뜀
      if(!(watch[i] in baseline)){ baseline[watch[i]] = s; continue; }
      if(baseline[watch[i]] !== s){ showBanner(); return; }
    }
  }

  function showBanner(){
    if(shown) return;
    shown = true;
    stop();
    // 페이지마다 있는 전역 CSS(button{width:100%; ...} 등)가 안내 띠를 망가뜨리지 않도록 Shadow DOM 안에 만든다.
    // (바깥 CSS는 shadow 안으로 들어오지 못하고, 이 띠의 CSS도 바깥으로 새지 않는다)
    var host = document.createElement('div');
    host.setAttribute('role', 'status');
    host.style.cssText = 'position:fixed; left:0; right:0; bottom:calc(12px + env(safe-area-inset-bottom, 0px)); z-index:2147483000;'
      + 'display:flex; justify-content:center; margin:0; padding:0; pointer-events:none;';
    var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
    root.innerHTML = '<style>'
      + '.bar{ pointer-events:auto; display:flex; align-items:center; gap:10px; box-sizing:border-box; max-width:calc(100vw - 24px);'
      + ' padding:10px 12px 10px 16px; background:#2b3a67; color:#fff; border-radius:999px; box-shadow:0 4px 18px rgba(0,0,0,.28);'
      + ' font:600 14px/1.3 system-ui,-apple-system,"Malgun Gothic",sans-serif; }'
      + '.msg{ min-width:0; }'
      + '.go{ flex:0 0 auto; border:0; border-radius:999px; padding:8px 14px; background:#ffd54a; color:#3a2a00; white-space:nowrap;'
      + ' font:700 14px system-ui,-apple-system,"Malgun Gothic",sans-serif; cursor:pointer; }'
      + '.x{ flex:0 0 auto; border:0; background:transparent; color:#cfd6f0; font:400 16px/1 system-ui,sans-serif; padding:6px 8px; cursor:pointer; }'
      + '</style>'
      + '<div class="bar"><span class="msg">🔄 새 버전 등장</span>'
      + '<button type="button" class="go">새로고침</button>'
      + '<button type="button" class="x" aria-label="닫기">✕</button></div>';
    root.querySelector('.go').onclick = function(){ location.reload(); };
    root.querySelector('.x').onclick = function(){ host.remove(); };
    document.body.appendChild(host);
  }

  function start(){
    if(timer || shown) return;
    timer = setInterval(function(){ if(!document.hidden) check(); }, POLL_MS);
  }
  function stop(){ if(timer){ clearInterval(timer); timer = null; } }

  document.addEventListener('visibilitychange', function(){ if(!document.hidden) check(); });
  check();   // 처음 서명 저장
  start();
})();
