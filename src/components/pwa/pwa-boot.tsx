import Script from "next/script";

/**
 * Runs before React: keeps Chrome's one-time install prompt (it can fire before hydration) and registers the
 * service worker. The install button reads window.__vfInstallPrompt and listens for "vf-installable".
 */
const boot = `(function(){
  window.addEventListener('beforeinstallprompt',function(e){e.preventDefault();window.__vfInstallPrompt=e;window.dispatchEvent(new Event('vf-installable'));});
  window.addEventListener('appinstalled',function(){window.__vfInstallPrompt=null;window.dispatchEvent(new Event('vf-installed'));});
  if('serviceWorker' in navigator){window.addEventListener('load',function(){navigator.serviceWorker.register('/sw.js',{scope:'/',updateViaCache:'none'}).catch(function(){});});}
})();`;

export function PwaBoot() {
  return <Script id="vf-pwa-boot" strategy="beforeInteractive">{boot}</Script>;
}

/**
 * 29 Dec: a script lost on a bad line leaves a page whose buttons do nothing. While the page is still opening, it loads
 * once more by itself (at most once a minute). Plain HTML, not next/script, which needs those same files to run.
 *
 * 30 Dec: a page left open while the server took a new version has buttons the server no longer knows, and the next press
 * ended in Next's "This page couldn't load". Next marks that answer with a header, and nothing was run on the server. The
 * page is then opened anew by a plain GET (never reload(), which could send a form again) and says that the press was not
 * sent. The press itself is never repeated: it may start a plan or a post.
 */
export const loadAgainScript = `(function(){
  function open(){
    try{if(Date.now()-Number(sessionStorage.getItem('vf-again')||0)<60000)return false;sessionStorage.setItem('vf-again',String(Date.now()));}catch(x){return false;}
    location.replace(location.pathname+location.search);return true;
  }
  window.addEventListener('error',function(e){
    var t=e.target;if(!t||t.tagName!=='SCRIPT'||String(t.src).indexOf('/_next/static/')<0||document.readyState==='complete')return;
    open();
  },true);
  var ask=window.fetch;
  if(ask)window.fetch=function(){return ask.apply(this,arguments).then(function(r){
    if(r.headers.get('x-nextjs-action-not-found')!=='1'||!open())return r;
    try{sessionStorage.setItem('vf-old','1');}catch(x){}
    return new Promise(function(){});
  });};
  window.addEventListener('load',function(){
    try{if(!sessionStorage.getItem('vf-old'))return;sessionStorage.removeItem('vf-old');}catch(x){return;}
    var n=document.createElement('button');n.type='button';n.setAttribute('role','status');
    n.textContent='ระบบเพิ่งอัปเดต หน้านี้โหลดใหม่ให้แล้ว ปุ่มที่กดเมื่อกี้ยังไม่ทำงาน กรุณากดอีกครั้ง';
    n.style.cssText='position:fixed;left:16px;right:16px;bottom:88px;z-index:9999;margin:auto;max-width:520px;padding:14px 16px;border:0;border-radius:12px;background:#ffd34d;color:#1a1400;font:600 15px/1.5 sans-serif;text-align:center';
    n.onclick=function(){n.remove();};
    document.body.appendChild(n);setTimeout(function(){n.remove();},20000);
  });
})();`;

export function LoadAgain() {
  return <script dangerouslySetInnerHTML={{ __html: loadAgainScript }} />;
}
