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
 */
const again = `window.addEventListener('error',function(e){
  var t=e.target;if(!t||t.tagName!=='SCRIPT'||String(t.src).indexOf('/_next/static/')<0||document.readyState==='complete')return;
  try{if(Date.now()-Number(sessionStorage.getItem('vf-again')||0)<60000)return;sessionStorage.setItem('vf-again',String(Date.now()));}catch(x){return;}
  location.reload();
},true);`;

export function LoadAgain() {
  return <script dangerouslySetInnerHTML={{ __html: again }} />;
}
