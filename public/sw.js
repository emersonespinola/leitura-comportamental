// Guarda o app no aparelho para funcionar sem internet
const C = 'leitura-v1';
const ARQ = ['./', 'index.html', 'manifest.json', 'icone.svg', 'js/app.js', 'js/motor.js', 'js/corpo.js', 'js/rosto.js', 'js/audio.js', 'js/audio-worklet.js', 'js/store.js', 'js/util.js',
  'lib/vision_bundle.mjs', 'lib/wasm/vision_wasm_internal.js', 'lib/wasm/vision_wasm_internal.wasm',
  'models/pose_landmarker_lite.task', 'models/face_landmarker.task', 'models/efficientdet_lite0.tflite'];
self.addEventListener('install', e => e.waitUntil(caches.open(C).then(c => c.addAll(ARQ)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then(r => r || fetch(e.request)));
});
