var CACHE="mpl-auction-v6";
var FILES=["./","./index.html","./manifest.webmanifest","./icon-192.png","./icon-512.png","./mpl-supabase.js"];
self.addEventListener("install",function(e){e.waitUntil(caches.open(CACHE).then(function(c){return c.addAll(FILES)}).then(function(){return self.skipWaiting()}))});
self.addEventListener("activate",function(e){e.waitUntil(caches.keys().then(function(k){return Promise.all(k.filter(function(x){return x!==CACHE}).map(function(x){return caches.delete(x)}))}).then(function(){return self.clients.claim()}))});
self.addEventListener("fetch",function(e){
 var r=e.request,u=new URL(r.url);if(r.method!=="GET"||u.origin!==self.location.origin)return;
 if(u.pathname.endsWith("/supabase-config.js")){e.respondWith(fetch(r,{cache:"no-store"}));return}
 e.respondWith(fetch(r).then(function(res){var cp=res.clone();caches.open(CACHE).then(function(c){c.put(r,cp)});return res}).catch(function(){return caches.match(r).then(function(m){return m||caches.match("./index.html")})}))});
